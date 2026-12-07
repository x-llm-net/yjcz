package model

import (
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrDomesticPromotionInput    = errors.New("Invalid promotion details")
	ErrDomesticPromotionCode     = errors.New("The promotion code is invalid or unavailable.")
	ErrDomesticPromotionConflict = errors.New("The promotion record has changed. Refresh and try again.")
	domesticPromotionCodePattern = regexp.MustCompile("^[A-Z0-9]{4,20}$")
)

type DomesticCommissionTier struct {
	ThroughMonth int   `json:"through_month"`
	BasisPoints  int64 `json:"basis_points"`
}

type DomesticPromotionLink struct {
	ID               int                      `json:"id" gorm:"primaryKey"`
	Code             string                   `json:"code" gorm:"size:20;not null;uniqueIndex"`
	Channel          string                   `json:"channel" gorm:"size:80;not null"`
	PartnerAccountID int                      `json:"partner_account_id" gorm:"not null;index"`
	PartnerUsername  string                   `json:"partner_username" gorm:"->;-:migration"`
	Tiers            []DomesticCommissionTier `json:"tiers" gorm:"serializer:json;type:text"`
	Enabled          bool                     `json:"enabled" gorm:"not null"`
	Visits           int64                    `json:"visits" gorm:"type:bigint;not null"`
	CreatedAt        int64                    `json:"created_at" gorm:"autoCreateTime"`
}

type DomesticPromotionAttribution struct {
	AccountID        int                      `gorm:"primaryKey;autoIncrement:false"`
	LinkID           int                      `gorm:"not null;index"`
	PartnerAccountID int                      `gorm:"not null;index"`
	Tiers            []DomesticCommissionTier `gorm:"serializer:json;type:text"`
	CreatedAt        int64                    `gorm:"not null"`
}

type DomesticPromotionRefund struct {
	Source      string `gorm:"size:8;primaryKey"`
	OrderID     int    `gorm:"primaryKey;autoIncrement:false"`
	RefundedFen int64  `gorm:"type:bigint;not null"`
	Reference   string `gorm:"size:128;not null"`
	ReviewedBy  int    `gorm:"not null"`
	UpdatedAt   int64
}

type DomesticPromotionWithdrawal struct {
	ID               int     `json:"id" gorm:"primaryKey"`
	PartnerAccountID int     `json:"partner_account_id" gorm:"not null;index"`
	PartnerUsername  string  `json:"partner_username,omitempty" gorm:"->;-:migration"`
	AmountFen        int64   `json:"amount_fen" gorm:"type:bigint;not null"`
	Status           string  `json:"status" gorm:"size:16;not null;index"`
	ReviewedBy       int     `json:"-" `
	Note             string  `json:"note,omitempty" gorm:"size:128"`
	TransferRef      *string `json:"-" gorm:"size:128;uniqueIndex"`
	CreatedAt        int64   `json:"created_at" gorm:"autoCreateTime"`
	UpdatedAt        int64   `json:"updated_at" gorm:"autoUpdateTime"`
}

type DomesticPromotionOrder struct {
	Source        string `json:"source"`
	OrderID       int    `json:"order_id"`
	Number        string `json:"number"`
	LinkID        int    `json:"link_id"`
	PaidAt        int64  `json:"paid_at"`
	AmountFen     int64  `json:"amount_fen"`
	RefundedFen   int64  `json:"refunded_fen"`
	CommissionFen int64  `json:"commission_fen"`
}

type domesticPromotionOrderRow struct {
	DomesticPromotionOrder
	AccountID        int
	PartnerAccountID int
}

type DomesticPromotionStats struct {
	DomesticPromotionLink
	Signups       int64 `json:"signups"`
	Paying        int   `json:"paying"`
	NetCashFen    int64 `json:"net_cash_fen"`
	CommissionFen int64 `json:"commission_fen"`
}

type DomesticPromotionReport struct {
	Links        []DomesticPromotionStats      `json:"links"`
	Orders       []DomesticPromotionOrder      `json:"orders"`
	Withdrawals  []DomesticPromotionWithdrawal `json:"withdrawals"`
	AvailableFen int64                         `json:"available_fen"`
}

