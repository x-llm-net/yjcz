package model

import (
	"errors"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type DomesticAccount struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	OwnerUserID int    `json:"owner_user_id" gorm:"not null;uniqueIndex"`
	Kind        string `json:"kind" gorm:"size:16;not null"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticAccountMember struct {
	AccountID int    `json:"account_id" gorm:"primaryKey;autoIncrement:false"`
	UserID    int    `json:"user_id" gorm:"primaryKey;autoIncrement:false;index"`
	Role      string `json:"role" gorm:"size:16;not null"`
	CreatedAt int64  `json:"created_at" gorm:"autoCreateTime"`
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
)

func MigrateDomesticWorkspace(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticAccount{}, &DomesticAccountMember{}, &DomesticProject{})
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

func CreateDomesticProject(db *gorm.DB, userID int, name, description string) (DomesticProject, error) {
	return createDomesticProject(db, userID, 0, name, description)
}

func CreateDomesticScopedProject(db *gorm.DB, actorID, accountID int, name, description string) (DomesticProject, error) {
	if accountID <= 0 {
		return DomesticProject{}, gorm.ErrRecordNotFound
	}
	return createDomesticProject(db, actorID, accountID, name, description)
}

func createDomesticProject(db *gorm.DB, actorID, accountID int, name, description string) (DomesticProject, error) {
	project := DomesticProject{Name: strings.TrimSpace(name), Description: strings.TrimSpace(description)}
	if project.Name == "" || utf8.RuneCountInString(project.Name) > 64 {
		return DomesticProject{}, ErrDomesticProjectName
	}
	if utf8.RuneCountInString(project.Description) > 300 {
		return DomesticProject{}, ErrDomesticProjectDescription
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if errors.Is(err, ErrEnterprisePermission) {
			return ErrDomesticProjectPermission
		}
		if err != nil {
			return err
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
		return tx.Create(&project).Error
	})
	if err != nil {
		return DomesticProject{}, err
	}
	return project, nil
}
