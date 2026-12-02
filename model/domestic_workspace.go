package model

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type DomesticAccount struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	OwnerUserID int    `json:"owner_user_id" gorm:"not null;uniqueIndex"`
	Kind        string `json:"kind" gorm:"size:16;not null"`
	Name        string `json:"name" gorm:"size:64"`
	Avatar      string `json:"avatar"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticAccountMember struct {
	AccountID    int    `json:"account_id" gorm:"primaryKey;autoIncrement:false"`
	UserID       int    `json:"user_id" gorm:"primaryKey;autoIncrement:false;index"`
	Role         string `json:"role" gorm:"size:16;not null"`
	CreatedAt    int64  `json:"created_at" gorm:"autoCreateTime"`
	MonthlyQuota *int   `json:"-"`
}

type DomesticProject struct {
	ProjectRole string `json:"project_role" gorm:"->;-:migration"`
	ID          int    `json:"id" gorm:"primaryKey"`
	AccountID   int    `json:"account_id" gorm:"not null;uniqueIndex:uidx_domestic_project_name,priority:1"`
	Name        string `json:"name" gorm:"size:64;not null;uniqueIndex:uidx_domestic_project_name,priority:2"`
	Description string `json:"description" gorm:"size:300"`
	IsDefault   bool   `json:"is_default" gorm:"not null"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticWorkspace struct {
	Account    DomesticAccount       `json:"account"`
	Membership DomesticAccountMember `json:"membership"`
	Projects   []DomesticProject     `json:"projects"`
}

var (
	ErrDomesticProjectName        = errors.New("Project name must contain 1 to 64 characters")
	ErrDomesticProjectDescription = errors.New("Project description must contain at most 300 characters")
	ErrDomesticProjectDuplicate   = errors.New("A project with this name already exists")
	ErrDomesticProjectMembers     = errors.New("Invalid selection of project members")
)

func MigrateDomesticWorkspace(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticAccount{}, &DomesticAccountMember{}, &DomesticProject{}, &DomesticMemberMonth{})
}

// The unique owner index identifies the personal account independently of its generated ID.
// Taking the account's write lock first also avoids upgrading a deferred SQLite read transaction.
func ensureDomesticOwner(tx *gorm.DB, userID int) (DomesticAccount, DomesticAccountMember, error) {
	var account DomesticAccount
	var member DomesticAccountMember
	if userID <= 0 {
		return account, member, gorm.ErrRecordNotFound
	}
	candidate := DomesticAccount{OwnerUserID: userID, Kind: "personal"}
	if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "owner_user_id"}}, DoNothing: true}).Create(&candidate).Error; err != nil {
		return account, member, err
	}
	if err := lockForUpdate(tx).Where("owner_user_id = ?", userID).First(&account).Error; err != nil {
		return account, member, err
	}
	// A stale/deleted identity must never acquire a workspace. A newly inserted account is
	// rolled back together with its resources if the associated login does not exist.
	if err := tx.Select("id").First(&User{}, userID).Error; err != nil {
		return account, member, err
	}
	member = DomesticAccountMember{AccountID: account.ID, UserID: userID}
	if err := tx.Where("account_id = ? AND user_id = ?", account.ID, userID).Attrs(DomesticAccountMember{Role: "owner"}).FirstOrCreate(&member).Error; err != nil {
		return account, member, err
	}
	var project DomesticProject
	err := tx.Where("account_id = ? AND is_default = ?", account.ID, true).Attrs(DomesticProject{AccountID: account.ID, Name: "默认项目", IsDefault: true}).FirstOrCreate(&project).Error
	return account, member, err
}

func GetDomesticWorkspace(db *gorm.DB, userID int) (DomesticWorkspace, error) {
	var workspace DomesticWorkspace
	err := db.Transaction(func(tx *gorm.DB) error {
		account, member, err := ensureDomesticOwner(tx, userID)
		if err != nil {
			return err
		}
		workspace.Account = account
		workspace.Membership = member
		return tx.Select("domestic_projects.*, 'owner' AS project_role").Where("account_id = ?", account.ID).Order("is_default DESC, id ASC").Find(&workspace.Projects).Error
	})
	return workspace, err
}

func CreateDomesticProject(db *gorm.DB, userID int, name, description string, memberIDs ...int) (DomesticProject, error) {
	return createDomesticProject(db, userID, 0, name, description, memberIDs)
}

