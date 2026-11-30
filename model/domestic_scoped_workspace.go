package model

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image/png"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

var (
	ErrDomesticAccountProfile = errors.New("Invalid request parameter format")
	ErrDomesticAccountName    = errors.New("Account name must contain 1 to 64 characters and no control characters")
	ErrDomesticAccountAvatar  = errors.New("Invalid account avatar. Upload a PNG up to 128 × 128 pixels.")
)

// DomesticWorkspaceChoice exposes the account selector without disclosing enterprise registration data.
type DomesticWorkspaceChoice struct {
	ID          int    `json:"id"`
	Kind        string `json:"kind"`
	Role        string `json:"role"`
	Name        string `json:"name"`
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
			Select("domestic_accounts.id, domestic_accounts.kind, domestic_accounts.name, members.role, COALESCE(application.company_name, '') AS company_name").
			Joins("JOIN domestic_account_members AS members ON members.account_id = domestic_accounts.id AND members.user_id = ?", userID).
			Joins("JOIN users AS actor ON actor.id = members.user_id AND actor.deleted_at IS NULL AND actor.status = ?", common.UserStatusEnabled).
			Joins("JOIN users AS owners ON owners.id = domestic_accounts.owner_user_id AND owners.deleted_at IS NULL AND owners.status = ?", common.UserStatusEnabled).
			Joins("LEFT JOIN domestic_enterprise_applications AS application ON application.account_id = domestic_accounts.id AND application.status = ?", "approved").
			Where("domestic_accounts.id = ? OR (domestic_accounts.kind = ? AND members.role IN ?)", own.ID, "enterprise", []string{"admin", "member"}).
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
		Joins("JOIN users AS actor ON actor.id = members.user_id AND actor.deleted_at IS NULL AND actor.status = ?", common.UserStatusEnabled).
		Joins("JOIN users AS owners ON owners.id = domestic_accounts.owner_user_id AND owners.deleted_at IS NULL AND owners.status = ?", common.UserStatusEnabled).
		Where("domestic_accounts.id = ? AND (domestic_accounts.owner_user_id = ? OR (domestic_accounts.kind = ? AND members.role IN ?))", accountID, userID, "enterprise", []string{"admin", "member"}).
		First(&result.Account).Error
	if err != nil {
		return result, err
	}
	if err := db.Where("account_id = ? AND user_id = ?", accountID, userID).First(&result.Membership).Error; err != nil {
		return result, err
	}
	err = domesticVisibleProjects(db, userID).Select("p.*, "+domesticProjectRoleSQL+" AS project_role").
		Where("a.id = ?", accountID).Order("p.is_default DESC, p.id ASC").Scan(&result.Projects).Error
	return result, err
}

func UpdateDomesticAccountProfile(db *gorm.DB, actorID, accountID int, name, avatar *string) (DomesticAccount, error) {
	if actorID <= 0 || accountID <= 0 {
		return DomesticAccount{}, gorm.ErrRecordNotFound
	}
	if name == nil && avatar == nil {
		return DomesticAccount{}, ErrDomesticAccountProfile
	}
	updates := make(map[string]any, 2)
	var trimmed string
	if name != nil {
		trimmed = strings.TrimSpace(*name)
		if trimmed == "" || utf8.RuneCountInString(trimmed) > 64 || strings.ContainsFunc(*name, unicode.IsControl) {
			return DomesticAccount{}, ErrDomesticAccountName
		}
		updates["name"] = trimmed
	}
	var imageURL string
	if avatar != nil {
		var err error
		imageURL, err = normalizeDomesticAccountAvatar(*avatar)
		if err != nil {
			return DomesticAccount{}, err
		}
		updates["avatar"] = imageURL
	}
	var updated DomesticAccount
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if err := tx.Model(&account).UpdateColumns(updates).Error; err != nil {
			return err
		}
		if name != nil {
			account.Name = trimmed
		}
		if avatar != nil {
			account.Avatar = imageURL
		}
		updated = account
		return nil
	})
	if err != nil {
		return DomesticAccount{}, err
	}
	return updated, nil
}

func normalizeDomesticAccountAvatar(value string) (string, error) {
	if value == "" {
		return "", nil
	}
	const dataURLPrefix = "data:image/png;base64,"
	const maxBytes = 256 << 10
	const maxDimension = 128
	encoded, ok := strings.CutPrefix(value, dataURLPrefix)
	if !ok || len(encoded) > base64.StdEncoding.EncodedLen(maxBytes) {
		return "", ErrDomesticAccountAvatar
	}
	data, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(data) > maxBytes {
		return "", ErrDomesticAccountAvatar
	}
	dimensions, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || dimensions.Width < 1 || dimensions.Height < 1 || dimensions.Width > maxDimension || dimensions.Height > maxDimension {
		return "", ErrDomesticAccountAvatar
	}
	image, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return "", ErrDomesticAccountAvatar
	}
	// Encode the decoded pixels so the stored PNG contains no uploaded metadata.
	var sanitized bytes.Buffer
	if err := png.Encode(&sanitized, image); err != nil || sanitized.Len() > maxBytes {
		return "", ErrDomesticAccountAvatar
	}
	return dataURLPrefix + base64.StdEncoding.EncodeToString(sanitized.Bytes()), nil
}
