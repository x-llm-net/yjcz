package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type DomesticBankRecipient struct {
	AccountName   string `json:"account_name,omitempty" gorm:"size:128"`
	BankName      string `json:"bank_name,omitempty" gorm:"size:128"`
	AccountNumber string `json:"account_number,omitempty" gorm:"size:64"`
}

type DomesticBankRecipientState struct {
	Enabled bool `json:"enabled"`
	DomesticBankRecipient
}

type DomesticBankTopup struct {
	ID                 int                   `json:"id" gorm:"primaryKey"`
	AccountID          int                   `json:"account_id" gorm:"not null;index"`
	PayerUserID        int                   `json:"-" gorm:"not null"`
	CompanyName        string                `json:"company_name" gorm:"size:128;not null"`
	OrderNo            string                `json:"order_no" gorm:"size:40;uniqueIndex;not null"`
	AmountFen          int64                 `json:"amount_fen" gorm:"not null"`
	Quota              int                   `json:"quota" gorm:"type:bigint;not null"`
	Recipient          DomesticBankRecipient `json:"recipient" gorm:"embedded;embeddedPrefix:recipient_"`
	Status             string                `json:"status" gorm:"size:12;not null;index"`
	CreatedAt          int64                 `json:"created_at" gorm:"autoCreateTime"`
	CompletedAt        int64                 `json:"completed_at"`
	ReviewedBy         int                   `json:"reviewed_by,omitempty"`
	StatementReference string                `json:"statement_reference,omitempty" gorm:"size:128"`
	// Pending orders use SQL NULL. A hex digest gives exact bytewise uniqueness
	// on all three databases, independently of the SQL text collation.
	StatementDigest *string `json:"-" gorm:"size:64;uniqueIndex"`
}

var (
	ErrDomesticBankInput       = errors.New("Invalid bank transfer details")
	ErrDomesticBankPermission  = errors.New("Bank transfer is restricted to an authorized enterprise owner or reviewer")
	ErrDomesticBankUnavailable = errors.New("Bank transfer is unavailable")
	ErrDomesticBankConflict    = errors.New("Bank statement reference or amount does not match the order")
)

func MigrateDomesticBankTopups(db *gorm.DB) error { return db.AutoMigrate(&DomesticBankTopup{}) }

func currentDomesticBankRecipient() DomesticBankRecipientState {
	r := DomesticBankRecipient{AccountName: strings.TrimSpace(os.Getenv("DOMESTIC_BANK_ACCOUNT_NAME")), BankName: strings.TrimSpace(os.Getenv("DOMESTIC_BANK_NAME")), AccountNumber: strings.TrimSpace(os.Getenv("DOMESTIC_BANK_ACCOUNT_NUMBER"))}
	if !operation_setting.IsPaymentComplianceConfirmed() || r.AccountName == "" || r.BankName == "" || r.AccountNumber == "" || utf8.RuneCountInString(r.AccountName) > 128 || utf8.RuneCountInString(r.BankName) > 128 || utf8.RuneCountInString(r.AccountNumber) > 64 || strings.IndexFunc(r.AccountName+r.BankName+r.AccountNumber, unicode.IsControl) >= 0 {
		return DomesticBankRecipientState{}
	}
	return DomesticBankRecipientState{Enabled: true, DomesticBankRecipient: r}
}

func domesticBankCompany(db *gorm.DB, actorID, accountID int) (string, error) {
	var account struct{ Kind, CompanyName string }
	row := db.Table("domestic_accounts AS a").Joins("JOIN users AS u ON u.id = a.owner_user_id AND u.deleted_at IS NULL AND u.status = ?", common.UserStatusEnabled).
		Joins("LEFT JOIN domestic_enterprise_applications AS e ON e.account_id = a.id AND e.status = ?", "approved").
		Where("a.id = ? AND a.owner_user_id = ?", accountID, actorID).Select("a.kind, COALESCE(e.company_name, '') AS company_name").Take(&account)
	if row.Error != nil {
		return "", row.Error
	}
	if account.Kind != "enterprise" || account.CompanyName == "" {
		return "", ErrDomesticBankPermission
	}
	return account.CompanyName, nil
}

func GetDomesticBankRecipient(db *gorm.DB, actorID, accountID int) (DomesticBankRecipientState, error) {
	if _, err := domesticBankCompany(db, actorID, accountID); err != nil {
		return DomesticBankRecipientState{}, err
	}
	return currentDomesticBankRecipient(), nil
}

