package model

import (
	"errors"
	"math"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

type DomesticCampaignInput struct {
	Title     string `json:"title"`
	Code      string `json:"code"`
	AmountFen int64  `json:"amount_fen"`
	StartsAt  int64  `json:"starts_at"`
	EndsAt    int64  `json:"ends_at"`
}

type DomesticCampaign struct {
	ID        int    `json:"id" gorm:"primaryKey"`
	Title     string `json:"title" gorm:"size:100;not null"`
	Code      string `json:"code" gorm:"size:4;not null;uniqueIndex"`
	AmountFen int64  `json:"amount_fen" gorm:"not null"`
	StartsAt  int64  `json:"starts_at" gorm:"not null"`
	EndsAt    int64  `json:"ends_at" gorm:"not null"`
	Enabled   bool   `json:"enabled" gorm:"not null"`
	CreatedAt int64  `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticCampaignSummary struct {
	DomesticCampaign
	IssuedCount     int64 `json:"issued_count"`
	IssuedAmountFen int64 `json:"issued_amount_fen"`
}

type DomesticCampaignGrant struct {
	ID         int    `json:"id" gorm:"primaryKey"`
	CampaignID int    `json:"campaign_id" gorm:"index;not null"`
	AccountID  int    `json:"account_id" gorm:"index;not null"`
	UserID     int    `json:"user_id" gorm:"uniqueIndex;not null"`
	Code       string `json:"code" gorm:"size:4;not null"`
	AmountFen  int64  `json:"amount_fen" gorm:"not null"`
	Quota      int    `json:"quota" gorm:"type:bigint;not null"`
	CreatedAt  int64  `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticAccountCampaignGrant struct {
	Title     string `json:"title"`
	AmountFen int64  `json:"amount_fen"`
	CreatedAt int64  `json:"created_at"`
}

func GetDomesticAccountCampaignGrant(db *gorm.DB, actorID, accountID int) (*DomesticAccountCampaignGrant, error) {
	var row struct {
		DomesticAccountCampaignGrant
		GrantID *int
	}
	err := db.Table("domestic_accounts AS a").
		Joins("JOIN users AS u ON u.id = a.owner_user_id AND u.deleted_at IS NULL AND u.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN domestic_campaign_grants AS g ON g.account_id = a.id").
		Joins("LEFT JOIN domestic_campaigns AS c ON c.id = g.campaign_id").
		Where("a.id = ? AND a.owner_user_id = ?", accountID, actorID).
		Select("g.id AS grant_id, c.title, g.amount_fen, g.created_at").Take(&row).Error
	if err != nil {
		return nil, err
	}
	if row.GrantID == nil {
		return nil, nil
	}
	return &row.DomesticAccountCampaignGrant, nil
}

var (
	ErrDomesticCampaignCode       = errors.New("Campaign code must contain four ASCII letters or digits")
	ErrDomesticCampaignUnknown    = errors.New("Unknown campaign code")
	ErrDomesticCampaignNotStarted = errors.New("This campaign has not started")
	ErrDomesticCampaignExpired    = errors.New("This campaign has expired")
	ErrDomesticCampaignPaused     = errors.New("This campaign is paused")
	ErrDomesticCampaignClaimed    = errors.New("A signup campaign grant has already been issued to this user")
	ErrDomesticCampaignInput      = errors.New("Invalid campaign parameters")
	ErrDomesticCampaignAmount     = errors.New("Invalid campaign amount")
	ErrDomesticCampaignDuplicate  = errors.New("A campaign with this code already exists")
)

func MigrateDomesticCampaign(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticCampaign{}, &DomesticCampaignGrant{})
}

func normalizeDomesticCampaignCode(code string) (string, error) {
	if len(code) != 4 {
		return "", ErrDomesticCampaignCode
	}
	for _, c := range code {
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return "", ErrDomesticCampaignCode
		}
	}
	return strings.ToUpper(code), nil
}

// The wallet uses units per USD while the campaign promises its amount in CNY.
func domesticCampaignQuota(amountFen int64) (int, error) {
	unit, rate := common.QuotaPerUnit, operation_setting.USDExchangeRate
	if amountFen <= 0 || !(unit > 0 && rate > 0) || math.IsInf(unit, 0) || math.IsInf(rate, 0) {
		return 0, ErrDomesticCampaignAmount
	}
	quota, err := common.WalletQuotaFromDecimalStrict(decimal.New(amountFen, -2).Mul(decimal.NewFromFloat(unit)).Div(decimal.NewFromFloat(rate)))
	if err != nil || quota <= 0 {
		return 0, ErrDomesticCampaignAmount
	}
	return quota, nil
}

func CreateDomesticCampaign(db *gorm.DB, input DomesticCampaignInput) (DomesticCampaign, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" || utf8.RuneCountInString(title) > 100 || input.StartsAt <= 0 ||
		input.EndsAt <= input.StartsAt || input.EndsAt <= common.GetTimestamp() {
		return DomesticCampaign{}, ErrDomesticCampaignInput
	}
	code, err := normalizeDomesticCampaignCode(input.Code)
	if err != nil {
		return DomesticCampaign{}, err
	}
	if _, err = domesticCampaignQuota(input.AmountFen); err != nil {
		return DomesticCampaign{}, err
	}
	campaign := DomesticCampaign{Title: title, Code: code, AmountFen: input.AmountFen, StartsAt: input.StartsAt, EndsAt: input.EndsAt, Enabled: true}
	if err := db.Create(&campaign).Error; err != nil {
		// The database unique index decides concurrent creates.
		var existing int64
		if check := db.Model(&DomesticCampaign{}).Where("code = ?", code).Count(&existing); check.Error == nil && existing > 0 {
			return DomesticCampaign{}, ErrDomesticCampaignDuplicate
		}
		return DomesticCampaign{}, err
	}
	return campaign, nil
}