const (
	domesticWithdrawalPending    = "pending"
	domesticWithdrawalProcessing = "processing"
	domesticWithdrawalPaid       = "paid"
	domesticWithdrawalRejected   = "rejected"
)

func MigrateDomesticPromotions(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticPromotionLink{}, &DomesticPromotionAttribution{}, &DomesticPromotionRefund{}, &DomesticPromotionWithdrawal{})
}

func domesticPromotionPartners(db *gorm.DB) *gorm.DB {
	return db.Table("domestic_accounts AS a").
		Joins("JOIN users AS u ON u.id = a.owner_user_id AND u.deleted_at IS NULL").
		Where("u.status = ?", common.UserStatusEnabled)
}

// SearchDomesticPromotionPartners returns only usernames that can own a promotion link.
func SearchDomesticPromotionPartners(db *gorm.DB, keyword string) ([]string, error) {
	usernames := []string{}
	keyword = strings.TrimSpace(keyword)
	if !validDomesticPromotionText(keyword, UserNameMaxLength) {
		return usernames, nil
	}
	pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword) + "%"
	err := domesticPromotionPartners(db).
		Where("LOWER(u.username) LIKE LOWER(?) ESCAPE '!'", pattern).
		Order("u.username ASC").Limit(10).Pluck("u.username", &usernames).Error
	return usernames, err
}

func SaveDomesticPromotionLink(db *gorm.DB, id int, link DomesticPromotionLink, username string) error {
	link.Code = strings.ToUpper(strings.TrimSpace(link.Code))
	link.Channel = strings.TrimSpace(link.Channel)
	username = strings.TrimSpace(username)
	if !domesticPromotionCodePattern.MatchString(link.Code) || !validDomesticPromotionText(link.Channel, 80) || len(link.Tiers) > 3 ||
		(username == "") != (len(link.Tiers) == 0) {
		return ErrDomesticPromotionInput
	}
	var through int
	for _, tier := range link.Tiers {
		if tier.ThroughMonth <= through || tier.ThroughMonth > 36 || tier.BasisPoints < 1 || tier.BasisPoints > 10000 {
			return ErrDomesticPromotionInput
		}
		through = tier.ThroughMonth
	}

	link.PartnerAccountID = 0
	if username != "" {
		var partner DomesticAccount
		err := domesticPromotionPartners(db).
			Select("a.id").Where("u.username = ?", username).Take(&partner).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrDomesticPromotionInput
		}
		if err != nil {
			return err
		}
		link.PartnerAccountID = partner.ID
	}

	if id == 0 {
		result := db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "code"}}, DoNothing: true}).Create(&link)
		if result.Error != nil {
			return result.Error
		}
		if link.ID == 0 || result.RowsAffected == 0 {
			return ErrDomesticPromotionConflict
		}
		return nil
	}
	result := db.Model(&DomesticPromotionLink{}).Where("id = ? AND code = ? AND partner_account_id = ?", id, link.Code, link.PartnerAccountID).
		Select("channel", "tiers", "enabled").Updates(&link)
	if result.Error != nil {
		return result.Error
	}
	// MySQL can report zero affected rows for a no-op update.
	if result.RowsAffected == 0 {
		var count int64
		if err := db.Model(&DomesticPromotionLink{}).Where("id = ? AND code = ? AND partner_account_id = ?", id, link.Code, link.PartnerAccountID).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			return ErrDomesticPromotionConflict
		}
	}
	return nil
}

func VisitDomesticPromotionLink(db *gorm.DB, code string) (bool, error) {
	code = strings.ToUpper(code)
	if !domesticPromotionCodePattern.MatchString(code) {
		return false, nil
	}
	result := db.Model(&DomesticPromotionLink{}).
		Where("code = ? AND enabled = ?", code, true).
		UpdateColumn("visits", gorm.Expr("visits + 1"))
	return result.RowsAffected == 1, result.Error
}

