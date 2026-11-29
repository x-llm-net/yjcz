package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type DomesticProjectGrant struct {
	ProjectID int    `gorm:"primaryKey;autoIncrement:false"`
	UserID    int    `gorm:"primaryKey;autoIncrement:false;index"`
	Role      string `gorm:"size:12;not null"`
}

type DomesticProjectAccess struct {
	ProjectID   int
	AccountID   int
	PayerUserID int
	IsDefault   bool
	Role        string
	AccountRole string
}

type DomesticProjectMemberView struct {
	UserID      int    `json:"user_id"`
	Username    string `json:"username"`
	Role        string `json:"role"`
	AccountRole string `json:"account_role"`
}

var ErrDomesticProjectRole = errors.New("Invalid project member role")

var ErrDomesticProjectPermission = errors.New("This operation requires project management permission")

// This scope applies account membership, account status and explicit project roles
// together for both project listing and individual project authorization.
func domesticVisibleProjects(db *gorm.DB, actorID int) *gorm.DB {
	return db.Table("domestic_projects AS p").
		Joins("JOIN domestic_accounts AS a ON a.id = p.account_id").
		Joins("JOIN users AS payer ON payer.id = a.owner_user_id AND payer.deleted_at IS NULL AND payer.status = ?", common.UserStatusEnabled).
		Joins("JOIN domestic_account_members AS m ON m.account_id = a.id AND m.user_id = ?", actorID).
		Joins("JOIN users AS actor ON actor.id = m.user_id AND actor.deleted_at IS NULL AND actor.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN domestic_project_grants AS g ON g.project_id = p.id AND g.user_id = m.user_id").
		Where("a.owner_user_id = m.user_id OR (a.kind = ? AND (m.role = 'admin' OR (m.role = 'member' AND (p.is_default = ? OR g.role IN ?))))", "enterprise", true, []string{"admin", "member"})
}

const domesticProjectRoleSQL = "CASE WHEN a.owner_user_id = m.user_id THEN 'owner' WHEN m.role = 'admin' OR g.role = 'admin' THEN 'admin' ELSE 'member' END"

func GetDomesticProjectAccess(db *gorm.DB, actorID, projectID int) (DomesticProjectAccess, error) {
	var access DomesticProjectAccess
	err := domesticVisibleProjects(db, actorID).Where("p.id = ?", projectID).
		Select("p.id AS project_id, a.id AS account_id, a.owner_user_id AS payer_user_id, p.is_default, m.role AS account_role, " + domesticProjectRoleSQL + " AS role").Take(&access).Error
	return access, err
}

// All project and membership writes lock the same settlement account first.
// The locking read is the first database query in each mutation transaction.
func lockDomesticProjectAccess(tx *gorm.DB, actorID, projectID int) (DomesticProjectAccess, error) {
	// Make the first statement a write. SQLite then holds its writer lock and
	// InnoDB cannot establish a read snapshot before waiting on the account.
	sub := tx.Model(&DomesticProject{}).Select("account_id").Where("id = ?", projectID)
	update := tx.Model(&DomesticAccount{}).Where("id = (?)", sub).UpdateColumn("kind", gorm.Expr("kind"))
	if update.Error != nil {
		return DomesticProjectAccess{}, update.Error
	}
	return GetDomesticProjectAccess(tx, actorID, projectID)
}

func ListDomesticProjectMembers(db *gorm.DB, actorID, projectID int) ([]DomesticProjectMemberView, error) {
	access, err := GetDomesticProjectAccess(db, actorID, projectID)
	if err != nil {
		return nil, err
	}
	if access.Role == "member" {
		return nil, ErrDomesticProjectPermission
	}
	items := []DomesticProjectMemberView{}
	err = db.Table("domestic_account_members AS m").
		Joins("JOIN users AS u ON u.id = m.user_id AND u.deleted_at IS NULL AND u.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN domestic_project_grants AS g ON g.user_id = m.user_id AND g.project_id = ?", projectID).
		Where("m.account_id = ?", access.AccountID).
		Select("m.user_id, u.username, m.role AS account_role, CASE WHEN m.user_id = ? THEN 'owner' WHEN m.role = 'admin' THEN 'admin' WHEN g.role IS NOT NULL THEN g.role WHEN ? THEN 'member' ELSE '' END AS role", access.PayerUserID, access.IsDefault).
		Order("m.user_id ASC").Scan(&items).Error
	return items, err
}

func SetDomesticProjectMemberRole(db *gorm.DB, actorID, projectID, targetID int, role string) error {
	if role != "admin" && role != "member" {
		return ErrDomesticProjectRole
	}
	return changeDomesticProjectMember(db, actorID, projectID, targetID, role)
}

func RemoveDomesticProjectMember(db *gorm.DB, actorID, projectID, targetID int) error {
	return changeDomesticProjectMember(db, actorID, projectID, targetID, "")
}

func changeDomesticProjectMember(db *gorm.DB, actorID, projectID, targetID int, role string) error {
	return db.Transaction(func(tx *gorm.DB) error {
		access, err := lockDomesticProjectAccess(tx, actorID, projectID)
		if err != nil {
			return err
		}
		if access.Role == "member" || targetID == access.PayerUserID || (access.IsDefault && role == "") {
			return ErrDomesticProjectPermission
		}
		var member DomesticAccountMember
		if err = tx.Where("account_id = ? AND user_id = ?", access.AccountID, targetID).Take(&member).Error; err != nil {
			return err
		}
		if member.Role != "member" {
			return ErrDomesticProjectPermission
		}
		var grant DomesticProjectGrant
		query := tx.Where("project_id = ? AND user_id = ?", projectID, targetID)
		if err = query.Take(&grant).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if access.Role != "owner" && access.AccountRole != "admin" && (grant.Role == "admin" || role == "admin") {
			return ErrDomesticProjectPermission
		}
		if role == "" {
			if err := revokeDomesticPersonalKeys(tx, access.AccountID, projectID, targetID); err != nil {
				return err
			}
			return tx.Where("project_id = ? AND user_id = ?", projectID, targetID).Delete(&DomesticProjectGrant{}).Error
		}
		if access.IsDefault && role == "member" {
			return tx.Where("project_id = ? AND user_id = ?", projectID, targetID).Delete(&DomesticProjectGrant{}).Error
		}
		grant = DomesticProjectGrant{ProjectID: projectID, UserID: targetID, Role: role}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "project_id"}, {Name: "user_id"}}, DoUpdates: clause.AssignmentColumns([]string{"role"})}).Create(&grant).Error
	})
}

// Revocation is recorded on the project mapping as well as the managed gateway
// token so a legacy token re-enable or a future re-invitation cannot revive it.
func revokeDomesticPersonalKeys(tx *gorm.DB, accountID, projectID, userID int) error {
	projects := tx.Model(&DomesticProject{}).Select("id").Where("account_id = ?", accountID)
	if projectID != 0 {
		projects = projects.Where("id = ?", projectID)
	}
	mappings := tx.Model(&DomesticProjectKey{}).Where("project_id IN (?) AND creator_user_id = ? AND kind = ?", projects, userID, "personal")
	ids := mappings.Session(&gorm.Session{}).Select("token_id")
	if err := tx.Model(&Token{}).Where("id IN (?)", ids).Update("status", common.TokenStatusDisabled).Error; err != nil {
		return err
	}
	return mappings.Where("revoked_at IS NULL OR revoked_at = 0").Update("revoked_at", common.GetTimestamp()).Error
}
