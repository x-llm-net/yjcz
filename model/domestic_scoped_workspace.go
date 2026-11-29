package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// DomesticWorkspaceChoice exposes the account selector without disclosing enterprise registration data.
type DomesticWorkspaceChoice struct {
	ID          int    `json:"id"`
	Kind        string `json:"kind"`
	Role        string `json:"role"`
	CompanyName string `json:"company_name"`
}

func ListDomesticWorkspaces(db *gorm.DB, userID int) ([]DomesticWorkspaceChoice, error) {
	choices := []DomesticWorkspaceChoice{}
	err := db.Transaction(func(tx *gorm.DB) error {
		own, _, err := ensureDomesticOwner(tx, userID)
		if err != nil {
			return err
		}
		return tx.Model(&DomesticAccount{}).
			Select("domestic_accounts.id, domestic_accounts.kind, members.role, COALESCE(application.company_name, '') AS company_name").
			Joins("JOIN domestic_account_members AS members ON members.account_id = domestic_accounts.id AND members.user_id = ?", userID).
			Joins("JOIN users AS owners ON owners.id = domestic_accounts.owner_user_id AND owners.deleted_at IS NULL AND owners.status = ?", common.UserStatusEnabled).
			Joins("LEFT JOIN domestic_enterprise_applications AS application ON application.account_id = domestic_accounts.id AND application.status = ?", "approved").
			Where("domestic_accounts.id = ? OR (domestic_accounts.kind = ? AND members.role = ?)", own.ID, "enterprise", "member").
			Order("domestic_accounts.id ASC").Scan(&choices).Error
	})
	return choices, err
}

func GetDomesticScopedWorkspace(db *gorm.DB, userID, accountID int) (DomesticWorkspace, error) {
	result := DomesticWorkspace{Projects: []DomesticProject{}}
	if userID <= 0 || accountID <= 0 {
		return result, gorm.ErrRecordNotFound
	}
	// Read authorization and account state together. A disabled owner cannot expose
	// an organization even if an old membership row remains.
	err := db.Model(&DomesticAccount{}).
		Select("domestic_accounts.*").
		Joins("JOIN domestic_account_members AS members ON members.account_id = domestic_accounts.id AND members.user_id = ?", userID).
		Joins("JOIN users AS owners ON owners.id = domestic_accounts.owner_user_id AND owners.deleted_at IS NULL AND owners.status = ?", common.UserStatusEnabled).
		Where("domestic_accounts.id = ? AND (domestic_accounts.owner_user_id = ? OR (domestic_accounts.kind = ? AND members.role = ?))", accountID, userID, "enterprise", "member").
		First(&result.Account).Error
	if err != nil {
		return result, err
	}
	if err := db.Where("account_id = ? AND user_id = ?", accountID, userID).First(&result.Membership).Error; err != nil {
		return result, err
	}
	projects := db.Where("account_id = ?", accountID)
	if result.Account.OwnerUserID != userID {
		// Default project membership follows the account. Additional projects require
		// explicit grants, which are separate from the account invitation.
		projects = projects.Where("is_default = ?", true)
	}
	err = projects.Order("is_default DESC, id ASC").Find(&result.Projects).Error
	return result, err
}
