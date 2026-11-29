package model

import (
	"errors"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticBankTopupReconciliation(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, MigrateDomesticBankTopups(db))
	rate, unit := operation_setting.USDExchangeRate, common.QuotaPerUnit
	settings := operation_setting.GetPaymentSetting()
	oldSettings := *settings
	t.Cleanup(func() { operation_setting.USDExchangeRate, common.QuotaPerUnit = rate, unit; *settings = oldSettings })
	operation_setting.USDExchangeRate, common.QuotaPerUnit = 10, 500000
	settings.ComplianceConfirmed = true
	settings.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
	t.Setenv("DOMESTIC_BANK_ACCOUNT_NAME", "Fixture recipient")
	t.Setenv("DOMESTIC_BANK_NAME", "Fixture bank")
	t.Setenv("DOMESTIC_BANK_ACCOUNT_NUMBER", "DEMO-NONPAYABLE")
	ws, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	_, err = CreateDomesticBankTopup(db, 1, ws.Account.ID, 100)
	require.ErrorIs(t, err, ErrDomesticBankPermission)
	require.NoError(t, db.Model(&DomesticAccount{}).Where("id = ?", ws.Account.ID).Update("kind", "enterprise").Error)
	require.NoError(t, db.Create(&DomesticEnterpriseApplication{AccountID: ws.Account.ID, ApplicantUserID: 1, CompanyName: "Fixture business", Status: "approved", CreditCode: "FIXTURE"}).Error)
	_, err = GetDomesticBankRecipient(db, 2, ws.Account.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: ws.Account.ID, UserID: 2, Role: "member"}).Error)
	_, err = CreateDomesticBankTopup(db, 2, ws.Account.ID, 100)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	info, err := GetDomesticBankRecipient(db, 1, ws.Account.ID)
	require.NoError(t, err)
	assert.True(t, info.Enabled)
	settings.ComplianceConfirmed = false
	info, err = GetDomesticBankRecipient(db, 1, ws.Account.ID)
	require.NoError(t, err)
	assert.False(t, info.Enabled)
	assert.Empty(t, info.AccountNumber)
	_, err = CreateDomesticBankTopup(db, 1, ws.Account.ID, 100)
	assert.ErrorIs(t, err, ErrDomesticBankUnavailable)
	settings.ComplianceConfirmed = true
	admin := User{Username: "bank-root", AffCode: "bankroot", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&admin).Error)
	for _, amount := range []int64{-1, 0, int64(common.MaxWalletQuota) + 1} {
		_, err := CreateDomesticBankTopup(db, 1, ws.Account.ID, amount)
		assert.ErrorIs(t, err, ErrDomesticBankInput)
	}
	orderA, err := CreateDomesticBankTopup(db, 1, ws.Account.ID, 200)
	require.NoError(t, err)
	orderB, err := CreateDomesticBankTopup(db, 1, ws.Account.ID, 200)
	require.NoError(t, err)
	assert.NotEqual(t, orderA.OrderNo, orderB.OrderNo)
	assert.Equal(t, 100000, orderA.Quota)
	assert.Equal(t, "Fixture business", orderA.CompanyName)
	require.NoError(t, MigrateDomesticBankTopups(db))
	// An already-instructed order keeps its historical recipient and quota.
	t.Setenv("DOMESTIC_BANK_ACCOUNT_NUMBER", "")
	operation_setting.USDExchangeRate = 5
	_, err = ConfirmDomesticBankTopup(db, admin.Id, orderA.ID, 199, "ref-A")
	assert.ErrorIs(t, err, ErrDomesticBankConflict)
	_, err = ConfirmDomesticBankTopup(db, 2, orderA.ID, 200, "ref-A")
	assert.ErrorIs(t, err, ErrDomesticBankPermission)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("role", common.RoleRootUser).Error)
	_, err = ConfirmDomesticBankTopup(db, 1, orderA.ID, 200, "ref-A")
	assert.ErrorIs(t, err, ErrDomesticBankPermission)
	start := make(chan struct{})
	results := make(chan error, 2)
	for range 2 {
		go func() {
			<-start
			_, err := ConfirmDomesticBankTopup(db, admin.Id, orderA.ID, 200, "Case-sensitive-1")
			results <- err
		}()
	}
	close(start)
	for range 2 {
		require.NoError(t, <-results)
	}
	var owner User
	require.NoError(t, db.First(&owner, 1).Error)
	assert.Equal(t, 100000, owner.Quota)
	_, err = ConfirmDomesticBankTopup(db, admin.Id, orderA.ID, 200, "other")
	assert.ErrorIs(t, err, ErrDomesticBankConflict)
	_, err = ConfirmDomesticBankTopup(db, admin.Id, orderB.ID, 200, "Case-sensitive-1")
	assert.ErrorIs(t, err, ErrDomesticBankConflict)
	pending, total, err := ListDomesticBankTopupsForReview(db, "pending", 0, 10)
	require.NoError(t, err)
	require.Len(t, pending, 1)
	assert.EqualValues(t, 1, total)
	assert.Equal(t, orderB.ID, pending[0].ID)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("quota", common.MaxWalletQuota).Error)
	_, err = ConfirmDomesticBankTopup(db, admin.Id, orderB.ID, 200, "case-sensitive-1")
	assert.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("quota", 100000).Error)
	completed, err := ConfirmDomesticBankTopup(db, admin.Id, orderB.ID, 200, "case-sensitive-1")
	require.NoError(t, err)
	assert.Equal(t, "DEMO-NONPAYABLE", completed.Recipient.AccountNumber)
	assert.Equal(t, admin.Id, completed.ReviewedBy)
	require.NoError(t, db.First(&owner, 1).Error)
	assert.Equal(t, 200000, owner.Quota)
	orders, total, err := ListDomesticBankTopups(db, 1, ws.Account.ID, 0, 1)
	require.NoError(t, err)
	assert.EqualValues(t, 2, total)
	require.Len(t, orders, 1)
	assert.Equal(t, orderB.ID, orders[0].ID)
	t.Setenv("DOMESTIC_BANK_ACCOUNT_NUMBER", "TEST-ONLY")
	orderC, err := CreateDomesticBankTopup(db, 1, ws.Account.ID, 20)
	require.NoError(t, err)
	orderD, err := CreateDomesticBankTopup(db, 1, ws.Account.ID, 20)
	require.NoError(t, err)
	start = make(chan struct{})
	for _, order := range []DomesticBankTopup{orderC, orderD} {
		go func() {
			<-start
			_, err := ConfirmDomesticBankTopup(db, admin.Id, order.ID, 20, "shared-statement")
			results <- err
		}()
	}
	close(start)
	success, conflict := 0, 0
	for range 2 {
		err := <-results
		switch {
		case err == nil:
			success++
		case errors.Is(err, ErrDomesticBankConflict):
			conflict++
		default:
			require.NoError(t, err)
		}
	}
	assert.Equal(t, 1, success)
	assert.Equal(t, 1, conflict)
	require.NoError(t, db.First(&owner, 1).Error)
	assert.Equal(t, 220000, owner.Quota)
}
