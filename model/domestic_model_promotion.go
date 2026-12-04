package model

import (
	"slices"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
)

const (
	DomesticPromotionAllAccounts = "all"
	DomesticPromotionPersonal    = "personal"
	DomesticPromotionEnterprise  = "enterprise"
)

type DomesticPublicModelPromotion struct {
	Title       string `json:"title" gorm:"size:100;not null"`
	Description string `json:"description" gorm:"size:500;not null"`
	Audience    string `json:"audience" gorm:"size:16;not null;default:all"`
	BasisPoints int    `json:"basis_points" gorm:"not null"`
	EndsAt      int64  `json:"ends_at" gorm:"not null;index:idx_domestic_model_promotion_active,priority:2"`
}

type DomesticModelPromotionInput struct {
	DomesticPublicModelPromotion
	ModelNames []string `json:"model_names" gorm:"serializer:json;type:text;not null"`
	StartsAt   int64    `json:"starts_at" gorm:"not null"`
}

type DomesticModelPromotion struct {
	ID int `json:"id" gorm:"primaryKey"`
	DomesticModelPromotionInput
	Enabled bool `json:"enabled" gorm:"not null;index:idx_domestic_model_promotion_active,priority:1"`
}

// SaveDomesticModelPromotion creates a paused promotion or edits a promotion's
// terms without changing its enabled state.
func SaveDomesticModelPromotion(db *gorm.DB, id int, input DomesticModelPromotionInput, now int64) error {
	input.Title = strings.TrimSpace(input.Title)
	input.Description = strings.TrimSpace(input.Description)
	if input.Audience == "" {
		input.Audience = DomesticPromotionAllAccounts
	}
	switch input.Audience {
	case DomesticPromotionAllAccounts, DomesticPromotionPersonal, DomesticPromotionEnterprise:
	default:
		return ErrDomesticCampaignInput
	}
	if id < 0 || input.Title == "" || utf8.RuneCountInString(input.Title) > 100 ||
		utf8.RuneCountInString(input.Description) > 500 ||
		input.BasisPoints < 1 || input.BasisPoints >= DomesticFullPriceBasisPoints ||
		input.StartsAt <= 0 || input.EndsAt <= input.StartsAt || input.EndsAt <= now ||
		len(input.ModelNames) == 0 || len(input.ModelNames) > 100 {
		return ErrDomesticCampaignInput
	}
	seen := make(map[string]struct{}, len(input.ModelNames))
	for _, name := range input.ModelNames {
		if _, err := domesticDiscountDigest(name); err != nil {
			return ErrDomesticCampaignInput
		}
		if _, exists := seen[name]; exists {
			return ErrDomesticCampaignInput
		}
		seen[name] = struct{}{}
	}
	promotion := DomesticModelPromotion{ID: id, DomesticModelPromotionInput: input}
	if id == 0 {
		return db.Create(&promotion).Error
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var existing DomesticModelPromotion
		if err := lockForUpdate(tx).Select("id", "ends_at").First(&existing, id).Error; err != nil {
			return err
		}
		if existing.EndsAt <= now {
			return ErrDomesticCampaignExpired
		}
		return tx.Model(&promotion).Select("title", "description", "audience", "basis_points", "model_names", "starts_at", "ends_at").Updates(&promotion).Error
	})
}

func SetDomesticModelPromotionEnabled(db *gorm.DB, id int, enabled bool, now int64) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var promotion DomesticModelPromotion
		if err := lockForUpdate(tx).First(&promotion, id).Error; err != nil {
			return err
		}
		if enabled && promotion.EndsAt <= now {
			return ErrDomesticCampaignExpired
		}
		return tx.Model(&promotion).Update("enabled", enabled).Error
	})
}

func ListDomesticModelPromotions(db *gorm.DB, offset, limit int) ([]DomesticModelPromotion, int64, error) {
	items := []DomesticModelPromotion{}
	var total int64
	if err := db.Model(&DomesticModelPromotion{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := db.Order("id DESC").Offset(offset).Limit(limit).Find(&items).Error
	return items, total, err
}

// ActiveDomesticModelPromotions returns the lowest payable rates first, with
// the latest campaign winning ties so the catalog always shows one message.
func ActiveDomesticModelPromotions(db *gorm.DB, now int64) ([]DomesticModelPromotion, error) {
	var campaigns []DomesticModelPromotion
	err := db.Where("enabled = ? AND starts_at <= ? AND ends_at > ? AND basis_points > 0 AND basis_points < ?", true, now, now, DomesticFullPriceBasisPoints).
		Order("basis_points ASC, id DESC").Find(&campaigns).Error
	return campaigns, err
}

func LookupDomesticEffectiveModelDiscount(db *gorm.DB, payerUserID int, modelName string, now int64) (int, error) {
	accountRate, err := LookupDomesticModelDiscount(db, payerUserID, modelName)
	if err != nil {
		return 0, err
	}
	campaigns, err := ActiveDomesticModelPromotions(db.Select("model_names", "basis_points", "audience"), now)
	if err != nil {
		return 0, err
	}
	var payer *DomesticAccount
	for _, campaign := range campaigns {
		if campaign.BasisPoints >= accountRate {
			break
		}
		if !slices.Contains(campaign.ModelNames, modelName) {
			continue
		}
		if campaign.Audience == DomesticPromotionAllAccounts {
			return campaign.BasisPoints, nil
		}
		if payer == nil {
			payer = &DomesticAccount{}
			if err := db.Select("kind").Where("owner_user_id = ?", payerUserID).Limit(1).Find(payer).Error; err != nil {
				return 0, err
			}
		}
		if payer.Kind != "" && campaign.Audience == payer.Kind {
			return campaign.BasisPoints, nil
		}
	}
	return accountRate, nil
}