func CreateDomesticScopedProject(db *gorm.DB, actorID, accountID int, name, description string, memberIDs ...int) (DomesticProject, error) {
	if accountID <= 0 {
		return DomesticProject{}, gorm.ErrRecordNotFound
	}
	return createDomesticProject(db, actorID, accountID, name, description, memberIDs)
}

func (project *DomesticProject) normalizeMetadata() error {
	project.Name = strings.TrimSpace(project.Name)
	project.Description = strings.TrimSpace(project.Description)
	if project.Name == "" || utf8.RuneCountInString(project.Name) > 64 {
		return ErrDomesticProjectName
	}
	if utf8.RuneCountInString(project.Description) > 300 {
		return ErrDomesticProjectDescription
	}
	return nil
}

func createDomesticProject(db *gorm.DB, actorID, accountID int, name, description string, memberIDs []int) (DomesticProject, error) {
	project := DomesticProject{Name: name, Description: description}
	if err := project.normalizeMetadata(); err != nil {
		return DomesticProject{}, err
	}
	memberIDs = slices.Clone(memberIDs)
	slices.Sort(memberIDs)
	memberIDs = slices.Compact(memberIDs)
	if len(memberIDs) > 0 && memberIDs[0] <= 0 {
		return DomesticProject{}, ErrDomesticProjectMembers
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if errors.Is(err, ErrEnterprisePermission) {
			return ErrDomesticProjectPermission
		}
		if err != nil {
			return err
		}
		if len(memberIDs) > 0 && account.Kind != "enterprise" {
			return ErrDomesticProjectMembers
		}
		project.ProjectRole = "admin"
		if actorID == account.OwnerUserID {
			project.ProjectRole = "owner"
		}
		project.AccountID = account.ID
		var count int64
		if err := tx.Model(&DomesticProject{}).Where("account_id = ? AND name = ?", account.ID, project.Name).Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return ErrDomesticProjectDuplicate
		}
		if err := tx.Create(&project).Error; err != nil {
			return err
		}
		// The same account lock covers project grants and membership changes.
		for ids := range slices.Chunk(memberIDs, 100) {
			var eligible int64
			err := tx.Model(&DomesticAccountMember{}).
				Joins("JOIN users AS u ON u.id = domestic_account_members.user_id AND u.deleted_at IS NULL AND u.status = ?", common.UserStatusEnabled).
				Where("account_id = ? AND domestic_account_members.role = ? AND user_id IN ?", account.ID, "member", ids).
				Count(&eligible).Error
			if err != nil {
				return err
			}
			if eligible != int64(len(ids)) {
				return ErrDomesticProjectMembers
			}
			grants := make([]DomesticProjectGrant, 0, len(ids))
			for _, id := range ids {
				grants = append(grants, DomesticProjectGrant{ProjectID: project.ID, UserID: id, Role: "member"})
			}
			if err := tx.Create(&grants).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return DomesticProject{}, err
	}
	return project, nil
}

func UpdateDomesticProjectMetadata(db *gorm.DB, actorID, projectID int, name string, description *string) (DomesticProject, error) {
	project := DomesticProject{Name: name}
	if description != nil {
		project.Description = *description
	}
	if err := project.normalizeMetadata(); err != nil {
		return DomesticProject{}, err
	}
	updates := map[string]any{"name": project.Name}
	if description != nil {
		updates["description"] = project.Description
	}
	var updated DomesticProject
	err := db.Transaction(func(tx *gorm.DB) error {
		access, err := lockDomesticProjectAccess(tx, actorID, projectID)
		if err != nil {
			return err
		}
		if access.IsDefault || access.Role == "member" {
			return ErrDomesticProjectPermission
		}
		var duplicates int64
		if err := tx.Model(&DomesticProject{}).
			Where("account_id = ? AND name = ? AND id <> ?", access.AccountID, project.Name, projectID).
			Count(&duplicates).Error; err != nil {
			return err
		}
		if duplicates != 0 {
			return ErrDomesticProjectDuplicate
		}
		if err := tx.Model(&DomesticProject{}).
			Where("id = ? AND account_id = ?", projectID, access.AccountID).Updates(updates).Error; err != nil {
			return err
		}
		if err := tx.Take(&updated, projectID).Error; err != nil {
			return err
		}
		updated.ProjectRole = access.Role
		return nil
	})
	if err != nil {
		return DomesticProject{}, err
	}
	return updated, nil
}
