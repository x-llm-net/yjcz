package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type DomesticProjectKey struct {
	// Earlier portal versions only recorded token and project IDs.
	CreatorUserID int    `gorm:"index"`
	Kind          string `gorm:"size:12"`
	RevokedAt     int64
	DeletedAt     int64
	TokenID       int `gorm:"primaryKey;autoIncrement:false"`
	ProjectID     int `gorm:"not null;index"`
}

type DomesticKeyView struct {
	CreatorUserID       int    `json:"creator_user_id"`
	CreatorUsername     string `json:"creator_username,omitempty"`
	Kind                string `json:"kind"`
	ID                  int    `json:"id"`
	ProjectID           int    `json:"project_id"`
	Name                string `json:"name"`
	MaskedKey           string `json:"masked_key"`
	Enabled             bool   `json:"enabled"`
	Expired             bool   `json:"expired"`
	ExpiredTime         int64  `json:"expired_time"`
	CreatedAt           int64  `json:"created_at"`
	UsedQuota           int    `json:"used_quota"`
	LastRecordedUsageAt *int64 `json:"last_recorded_usage_at,omitempty"`
	payerUserID         int
}

type DomesticKeyOptions struct {
	Kind        string
	ExpiredTime *int64
}

type DomesticKeyIssued struct {
	DomesticKeyView
	Key string `json:"key"`
}

var (
	ErrDomesticKeyKind   = errors.New("Unknown project key kind")
	ErrDomesticKeyExpiry = errors.New("Expiration time cannot be earlier than current time")
	ErrDomesticKeyName   = errors.New("Key name must contain 1 to 50 bytes")
	ErrDomesticKeyLimit  = errors.New("Maximum number of tokens reached")
)

func MigrateDomesticKeys(db *gorm.DB) error {
	if err := db.AutoMigrate(&DomesticProjectKey{}, &DomesticProjectGrant{}); err != nil {
		return err
	}
	// The previous portal could only issue a project key as the account owner.
	return db.Transaction(func(tx *gorm.DB) error {
		owner := tx.Table("domestic_projects AS p").Select("a.owner_user_id").Joins("JOIN domestic_accounts AS a ON a.id = p.account_id").Where("p.id = domestic_project_keys.project_id")
		if err := tx.Model(&DomesticProjectKey{}).Where("kind IS NULL OR kind = ''").
			Updates(map[string]any{"creator_user_id": owner, "kind": "personal"}).Error; err != nil {
			return err
		}

		// Default projects used to grant implicit access to ordinary members.
		// Record that access loss so a future grant cannot revive the old key.
		implicit := tx.Table("domestic_projects AS p").Select("1").
			Joins("JOIN domestic_accounts AS a ON a.id = p.account_id AND a.kind = ?", "enterprise").
			Joins("JOIN domestic_account_members AS m ON m.account_id = a.id AND m.role = ?", "member").
			Joins("LEFT JOIN domestic_project_grants AS g ON g.project_id = p.id AND g.user_id = m.user_id AND g.role IN ?", []string{"admin", "member"}).
			Where("p.is_default = ? AND m.user_id <> a.owner_user_id AND g.user_id IS NULL", true).
			Where("p.id = domestic_project_keys.project_id AND m.user_id = domestic_project_keys.creator_user_id")
		return tx.Model(&DomesticProjectKey{}).
			Where("kind = ? AND COALESCE(revoked_at, 0) = 0 AND EXISTS (?)", "personal", implicit).
			Update("revoked_at", common.GetTimestamp()).Error
	})
}

func domesticKeyView(mapping DomesticProjectKey, token Token) DomesticKeyView {
	expired := mapping.RevokedAt == 0 && (token.Status == common.TokenStatusExpired ||
		(token.Status == common.TokenStatusEnabled && token.ExpiredTime != -1 && token.ExpiredTime <= common.GetTimestamp()))
	return DomesticKeyView{
		ID: token.Id, ProjectID: mapping.ProjectID, Kind: mapping.Kind, CreatorUserID: mapping.CreatorUserID,
		Name: token.Name, MaskedKey: "sk-" + token.GetMaskedKey(), CreatedAt: token.CreatedTime, UsedQuota: token.UsedQuota,
		Enabled: token.Status == common.TokenStatusEnabled && mapping.RevokedAt == 0 && !expired,
		Expired: expired, ExpiredTime: token.ExpiredTime, payerUserID: token.UserId,
	}
}

