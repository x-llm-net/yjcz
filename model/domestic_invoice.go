package model

import (
	"errors"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticInvoiceInput struct {
	BillingMonth string `json:"billing_month" gorm:"size:7;not null"`
	Title        string `json:"title" gorm:"size:128;not null"`
	TaxID        string `json:"tax_id" gorm:"size:32;not null"`
	Email        string `json:"email" gorm:"size:254;not null"`
}

type DomesticInvoice struct {
	ID        int `json:"id" gorm:"primaryKey"`
	AccountID int `json:"account_id" gorm:"not null;uniqueIndex:uidx_domestic_invoice_period"`
	// Rejected requests release the month for a corrected application.
	ActiveMonth          *string `json:"-" gorm:"size:7;uniqueIndex:uidx_domestic_invoice_period"`
	DomesticInvoiceInput `gorm:"embedded"`
	Status               string `json:"status" gorm:"size:12;not null;index"`
	AmountFen            int64  `json:"amount_fen"`
	InvoiceNumber        string `json:"invoice_number,omitempty" gorm:"size:64"`
	Reason               string `json:"reason,omitempty" gorm:"size:240"`
	CreatedAt            int64  `json:"created_at" gorm:"autoCreateTime"`
	ReviewedAt           int64  `json:"reviewed_at,omitempty"`
	ReviewedBy           int    `json:"-"`
}

type DomesticInvoiceReview struct {
	Status        string `json:"status"`
	AmountFen     int64  `json:"amount_fen"`
	InvoiceNumber string `json:"invoice_number"`
	Reason        string `json:"reason"`
}

var (
	ErrDomesticInvoiceInput    = errors.New("Invalid invoice details")
	ErrDomesticInvoiceConflict = errors.New("An invoice request already exists for this month or has been processed.")
	domesticInvoiceTaxID       = regexp.MustCompile("^[A-Z0-9]{8,32}$")
)

func MigrateDomesticInvoices(db *gorm.DB) error { return db.AutoMigrate(&DomesticInvoice{}) }

func validInvoiceText(value string, limit int) bool {
	return value != "" && utf8.ValidString(value) && utf8.RuneCountInString(value) <= limit &&
		strings.IndexFunc(value, unicode.IsControl) < 0
}

func CreateDomesticInvoice(db *gorm.DB, actorID, accountID int, input DomesticInvoiceInput) (DomesticInvoice, error) {
	input.Title = strings.TrimSpace(input.Title)
	input.Email = strings.TrimSpace(input.Email)
	input.TaxID = strings.ToUpper(strings.TrimSpace(input.TaxID))
	month, monthErr := time.ParseInLocation("2006-01", input.BillingMonth, domesticUsageBeijing)
	now := time.Now().In(domesticUsageBeijing)
	address, mailErr := mail.ParseAddress(input.Email)
	if actorID <= 0 || accountID <= 0 || monthErr != nil || month.Year() < 1 || month.Format("2006-01") != input.BillingMonth || month.AddDate(0, 1, 0).After(now) ||
		!validInvoiceText(input.Title, 128) || !domesticInvoiceTaxID.MatchString(input.TaxID) ||
		!validInvoiceText(input.Email, 254) || mailErr != nil || address.Address != input.Email {
		return DomesticInvoice{}, ErrDomesticInvoiceInput
	}
	var invoice DomesticInvoice
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" {
			return ErrEnterprisePermission
		}
		err = tx.Where("account_id = ? AND active_month = ?", account.ID, input.BillingMonth).Take(&invoice).Error
		if err == nil {
			if invoice.DomesticInvoiceInput == input {
				return nil
			}
			return ErrDomesticInvoiceConflict
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		invoice = DomesticInvoice{
			AccountID: account.ID, ActiveMonth: &input.BillingMonth, DomesticInvoiceInput: input, Status: "pending",
		}
		return tx.Create(&invoice).Error
	})
	return invoice, err
}

func ListDomesticInvoices(db *gorm.DB, actorID, accountID, offset, limit int) ([]DomesticInvoice, int64, error) {
	if offset < 0 || limit < 1 || limit > 100 {
		return nil, 0, ErrDomesticInvoiceInput
	}
	query := db.Model(&DomesticInvoice{})
	if accountID != 0 {
		account, _, err := readDomesticTeamManager(db, actorID, accountID)
		if err != nil {
			return nil, 0, err
		}
		if account.Kind != "enterprise" {
			return nil, 0, ErrEnterprisePermission
		}
		query = query.Where("account_id = ?", account.ID)
	} else {
		admin := db.Model(&User{}).Select("id").Where("id = ? AND role = ? AND status = ?", actorID, common.RoleRootUser, common.UserStatusEnabled)
		var count int64
		if err := admin.Count(&count).Error; err != nil {
			return nil, 0, err
		}
		if count == 0 {
			return nil, 0, ErrEnterprisePermission
		}
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticInvoice{}
	err := query.Order("id DESC").Offset(offset).Limit(limit).Find(&items).Error
	return items, count, err
}

func ReviewDomesticInvoice(db *gorm.DB, reviewerID, invoiceID int, input DomesticInvoiceReview) (DomesticInvoice, error) {
	input.InvoiceNumber = strings.TrimSpace(input.InvoiceNumber)
	input.Reason = strings.TrimSpace(input.Reason)
	fields := map[string]any{
		"status": input.Status, "reviewed_at": common.GetTimestamp(), "reviewed_by": reviewerID,
	}
	switch input.Status {
	case "issued":
		if input.AmountFen <= 0 || input.AmountFen > common.MaxWalletQuota || !validInvoiceText(input.InvoiceNumber, 64) || input.Reason != "" {
			return DomesticInvoice{}, ErrDomesticInvoiceInput
		}
		fields["amount_fen"], fields["invoice_number"] = input.AmountFen, input.InvoiceNumber
	case "rejected":
		if input.AmountFen != 0 || input.InvoiceNumber != "" || !validInvoiceText(input.Reason, 240) {
			return DomesticInvoice{}, ErrDomesticInvoiceInput
		}
		fields["reason"], fields["active_month"] = input.Reason, nil
	default:
		return DomesticInvoice{}, ErrDomesticInvoiceInput
	}
	var reviewer User
	if err := db.Select("id").Where("id = ? AND role = ? AND status = ?", reviewerID, common.RoleRootUser, common.UserStatusEnabled).Take(&reviewer).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return DomesticInvoice{}, ErrEnterprisePermission
		}
		return DomesticInvoice{}, err
	}
	updated := db.Model(&DomesticInvoice{}).Where("id = ? AND status = ?", invoiceID, "pending").Updates(fields)
	if updated.Error != nil {
		return DomesticInvoice{}, updated.Error
	}
	var invoice DomesticInvoice
	if err := db.First(&invoice, invoiceID).Error; err != nil {
		return DomesticInvoice{}, err
	}
	if updated.RowsAffected == 0 && (invoice.Status != input.Status || invoice.AmountFen != input.AmountFen ||
		invoice.InvoiceNumber != input.InvoiceNumber || invoice.Reason != input.Reason) {
		return DomesticInvoice{}, ErrDomesticInvoiceConflict
	}
	return invoice, nil
}