func CreateDomesticBankTopup(db *gorm.DB, actorID, accountID int, amountFen int64) (DomesticBankTopup, error) {
	company, err := domesticBankCompany(db, actorID, accountID)
	if err != nil {
		return DomesticBankTopup{}, err
	}
	recipient := currentDomesticBankRecipient()
	if !recipient.Enabled {
		return DomesticBankTopup{}, ErrDomesticBankUnavailable
	}
	// Persist the final conversion at order creation. Later exchange-rate
	// changes do not modify an order that already has remittance instructions.
	if amountFen > common.MaxWalletQuota {
		return DomesticBankTopup{}, ErrDomesticBankInput
	}
	quota, err := domesticCampaignQuota(amountFen)
	if err != nil {
		return DomesticBankTopup{}, ErrDomesticBankInput
	}
	var user User
	if err := db.Select("id", "quota").First(&user, actorID).Error; err != nil {
		return DomesticBankTopup{}, err
	}
	maxQuota, err := topUpQuotaMaxCurrent(quota)
	if err != nil || user.Quota > maxQuota {
		return DomesticBankTopup{}, ErrTopUpQuotaLimitExceeded
	}
	order := DomesticBankTopup{AccountID: accountID, PayerUserID: actorID, CompanyName: company, OrderNo: "BT" + strings.ToUpper(common.GetUUID()), AmountFen: amountFen, Quota: quota, Recipient: recipient.DomesticBankRecipient, Status: "pending"}
	if err := db.Create(&order).Error; err != nil {
		return DomesticBankTopup{}, err
	}
	return order, nil
}

func listDomesticBankTopups(query *gorm.DB, offset, limit int) ([]DomesticBankTopup, int64, error) {
	if offset < 0 || limit < 1 || limit > 100 {
		return nil, 0, ErrDomesticBankInput
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticBankTopup{}
	err := query.Order("id DESC").Offset(offset).Limit(limit).Find(&items).Error
	return items, count, err
}

func ListDomesticBankTopups(db *gorm.DB, actorID, accountID, offset, limit int) ([]DomesticBankTopup, int64, error) {
	if _, err := domesticBankCompany(db, actorID, accountID); err != nil {
		return nil, 0, err
	}
	return listDomesticBankTopups(db.Model(&DomesticBankTopup{}).Where("account_id = ?", accountID), offset, limit)
}

func ListDomesticBankTopupsForReview(db *gorm.DB, status string, offset, limit int) ([]DomesticBankTopup, int64, error) {
	if status != "pending" && status != "completed" {
		return nil, 0, ErrDomesticBankInput
	}
	return listDomesticBankTopups(db.Model(&DomesticBankTopup{}).Where("status = ?", status), offset, limit)
}

func ConfirmDomesticBankTopup(db *gorm.DB, reviewerID, orderID int, amountFen int64, reference string) (DomesticBankTopup, error) {
	if reviewerID <= 0 || orderID <= 0 || amountFen <= 0 || reference == "" || strings.TrimSpace(reference) != reference || !utf8.ValidString(reference) || utf8.RuneCountInString(reference) > 128 || strings.IndexFunc(reference, unicode.IsControl) >= 0 {
		return DomesticBankTopup{}, ErrDomesticBankInput
	}
	sum := sha256.Sum256([]byte(reference))
	digest := hex.EncodeToString(sum[:])
	var order DomesticBankTopup
	credited := false
	conflictCandidate := false
	err := db.Transaction(func(tx *gorm.DB) error {
		// Acquire the order write lock before any read snapshot on SQLite and InnoDB.
		if err := tx.Model(&DomesticBankTopup{}).Where("id = ?", orderID).UpdateColumn("status", gorm.Expr("status")).Error; err != nil {
			return err
		}
		if err := tx.First(&order, orderID).Error; err != nil {
			return err
		}
		var reviewer User
		if err := tx.Select("id", "role", "status").First(&reviewer, reviewerID).Error; err != nil {
			return err
		}
		if reviewer.Role != common.RoleRootUser || reviewer.Status != common.UserStatusEnabled || reviewerID == order.PayerUserID {
			return ErrDomesticBankPermission
		}
		if amountFen != order.AmountFen {
			return ErrDomesticBankConflict
		}
		if order.Status == "completed" && order.StatementDigest != nil && *order.StatementDigest == digest && order.StatementReference == reference {
			return nil
		}
		if order.Status != "pending" {
			return ErrDomesticBankConflict
		}
		if !operation_setting.IsPaymentComplianceConfirmed() {
			return ErrDomesticBankUnavailable
		}
		if _, err := domesticBankCompany(tx, order.PayerUserID, order.AccountID); err != nil {
			return err
		}
		order.Status = "completed"
		order.CompletedAt = common.GetTimestamp()
		order.ReviewedBy = reviewerID
		order.StatementReference = reference
		order.StatementDigest = &digest
		if err := tx.Model(&order).Select("status", "completed_at", "reviewed_by", "statement_reference", "statement_digest").Updates(&order).Error; err != nil {
			conflictCandidate = true
			return err
		}
		if err := creditTopUpQuota(tx, order.PayerUserID, order.Quota, nil); err != nil {
			return err
		}
		credited = true
		return nil
	})
	if err != nil {
		// PostgreSQL aborts the transaction on duplicate keys. Identify this
		// conflict after rollback without exposing driver messages or bank details.
		if conflictCandidate {
			var count int64
			if check := db.Model(&DomesticBankTopup{}).Where("statement_digest = ? AND id <> ?", digest, orderID).Count(&count); check.Error == nil && count > 0 {
				return DomesticBankTopup{}, ErrDomesticBankConflict
			}
		}
		return DomesticBankTopup{}, err
	}
	if credited {
		syncCreditUserQuotaCache(order.PayerUserID, order.Quota, "bank transfer")
	}
	return order, nil
}