func BindDomesticPromotion(tx *gorm.DB, accountID int, code string, now int64) error {
	code = strings.ToUpper(strings.TrimSpace(code))
	if !domesticPromotionCodePattern.MatchString(code) {
		return ErrDomesticPromotionCode
	}
	var link DomesticPromotionLink
	err := lockForUpdate(tx).Where("code = ? AND enabled = ?", code, true).Take(&link).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrDomesticPromotionCode
	}
	if err != nil {
		return err
	}
	return tx.Create(&DomesticPromotionAttribution{
		AccountID: accountID, LinkID: link.ID, PartnerAccountID: link.PartnerAccountID,
		Tiers: link.Tiers, CreatedAt: now,
	}).Error
}

// The end of a calendar month is clamped to that month's last day in China time.
func domesticPromotionTierEnd(start int64, months int) int64 {
	t := time.Unix(start, 0).In(time.FixedZone("CST", 8*60*60))
	first := time.Date(t.Year(), t.Month()+time.Month(months), 1, t.Hour(), t.Minute(), t.Second(), 0, t.Location())
	lastDay := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(t.Day(), lastDay)-1).Unix()
}

func validDomesticPromotionText(value string, maxLength int) bool {
	return value != "" && utf8.ValidString(value) && utf8.RuneCountInString(value) <= maxLength && strings.IndexFunc(value, unicode.IsControl) < 0
}

// Only the two account-scoped cash recharge flows produce eligible orders.
func domesticPromotionPaidOrders(db *gorm.DB) *gorm.DB {
	card := db.Table("top_ups AS t").Select("'online' AS source, t.id AS order_id, t.trade_no AS number, t.account_id, t.cash_confirmed_at AS paid_at, t.amount_fen").
		Where("t.account_id > 0 AND t.status = ? AND t.payment_provider = ? AND t.cash_confirmed_at > 0 AND t.amount_fen > 0", common.TopUpStatusSuccess, PaymentProviderEpay)
	bank := db.Table("domestic_bank_topups AS b").Select("'bank' AS source, b.id AS order_id, b.order_no AS number, b.account_id, b.completed_at AS paid_at, b.amount_fen").
		Where("b.status = ? AND b.amount_fen > 0", "completed")
	return db.Table("(? UNION ALL ?) AS orders", card, bank).
		Joins("JOIN domestic_promotion_attributions AS a ON a.account_id = orders.account_id AND orders.paid_at >= a.created_at").
		Joins("LEFT JOIN domestic_promotion_refunds AS r ON r.source = orders.source AND r.order_id = orders.order_id").
		Select("orders.*, a.link_id, a.partner_account_id, COALESCE(r.refunded_fen, 0) AS refunded_fen")
}

