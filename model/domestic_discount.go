package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const DomesticFullPriceBasisPoints = 10000

var ErrDomesticDiscountInput = errors.New("Invalid account model discount")

type DomesticModelDiscount struct {
	AccountID int `json:"account_id" gorm:"primaryKey;autoIncrement:false"`
	// A lowercase ASCII digest keeps the exact model identifier unique even on
	// case- or accent-insensitive MySQL collations.
	ModelDigest string `json:"-" gorm:"primaryKey;size:64"`
	ModelName   string `json:"model_name" gorm:"size:255;not null"`
	BasisPoints int    `json:"basis_points" gorm:"not null"`
	UpdatedAt   int64  `json:"updated_at" gorm:"autoUpdateTime"`
}

type DomesticDiscountAccount struct {
	AccountID   int    `json:"account_id"`
	Kind        string `json:"kind"`
	Username    string `json:"username"`
	CompanyName string `json:"company_name"`
}

type DomesticDiscountRule struct {
	DomesticDiscountAccount
	ModelName   string `json:"model_name"`
	BasisPoints int    `json:"basis_points"`
	UpdatedAt   int64  `json:"updated_at"`
}

func MigrateDomesticDiscounts(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticModelDiscount{}, &DomesticModelPromotion{})
}

func domesticDiscountDigest(name string) (string, error) {
	if name == "" || len(name) > 255 || !utf8.ValidString(name) || strings.IndexFunc(name, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
		return "", ErrDomesticDiscountInput
	}
	digest := sha256.Sum256([]byte(name))
	return hex.EncodeToString(digest[:]), nil
}

// Lookups always use the public name submitted by the customer. Upstream aliases
// and the routing group are not part of a retail price agreement.
func LookupDomesticModelDiscount(db *gorm.DB, payerUserID int, modelName string) (int, error) {
	digest, err := domesticDiscountDigest(modelName)
	if err != nil {
		return 0, err
	}
	if payerUserID <= 0 {
		return 0, ErrDomesticDiscountInput
	}
	account := db.Model(&DomesticAccount{}).Select("id").Where("owner_user_id = ?", payerUserID)
	var result DomesticModelDiscount
	row := db.Select("model_name", "basis_points").Where("account_id = (?) AND model_digest = ?", account, digest).Limit(1).Find(&result)
	if row.Error != nil {
		return 0, row.Error
	}
	if row.RowsAffected == 0 {
		return DomesticFullPriceBasisPoints, nil
	}
	if result.ModelName != modelName || result.BasisPoints < 1 || result.BasisPoints >= DomesticFullPriceBasisPoints {
		return 0, ErrDomesticDiscountInput
	}
	return result.BasisPoints, nil
}

func SetDomesticModelDiscount(db *gorm.DB, accountID int, modelName string, basisPoints int) error {
	digest, err := domesticDiscountDigest(modelName)
	if err != nil {
		return err
	}
	if accountID <= 0 || basisPoints < 1 || basisPoints > DomesticFullPriceBasisPoints {
		return ErrDomesticDiscountInput
	}
	return db.Transaction(func(tx *gorm.DB) error {
		// The first statement takes the account's write lock before any read on
		// SQLite and InnoDB; save and restore-to-public serialize on the same row.
		if err := tx.Model(&DomesticAccount{}).Where("id = ?", accountID).UpdateColumn("kind", gorm.Expr("kind")).Error; err != nil {
			return err
		}
		var account DomesticAccount
		if err := tx.Select("id").Where("id = ?", accountID).Take(&account).Error; err != nil {
			return err
		}
		if basisPoints == DomesticFullPriceBasisPoints {
			return tx.Where("account_id = ? AND model_digest = ?", accountID, digest).Delete(&DomesticModelDiscount{}).Error
		}
		rule := DomesticModelDiscount{AccountID: accountID, ModelName: modelName, ModelDigest: digest, BasisPoints: basisPoints, UpdatedAt: common.GetTimestamp()}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "account_id"}, {Name: "model_digest"}}, DoUpdates: clause.AssignmentColumns([]string{"basis_points", "updated_at"})}).Create(&rule).Error
	})
}

func domesticDiscountAccounts(db *gorm.DB) *gorm.DB {
	return db.Table("domestic_accounts AS a").
		Joins("JOIN users AS u ON u.id = a.owner_user_id AND u.deleted_at IS NULL").
		Joins("LEFT JOIN domestic_enterprise_applications AS e ON e.account_id = a.id AND e.status = ?", "approved")
}

const domesticDiscountAccountFields = "a.id AS account_id, a.kind, u.username, COALESCE(e.company_name, '') AS company_name"

func ListDomesticDiscountAccounts(db *gorm.DB, keyword string, offset, limit int) ([]DomesticDiscountAccount, int64, error) {
	if offset < 0 || limit < 1 || limit > 100 || len(keyword) > 256 {
		return nil, 0, ErrDomesticDiscountInput
	}
	query := domesticDiscountAccounts(db)
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword) + "%"
		filter := db.Where("LOWER(u.username) LIKE LOWER(?) ESCAPE '!' OR LOWER(e.company_name) LIKE LOWER(?) ESCAPE '!'", pattern, pattern)
		if id, err := strconv.Atoi(keyword); err == nil && id > 0 {
			filter = filter.Or("a.id = ?", id)
		}
		query = query.Where(filter)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticDiscountAccount{}
	err := query.Select(domesticDiscountAccountFields).Order("a.id DESC").Offset(offset).Limit(limit).Scan(&items).Error
	return items, count, err
}

func ListDomesticDiscountRules(db *gorm.DB, accountID, offset, limit int) ([]DomesticDiscountRule, int64, error) {
	if accountID < 0 || offset < 0 || limit < 1 || limit > 100 {
		return nil, 0, ErrDomesticDiscountInput
	}
	query := domesticDiscountAccounts(db).Joins("JOIN domestic_model_discounts AS d ON d.account_id = a.id")
	if accountID > 0 {
		query = query.Where("a.id = ?", accountID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticDiscountRule{}
	err := query.Select(domesticDiscountAccountFields + ", d.model_name, d.basis_points, d.updated_at").
		Order("d.updated_at DESC, d.account_id ASC, d.model_digest ASC").Offset(offset).Limit(limit).Scan(&items).Error
	return items, count, err
}