func ListDomesticKeys(db *gorm.DB, userID, projectID int) ([]DomesticKeyView, error) {
	access, err := GetDomesticProjectAccess(db, userID, projectID)
	if err != nil {
		return nil, err
	}
	query := db.Model(&Token{}).Joins("JOIN domestic_project_keys AS k ON k.token_id = tokens.id").Where("tokens.user_id = ? AND k.project_id = ?", access.PayerUserID, projectID)
	if access.Role == "member" {
		query = query.Where("k.kind = ? AND k.creator_user_id = ?", "personal", userID)
	}
	return listDomesticKeyViews(query, access.AccountID)
}

func ListDomesticAccountKeys(db *gorm.DB, userID, accountID int) ([]DomesticKeyView, error) {
	workspace, err := GetDomesticScopedWorkspace(db, userID, accountID)
	if err != nil {
		return nil, err
	}
	if workspace.Account.OwnerUserID != userID && workspace.Membership.Role != "admin" {
		return nil, gorm.ErrRecordNotFound
	}
	// Authorize the rows in the listing query as well, in case the account role
	// changed after resolving the workspace.
	projects := domesticVisibleProjects(db, userID).
		Select("p.id").Where("a.id = ? AND (a.owner_user_id = m.user_id OR m.role = ?)", accountID, "admin")
	query := db.Model(&Token{}).Joins("JOIN domestic_project_keys AS k ON k.token_id = tokens.id").
		Where("tokens.user_id = ? AND k.project_id IN (?)", workspace.Account.OwnerUserID, projects)
	return listDomesticKeyViews(query, accountID)
}

func listDomesticKeyViews(query *gorm.DB, accountID int) ([]DomesticKeyView, error) {
	var rows []struct {
		Token
		ProjectID       int
		CreatorUserID   int
		CreatorUsername string
		Kind            string
		RevokedAt       int64
	}
	err := query.
		Where("COALESCE(k.deleted_at, 0) = 0").
		Joins("LEFT JOIN domestic_account_members AS m ON m.account_id = ? AND m.user_id = k.creator_user_id AND k.kind = ?", accountID, "personal").
		Joins("LEFT JOIN users AS creator ON creator.id = m.user_id AND creator.deleted_at IS NULL").
		Select("tokens.*, k.project_id, k.creator_user_id, k.kind, k.revoked_at, COALESCE(creator.username, '') AS creator_username").
		Order("tokens.id DESC").Find(&rows).Error
	if err != nil {
		return nil, err
	}
	result := make([]DomesticKeyView, 0, len(rows))
	for _, row := range rows {
		view := domesticKeyView(DomesticProjectKey{ProjectID: row.ProjectID, Kind: row.Kind, CreatorUserID: row.CreatorUserID, RevokedAt: row.RevokedAt}, row.Token)
		view.CreatorUsername = row.CreatorUsername
		result = append(result, view)
	}
	return result, nil
}

// FillDomesticKeyRecordedUsage loads the latest consumption timestamp for each
// key already authorized for the same account. Zero means no recorded usage.
func FillDomesticKeyRecordedUsage(logDB *gorm.DB, keys []DomesticKeyView) error {
	if len(keys) == 0 {
		return nil
	}
	ids := make([]int, len(keys))
	for i := range keys {
		ids[i] = keys[i].ID
	}
	var recent []struct {
		TokenID int
		UsedAt  int64
	}
	err := logDB.Model(&Log{}).
		Where("user_id = ? AND token_id IN ? AND type = ? AND created_at > 0", keys[0].payerUserID, ids, LogTypeConsume).
		Select("token_id, MAX(created_at) AS used_at").Group("token_id").Scan(&recent).Error
	if err != nil {
		return err
	}
	usedByKey := make(map[int]int64, len(recent))
	for _, usage := range recent {
		usedByKey[usage.TokenID] = usage.UsedAt
	}
	for i := range keys {
		usedAt := usedByKey[keys[i].ID]
		keys[i].LastRecordedUsageAt = &usedAt
	}
	return nil
}

