package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrDomesticMemberQuota = errors.New("domestic member monthly quota exhausted")

var domesticBillingTimezone = time.FixedZone("UTC+08:00", 8*60*60)

// DomesticMemberMonth is both the monthly counter and the scope retained by
// in-flight tasks so their final charge or refund stays in the original month.
type DomesticMemberMonth struct {
	AccountID int `json:"account_id" gorm:"primaryKey;autoIncrement:false"`
	UserID    int `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	Month     int `json:"month" gorm:"primaryKey;autoIncrement:false"`
	UsedQuota int `json:"-" gorm:"not null"`
}

func domesticMonth(at time.Time) int {
	year, month, _ := at.In(domesticBillingTimezone).Date()
	return year*100 + int(month)
}

// DomesticMemberMonthForKey resolves the spend subject from the authenticated
// credential. Shared and personal-workspace keys spend only from the wallet.
func DomesticMemberMonthForKey(db *gorm.DB, tokenID int, at time.Time) (*DomesticMemberMonth, error) {
	var month DomesticMemberMonth
	err := db.Table("domestic_project_keys AS k").
		Joins("JOIN domestic_projects AS p ON p.id = k.project_id").
		Joins("JOIN domestic_accounts AS a ON a.id = p.account_id AND a.kind = ? AND a.owner_user_id <> k.creator_user_id", "enterprise").
		Where("k.token_id = ? AND k.kind = ?", tokenID, "personal").
		Select("a.id AS account_id, k.creator_user_id AS user_id").Take(&month).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	month.Month = domesticMonth(at)
	return &month, nil
}

// Adjust reserves estimated spend before submitting, or applies the signed
// difference after work has been accepted. Actual overages are still billable.
func (m DomesticMemberMonth) Adjust(db *gorm.DB, delta int, reserve bool) error {
	if delta < -common.MaxWalletQuota || delta > common.MaxWalletQuota || (reserve && delta < 0) {
		return ErrWalletQuotaLimitExceeded
	}
	if delta == 0 && !reserve {
		return nil
	}
	return db.Transaction(func(tx *gorm.DB) error {
		member := tx.Model(&DomesticAccountMember{}).Where("account_id = ? AND user_id = ?", m.AccountID, m.UserID).Session(&gorm.Session{})
		var limit *int
		if reserve {
			// A write first also acquires SQLite's writer lock before any reads.
			if err := member.UpdateColumn("monthly_quota", gorm.Expr("monthly_quota")).Error; err != nil {
				return err
			}
			var row DomesticAccountMember
			if err := member.Select("monthly_quota").Take(&row).Error; err != nil {
				return err
			}
			limit = row.MonthlyQuota
		}
		counter := DomesticMemberMonth{AccountID: m.AccountID, UserID: m.UserID, Month: m.Month}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&counter).Error; err != nil {
			return err
		}
		query := tx.Model(&DomesticMemberMonth{}).
			Where(&DomesticMemberMonth{AccountID: m.AccountID, UserID: m.UserID, Month: m.Month})
		if limit != nil {
			query = query.Where("used_quota < ? AND used_quota <= ?", *limit, *limit-delta)
		}
		if delta == 0 {
			var count int64
			if err := query.Count(&count).Error; err != nil {
				return err
			}
			if count == 0 {
				return ErrDomesticMemberQuota
			}
			return nil
		}
		query = query.Where("used_quota >= ? AND used_quota <= ?", max(0, -delta), common.MaxWalletQuota-max(0, delta))
		update := query.UpdateColumn("used_quota", gorm.Expr("used_quota + ?", delta))
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			if limit != nil {
				return ErrDomesticMemberQuota
			}
			return ErrWalletQuotaLimitExceeded
		}
		return nil
	})
}

func SetDomesticMemberMonthlyQuota(db *gorm.DB, actorID, accountID, targetID int, quota *int) error {
	if quota != nil && (*quota < 0 || *quota > common.MaxWalletQuota) {
		return ErrEnterpriseInput
	}
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" || targetID == actorID || targetID == account.OwnerUserID {
			return ErrEnterprisePermission
		}
		query := tx.Model(&DomesticAccountMember{}).Where("account_id = ? AND user_id = ?", account.ID, targetID).Session(&gorm.Session{})
		var target DomesticAccountMember
		if err := query.Take(&target).Error; err != nil {
			return err
		}
		if target.Role != "member" && (target.Role != "admin" || actorID != account.OwnerUserID) {
			return ErrEnterprisePermission
		}
		return query.UpdateColumn("monthly_quota", quota).Error
	})
}