func GetDomesticPromotionReport(db *gorm.DB, actorID int, admin bool, orderNumber string) (DomesticPromotionReport, error) {
	report := DomesticPromotionReport{Links: []DomesticPromotionStats{}, Orders: []DomesticPromotionOrder{}, Withdrawals: []DomesticPromotionWithdrawal{}}
	links := db.Table("domestic_promotion_links AS l").
		Joins("LEFT JOIN domestic_accounts AS account ON account.id = l.partner_account_id").
		Joins("LEFT JOIN users AS u ON u.id = account.owner_user_id").
		Select("l.*, COALESCE(u.username, '') AS partner_username")
	attributions := db.Model(&DomesticPromotionAttribution{})
	orders := domesticPromotionPaidOrders(db)
	payouts := db.Table("domestic_promotion_withdrawals AS w").
		Joins("JOIN domestic_accounts AS account ON account.id = w.partner_account_id").
		Joins("JOIN users AS u ON u.id = account.owner_user_id").
		Select("w.*, u.username AS partner_username")
	if !admin {
		owner := db.Model(&DomesticAccount{}).Select("id").Where("owner_user_id = ?", actorID)
		links = links.Where("l.partner_account_id IN (?)", owner)
		attributions = attributions.Where("partner_account_id IN (?)", owner)
		orders = orders.Where("a.partner_account_id IN (?)", owner)
		payouts = payouts.Where("w.partner_account_id IN (?)", owner)
	}
	if err := links.Order("l.id DESC").Find(&report.Links).Error; err != nil {
		return report, err
	}

	var bindings []DomesticPromotionAttribution
	if err := attributions.Find(&bindings).Error; err != nil {
		return report, err
	}
	stats := make(map[int]*DomesticPromotionStats, len(report.Links))
	for i := range report.Links {
		stats[report.Links[i].ID] = &report.Links[i]
	}
	customers := make(map[int]DomesticPromotionAttribution, len(bindings))
	for _, binding := range bindings {
		customers[binding.AccountID] = binding
		if row := stats[binding.LinkID]; row != nil {
			row.Signups++
		}
	}

	var order domesticPromotionOrderRow
	rows, err := orders.Order("orders.paid_at DESC, orders.source DESC, orders.order_id DESC").Rows()
	if err != nil {
		return report, err
	}
	// Close the cursor explicitly before issuing another query in the same transaction.
	defer rows.Close()
	paidCustomers := make(map[int]struct{})
	for rows.Next() {
		order = domesticPromotionOrderRow{}
		if err := db.ScanRows(rows, &order); err != nil {
			return report, err
		}
		binding := customers[order.AccountID]
		row := stats[binding.LinkID]
		if row == nil {
			continue
		}
		net := max(0, order.AmountFen-order.RefundedFen)
		if _, paid := paidCustomers[order.AccountID]; !paid && net > 0 {
			paidCustomers[order.AccountID] = struct{}{}
			row.Paying++
		}
		for _, tier := range binding.Tiers {
			if order.PaidAt < domesticPromotionTierEnd(binding.CreatedAt, tier.ThroughMonth) {
				order.CommissionFen = decimal.NewFromInt(net).Mul(decimal.New(tier.BasisPoints, -4)).Round(0).IntPart()
				break
			}
		}
		row.NetCashFen += net
		row.CommissionFen += order.CommissionFen
		report.AvailableFen += order.CommissionFen
		if len(report.Orders) < 100 && (orderNumber == "" || order.Number == orderNumber) {
			if !admin {
				order.Number = ""
			}
			report.Orders = append(report.Orders, order.DomesticPromotionOrder)
		}
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if err := rows.Close(); err != nil {
		return report, err
	}

	if err := payouts.Session(&gorm.Session{}).Order("CASE WHEN w.status IN ('pending', 'processing') THEN 0 ELSE 1 END, w.id DESC").Limit(100).Find(&report.Withdrawals).Error; err != nil {
		return report, err
	}
	if !admin {
		var reserved int64
		err := payouts.Session(&gorm.Session{}).
			Select("COALESCE(SUM(w.amount_fen), 0)").Where("w.status <> ?", domesticWithdrawalRejected).Scan(&reserved).Error
		if err != nil {
			return report, err
		}
		report.AvailableFen = max(0, report.AvailableFen-reserved)
	}
	return report, nil
}

func lockDomesticPromotionPartner(tx *gorm.DB, accountID int) error {
	// An actual write also serializes financial actions on SQLite, which lacks FOR UPDATE.
	lock := tx.Model(&DomesticAccount{}).Where("id = ?", accountID).UpdateColumn("owner_user_id", gorm.Expr("owner_user_id"))
	return lock.Error
}

func RequestDomesticPromotionWithdrawal(db *gorm.DB, actorID int, amountFen int64) error {
	if amountFen <= 0 {
		return ErrDomesticPromotionInput
	}
	var owner DomesticAccount
	if err := db.Where("owner_user_id = ?", actorID).Take(&owner).Error; err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockDomesticPromotionPartner(tx, owner.ID); err != nil {
			return err
		}
		var active int64
		if err := tx.Model(&DomesticPromotionWithdrawal{}).Where("partner_account_id = ? AND status IN ?", owner.ID,
			[]string{domesticWithdrawalPending, domesticWithdrawalProcessing}).Count(&active).Error; err != nil {
			return err
		}
		if active > 0 {
			return ErrDomesticPromotionConflict
		}
		report, err := GetDomesticPromotionReport(tx, actorID, false, "")
		if err != nil {
			return err
		}
		if amountFen > report.AvailableFen {
			return ErrDomesticPromotionConflict
		}
		return tx.Create(&DomesticPromotionWithdrawal{PartnerAccountID: owner.ID, AmountFen: amountFen, Status: domesticWithdrawalPending}).Error
	})
}