func IssueDomesticKey(db *gorm.DB, userID, projectID int, name string, options ...DomesticKeyOptions) (DomesticKeyIssued, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 50 {
		return DomesticKeyIssued{}, ErrDomesticKeyName
	}
	expires := int64(-1)
	kind := ""
	if len(options) > 1 {
		return DomesticKeyIssued{}, ErrDomesticKeyKind
	}
	if len(options) == 1 {
		kind = options[0].Kind
		if kind != "" && kind != "project" && kind != "personal" {
			return DomesticKeyIssued{}, ErrDomesticKeyKind
		}
		if options[0].ExpiredTime != nil {
			expires = *options[0].ExpiredTime
		}
	}
	var token Token
	mapping := DomesticProjectKey{ProjectID: projectID, CreatorUserID: userID}
	err := db.Transaction(func(tx *gorm.DB) error {
		access, err := lockDomesticProjectAccess(tx, userID, projectID)
		if err != nil {
			return err
		}
		if kind == "" {
			kind = "project"
		}
		if kind == "project" && access.Role != "owner" {
			return ErrDomesticProjectPermission
		}
		if kind == "personal" && access.Role == "owner" {
			return ErrDomesticKeyKind
		}
		mapping.Kind = kind
		var count int64
		deleted := tx.Model(&DomesticProjectKey{}).Select("token_id").Where("deleted_at > 0")
		if err := tx.Model(&Token{}).Where("user_id = ? AND id NOT IN (?)", access.PayerUserID, deleted).Count(&count).Error; err != nil {
			return err
		}
		if count >= int64(operation_setting.GetMaxUserTokens()) {
			return ErrDomesticKeyLimit
		}
		secret, err := common.GenerateKey()
		if err != nil {
			return err
		}
		now := common.GetTimestamp()
		if expires != -1 && expires <= now {
			return ErrDomesticKeyExpiry
		}
		token = Token{UserId: access.PayerUserID, Name: name, Key: secret, Status: common.TokenStatusEnabled, CreatedTime: now, AccessedTime: now, ExpiredTime: expires, UnlimitedQuota: true}
		if err := tx.Create(&token).Error; err != nil {
			return err
		}
		mapping.TokenID = token.Id
		return tx.Create(&mapping).Error
	})
	if err != nil {
		return DomesticKeyIssued{}, err
	}
	return DomesticKeyIssued{DomesticKeyView: domesticKeyView(mapping, token), Key: "sk-" + token.GetFullKey()}, nil
}

func DisableDomesticKey(db *gorm.DB, userID, projectID, tokenID int) (DomesticKeyView, error) {
	return revokeDomesticKey(db, userID, projectID, tokenID, false)
}

func DeleteDomesticKey(db *gorm.DB, userID, projectID, tokenID int) (DomesticKeyView, error) {
	return revokeDomesticKey(db, userID, projectID, tokenID, true)
}

func revokeDomesticKey(db *gorm.DB, userID, projectID, tokenID int, remove bool) (DomesticKeyView, error) {
	var token Token
	var mapping DomesticProjectKey
	err := db.Transaction(func(tx *gorm.DB) error {
		access, err := lockDomesticProjectAccess(tx, userID, projectID)
		if err != nil {
			return err
		}
		query := tx.Where("token_id = ? AND project_id = ?", tokenID, projectID)
		if access.Role == "member" {
			query = query.Where("kind = ? AND creator_user_id = ?", "personal", userID)
		}
		if !remove {
			query = query.Where("COALESCE(deleted_at, 0) = 0")
		}
		if err := query.First(&mapping).Error; err != nil {
			return err
		}
		if mapping.Kind == "project" && access.Role != "owner" {
			return ErrDomesticProjectPermission
		}
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ?", tokenID, access.PayerUserID).First(&token).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		updates := make(map[string]any, 2)
		if mapping.RevokedAt == 0 {
			mapping.RevokedAt = now
			updates["revoked_at"] = now
		}
		if remove && mapping.DeletedAt == 0 {
			mapping.DeletedAt = now
			updates["deleted_at"] = now
		}
		if len(updates) > 0 {
			// Keep the mapping and token rows for usage attribution and pending task settlement.
			if err := tx.Model(&mapping).UpdateColumns(updates).Error; err != nil {
				return err
			}
		}
		if err := invalidateTokenCacheForMutation(token.Key); err != nil {
			return err
		}
		token.Status = common.TokenStatusDisabled
		return tx.Model(&token).Update("status", token.Status).Error
	})
	if err != nil {
		return DomesticKeyView{}, err
	}
	return domesticKeyView(mapping, token), nil
}