func SetDomesticCampaignEnabled(db *gorm.DB, id int, enabled bool) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var campaign DomesticCampaign
		if id <= 0 {
			return gorm.ErrRecordNotFound
		}
		if err := lockForUpdate(tx).First(&campaign, id).Error; err != nil {
			return err
		}
		if campaign.Enabled == enabled {
			return nil
		}
		return tx.Model(&campaign).Update("enabled", enabled).Error
	})
}

func (campaign DomesticCampaign) activeAt(now int64) error {
	switch {
	case !campaign.Enabled:
		return ErrDomesticCampaignPaused
	case now < campaign.StartsAt:
		return ErrDomesticCampaignNotStarted
	case now >= campaign.EndsAt:
		return ErrDomesticCampaignExpired
	default:
		return nil
	}
}

func PreviewDomesticCampaign(db *gorm.DB, code string) (DomesticCampaign, error) {
	code, err := normalizeDomesticCampaignCode(code)
	if err != nil {
		return DomesticCampaign{}, err
	}
	var campaign DomesticCampaign
	err = db.Where("code = ?", code).Take(&campaign).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return DomesticCampaign{}, ErrDomesticCampaignUnknown
	}
	if err != nil {
		return DomesticCampaign{}, err
	}
	if err := campaign.activeAt(common.GetTimestamp()); err != nil {
		return DomesticCampaign{}, err
	}
	return campaign, nil
}

// ClaimDomesticSignupCampaign is only called after inserting a new user in the
// same transaction. On any error the caller rolls back the user and wallet together.
func ClaimDomesticSignupCampaign(tx *gorm.DB, userID int, code string) (*DomesticCampaignGrant, error) {
	if code == "" {
		return nil, nil
	}
	if _, ok := tx.Statement.ConnPool.(gorm.TxCommitter); !ok {
		return nil, gorm.ErrInvalidTransaction
	}
	code, err := normalizeDomesticCampaignCode(code)
	if err != nil {
		return nil, err
	}
	account, _, err := ensureDomesticOwner(tx, userID)
	if err != nil {
		return nil, err
	}
	var existing int64
	if err = tx.Model(&DomesticCampaignGrant{}).Where("user_id = ?", userID).Count(&existing).Error; err != nil {
		return nil, err
	}
	if existing > 0 {
		return nil, ErrDomesticCampaignClaimed
	}
	// Lock the campaign before checking its window, so a pause or resume that
	// won the lock first is visible even when an earlier preview succeeded.
	var campaign DomesticCampaign
	if err := lockForUpdate(tx).Where("code = ?", code).Take(&campaign).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrDomesticCampaignUnknown
		}
		return nil, err
	}
	now := common.GetTimestamp()
	if err := campaign.activeAt(now); err != nil {
		return nil, err
	}
	quota, err := domesticCampaignQuota(campaign.AmountFen)
	if err != nil {
		return nil, err
	}
	grant := DomesticCampaignGrant{CampaignID: campaign.ID, Code: campaign.Code, UserID: userID, AccountID: account.ID, AmountFen: campaign.AmountFen, Quota: quota, CreatedAt: now}
	if err = creditTopUpQuota(tx, userID, quota, nil); err != nil {
		return nil, err
	}
	if err = tx.Create(&grant).Error; err != nil {
		return nil, err
	}
	return &grant, nil
}

func ListDomesticCampaigns(db *gorm.DB, offset, limit int) ([]DomesticCampaignSummary, int64, error) {
	if offset < 0 || limit < 1 || limit > 100 {
		return nil, 0, ErrDomesticCampaignInput
	}
	var total int64
	base := db.Model(&DomesticCampaign{})
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	// Each indexed subquery only visits grants for one campaign on this page.
	page := db.Model(&DomesticCampaign{}).Order("id DESC").Offset(offset).Limit(limit)
	grants := db.Model(&DomesticCampaignGrant{}).Where("campaign_id = campaigns.id").Session(&gorm.Session{})
	items := []DomesticCampaignSummary{}
	err := db.Table("(?) AS campaigns", page).
		Select("campaigns.*, (?) AS issued_count, (?) AS issued_amount_fen",
			grants.Select("COUNT(*)"), grants.Select("COALESCE(SUM(amount_fen), 0)")).
		Order("campaigns.id DESC").Scan(&items).Error
	return items, total, err
}

func ListDomesticCampaignGrants(db *gorm.DB, campaignID, offset, limit int) ([]DomesticCampaignGrant, int64, error) {
	if campaignID < 0 || offset < 0 || limit < 1 || limit > 100 {
		return nil, 0, ErrDomesticCampaignInput
	}
	query := db.Model(&DomesticCampaignGrant{})
	if campaignID > 0 {
		query = query.Where("campaign_id = ?", campaignID)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticCampaignGrant{}
	err := query.Order("id DESC").Offset(offset).Limit(limit).Find(&items).Error
	return items, total, err
}