func ReviewDomesticPromotionWithdrawal(db *gorm.DB, id, reviewer int, status, note string) error {
	note = strings.TrimSpace(note)
	if !validDomesticPromotionText(note, 128) {
		return ErrDomesticPromotionInput
	}
	var payout DomesticPromotionWithdrawal
	if err := db.First(&payout, id).Error; err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockDomesticPromotionPartner(tx, payout.PartnerAccountID); err != nil {
			return err
		}
		if err := lockForUpdate(tx).First(&payout, id).Error; err != nil {
			return err
		}
		var owner DomesticAccount
		if err := tx.First(&owner, payout.PartnerAccountID).Error; err != nil {
			return err
		}
		if owner.OwnerUserID == reviewer {
			return ErrDomesticPromotionConflict
		}

		updates := map[string]any{"status": status, "reviewed_by": reviewer, "note": note}
		switch status {
		case domesticWithdrawalProcessing:
			if payout.Status != domesticWithdrawalPending {
				return ErrDomesticPromotionConflict
			}
			report, err := GetDomesticPromotionReport(tx, owner.OwnerUserID, false, "")
			if err != nil {
				return err
			}
			var committed int64
			if err := tx.Model(&DomesticPromotionWithdrawal{}).
				Where("partner_account_id = ? AND status = ?", owner.ID, domesticWithdrawalPaid).
				Select("COALESCE(SUM(amount_fen), 0)").Scan(&committed).Error; err != nil {
				return err
			}
			var earned int64
			for _, link := range report.Links {
				earned += link.CommissionFen
			}
			if earned-committed < payout.AmountFen {
				return ErrDomesticPromotionConflict
			}
		case domesticWithdrawalPaid:
			if payout.Status != domesticWithdrawalProcessing || payout.ReviewedBy != reviewer {
				return ErrDomesticPromotionConflict
			}
			var existing int64
			if err := tx.Model(&DomesticPromotionWithdrawal{}).Where("transfer_ref = ?", note).Count(&existing).Error; err != nil {
				return err
			}
			if existing != 0 {
				return ErrDomesticPromotionConflict
			}
			updates["transfer_ref"] = note
			updates["note"] = ""
		case domesticWithdrawalRejected:
			if payout.Status != domesticWithdrawalPending && (payout.Status != domesticWithdrawalProcessing || payout.ReviewedBy != reviewer) {
				return ErrDomesticPromotionConflict
			}
		default:
			return ErrDomesticPromotionInput
		}
		return tx.Model(&payout).Updates(updates).Error
	})
}

func RecordDomesticPromotionRefund(db *gorm.DB, source string, orderID, reviewer int, refundedFen int64, note string) error {
	note = strings.TrimSpace(note)
	if (source != "online" && source != "bank") || orderID <= 0 || refundedFen <= 0 || !validDomesticPromotionText(note, 128) {
		return ErrDomesticPromotionInput
	}
	var order domesticPromotionOrderRow
	if err := domesticPromotionPaidOrders(db).Where("orders.source = ? AND orders.order_id = ?", source, orderID).Take(&order).Error; err != nil {
		return err
	}
	if refundedFen > order.AmountFen {
		return ErrDomesticPromotionInput
	}
	return db.Transaction(func(tx *gorm.DB) error {
		accountID := order.PartnerAccountID
		if accountID == 0 {
			accountID = order.AccountID
		}
		if err := lockDomesticPromotionPartner(tx, accountID); err != nil {
			return err
		}
		var previous DomesticPromotionRefund
		query := tx.Where("source = ? AND order_id = ?", source, orderID)
		err := query.Take(&previous).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return tx.Create(&DomesticPromotionRefund{Source: source, OrderID: orderID, RefundedFen: refundedFen, Reference: note, ReviewedBy: reviewer}).Error
		}
		if err != nil {
			return err
		}
		if refundedFen == previous.RefundedFen && note == previous.Reference {
			return nil
		}
		if refundedFen <= previous.RefundedFen || note == previous.Reference {
			return ErrDomesticPromotionConflict
		}
		return tx.Model(&previous).Updates(map[string]any{"refunded_fen": refundedFen, "reference": note, "reviewed_by": reviewer}).Error
	})
}