// ValidateDomesticKeyAccess uses the current database state for project
// permissions and for the operator exception for unmapped keys.
func ValidateDomesticKeyAccess(db *gorm.DB, token *Token) (bool, error) {
	if token == nil || token.Id <= 0 {
		return false, ErrTokenInvalid
	}
	var state struct {
		TokenID int
		Allowed bool
	}
	// Keep the mappings table as the left side. An incomplete relationship is a
	// disabled domestic key, while an absent mapping denotes a legacy gateway key.
	err := db.Table("domestic_project_keys AS k").
		Joins("LEFT JOIN tokens AS t ON t.id = k.token_id AND t.deleted_at IS NULL").
		Joins("LEFT JOIN domestic_projects AS p ON p.id = k.project_id").
		Joins("LEFT JOIN domestic_accounts AS a ON a.id = p.account_id AND a.owner_user_id = t.user_id").
		Joins("LEFT JOIN users AS payer ON payer.id = a.owner_user_id AND payer.deleted_at IS NULL AND payer.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN users AS actor ON actor.id = k.creator_user_id AND actor.deleted_at IS NULL AND actor.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN domestic_account_members AS m ON m.account_id = a.id AND m.user_id = actor.id").
		Joins("LEFT JOIN domestic_project_grants AS g ON g.project_id = p.id AND g.user_id = m.user_id").
		Where("k.token_id = ?", token.Id).
		Select(`k.token_id, CASE WHEN COALESCE(k.revoked_at, 0) = 0 AND COALESCE(k.deleted_at, 0) = 0
			AND t.status = ? AND (t.expired_time = -1 OR t.expired_time > ?) AND payer.id = ?
			AND (k.kind = ? OR (k.kind = ? AND m.user_id IS NOT NULL AND (
				m.user_id = a.owner_user_id OR (a.kind = ? AND
				(m.role = ? OR (m.role = ? AND g.role IN ?)))
			))) THEN 1 ELSE 0 END AS allowed`,
			common.TokenStatusEnabled, common.GetTimestamp(), token.UserId, "project", "personal", "enterprise", "admin", "member", []string{"admin", "member"}).Scan(&state).Error
	if err != nil {
		return false, fmt.Errorf("%w: %v", ErrDatabase, err)
	}
	if state.TokenID == 0 {
		var operator User
		err = db.Select("id").Where("id = ? AND status = ? AND role IN ?", token.UserId, common.UserStatusEnabled,
			[]int{common.RoleAdminUser, common.RoleRootUser}).Take(&operator).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, ErrTokenInvalid
		}
		if err != nil {
			return false, fmt.Errorf("%w: %v", ErrDatabase, err)
		}
		return false, nil
	}
	if !state.Allowed {
		return true, ErrTokenInvalid
	}
	return true, nil
}

// DomesticProjectKeyIDs returns the protected subset of an owner's tokens requested for legacy reveal.
func DomesticProjectKeyIDs(db *gorm.DB, userID int, ids []int) ([]int, error) {
	if len(ids) == 0 {
		return []int{}, nil
	}
	owned := db.Model(&Token{}).Select("id").Where("user_id = ? AND id IN ?", userID, ids)
	var protected []int
	err := db.Model(&DomesticProjectKey{}).Where("token_id IN (?)", owned).Pluck("token_id", &protected).Error
	return protected, err
}
