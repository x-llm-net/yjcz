package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type DomesticProjectKey struct {
	TokenID   int `gorm:"primaryKey;autoIncrement:false"`
	ProjectID int `gorm:"not null;index"`
}

type DomesticKeyView struct {
	ID        int    `json:"id"`
	ProjectID int    `json:"project_id"`
	Name      string `json:"name"`
	MaskedKey string `json:"masked_key"`
	Enabled   bool   `json:"enabled"`
	CreatedAt int64  `json:"created_at"`
}

type DomesticKeyIssued struct {
	DomesticKeyView
	Key string `json:"key"`
}

var (
	ErrDomesticKeyName  = errors.New("Key name must contain 1 to 50 bytes")
	ErrDomesticKeyLimit = errors.New("Maximum number of tokens reached")
)

func MigrateDomesticKeys(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticProjectKey{})
}

func domesticKeyView(projectID int, token Token) DomesticKeyView {
	return DomesticKeyView{ID: token.Id, ProjectID: projectID, Name: token.Name, MaskedKey: "sk-" + token.GetMaskedKey(), Enabled: token.Status == common.TokenStatusEnabled, CreatedAt: token.CreatedTime}
}

func domesticOwnedProject(db *gorm.DB, userID, projectID int) error {
	if userID <= 0 || projectID <= 0 {
		return gorm.ErrRecordNotFound
	}
	accounts := db.Model(&DomesticAccount{}).Select("id").Where("owner_user_id = ?", userID)
	return db.Select("id").Where("id = ? AND account_id IN (?)", projectID, accounts).First(&DomesticProject{}).Error
}

func ListDomesticKeys(db *gorm.DB, userID, projectID int) ([]DomesticKeyView, error) {
	if err := domesticOwnedProject(db, userID, projectID); err != nil {
		return nil, err
	}
	mapped := db.Model(&DomesticProjectKey{}).Select("token_id").Where("project_id = ?", projectID)
	var tokens []Token
	if err := db.Select("id", "name", "key", "status", "created_time").Where("user_id = ? AND id IN (?)", userID, mapped).Order("id DESC").Find(&tokens).Error; err != nil {
		return nil, err
	}
	result := make([]DomesticKeyView, 0, len(tokens))
	for _, token := range tokens {
		result = append(result, domesticKeyView(projectID, token))
	}
	return result, nil
}

func IssueDomesticKey(db *gorm.DB, userID, projectID int, name string) (DomesticKeyIssued, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 50 {
		return DomesticKeyIssued{}, ErrDomesticKeyName
	}
	var token Token
	err := db.Transaction(func(tx *gorm.DB) error {
		// Count every token the owner already has, including ones created outside this portal.
		// Bootstrap's owner lock serializes project-key issuance across the owner's projects.
		account, _, err := ensureDomesticOwner(tx, userID)
		if err != nil {
			return err
		}
		if projectID <= 0 {
			return gorm.ErrRecordNotFound
		}
		if err := tx.Select("id").Where("id = ? AND account_id = ?", projectID, account.ID).First(&DomesticProject{}).Error; err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&Token{}).Where("user_id = ?", userID).Count(&count).Error; err != nil {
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
		token = Token{UserId: userID, Name: name, Key: secret, Status: common.TokenStatusEnabled, CreatedTime: now, AccessedTime: now, ExpiredTime: -1, UnlimitedQuota: true, AllowUserQuotaQuery: true}
		// Token.Insert uses DB.Create. Use the same GORM create callbacks inside this
		// transaction so a mapping failure cannot leave an unowned usable credential.
		if err := tx.Create(&token).Error; err != nil {
			return err
		}
		return tx.Create(&DomesticProjectKey{TokenID: token.Id, ProjectID: projectID}).Error
	})
	if err != nil {
		return DomesticKeyIssued{}, err
	}
	return DomesticKeyIssued{DomesticKeyView: domesticKeyView(projectID, token), Key: "sk-" + token.GetFullKey()}, nil
}

func DisableDomesticKey(db *gorm.DB, userID, projectID, tokenID int) (DomesticKeyView, error) {
	if tokenID <= 0 {
		return DomesticKeyView{}, gorm.ErrRecordNotFound
	}
	var token Token
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := domesticOwnedProject(tx, userID, projectID); err != nil {
			return err
		}
		mapped := tx.Model(&DomesticProjectKey{}).Select("token_id").Where("project_id = ? AND token_id = ?", projectID, tokenID)
		if err := lockForUpdate(tx).Where("id IN (?) AND user_id = ?", mapped, userID).First(&token).Error; err != nil {
			return err
		}
		if err := invalidateTokenCacheForMutation(token.Key); err != nil {
			return err
		}
		if token.Status == common.TokenStatusDisabled {
			return nil
		}
		token.Status = common.TokenStatusDisabled
		return tx.Model(&token).Update("status", token.Status).Error
	})
	if err != nil {
		return DomesticKeyView{}, err
	}
	return domesticKeyView(projectID, token), nil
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
