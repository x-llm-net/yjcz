package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticPromotionSearchMatchesEligibleAccountOwners(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	for _, id := range []int{1, 2} {
		_, err := GetDomesticWorkspace(db, id)
		require.NoError(t, err)
	}
	require.NoError(t, db.Model(&User{}).Where("id = ?", 2).
		Updates(map[string]any{"status": common.UserStatusDisabled, "username": "workspace_onhold"}).Error)
	require.NoError(t, db.Create(&User{
		Username: "workspace_no_account", AffCode: "ws0003", Password: "unused",
	}).Error)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).
		Update("username", "workspace_one").Error)

	for _, tc := range []struct {
		keyword string
		want    []string
	}{
		{" SPACE ", []string{"workspace_one"}},
		{"space_", []string{"workspace_one"}},
		{"space%", []string{}},
		{"onhold", []string{}},
		{"no_account", []string{}},
		{" ", []string{}},
	} {
		t.Run(tc.keyword, func(t *testing.T) {
			result, err := SearchDomesticPromotionPartners(db, tc.keyword)
			require.NoError(t, err)
			assert.Equal(t, tc.want, result)
		})
	}
}

func TestDomesticPromotionCashOrdersAndManualWithdrawal(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&TopUp{}))
	require.NoError(t, MigrateDomesticBankTopups(db))
	require.NoError(t, MigrateDomesticPromotions(db))
	partner, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	customer, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	link := DomesticPromotionLink{Code: " GEO01 ", Channel: "GEO", Enabled: true,
		Tiers: []DomesticCommissionTier{{ThroughMonth: 3, BasisPoints: 1000}, {ThroughMonth: 12, BasisPoints: 500}}}
	require.NoError(t, SaveDomesticPromotionLink(db, 0, link, "workspace-one"))
	require.ErrorIs(t, SaveDomesticPromotionLink(db, 0, link, "workspace-one"), ErrDomesticPromotionConflict)
	counted, err := VisitDomesticPromotionLink(db, "geo01")
	require.NoError(t, err)
	assert.True(t, counted)

	bound := time.Date(2026, time.January, 31, 0, 0, 0, 0, time.UTC).Unix()
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return BindDomesticPromotion(tx, customer.Account.ID, "geo01", bound)
	}))
	require.NoError(t, db.Model(&DomesticAccount{}).Where("id = ?", customer.Account.ID).Update("kind", "enterprise").Error)

	link.Tiers = []DomesticCommissionTier{{ThroughMonth: 1, BasisPoints: 100}}
	require.NoError(t, SaveDomesticPromotionLink(db, 1, link, "workspace-one"))
	endFirstTier := time.Date(2026, time.April, 30, 0, 0, 0, 0, time.UTC).Unix()
	cash := TopUp{TradeNo: "online-1", AccountID: customer.Account.ID, UserId: 2, AmountFen: 10000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess, CashConfirmedAt: endFirstTier - 1}
	require.NoError(t, db.Create(&cash).Error)
	require.NoError(t, db.Create(&TopUp{TradeNo: "manual-completion", AccountID: customer.Account.ID, UserId: 2, AmountFen: 10000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess, CompleteTime: bound}).Error)
	require.NoError(t, db.Create(&TopUp{TradeNo: "pending", AccountID: customer.Account.ID, UserId: 2, AmountFen: 10000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending, CompleteTime: bound}).Error)
	require.NoError(t, db.Create(&TopUp{TradeNo: "unscoped", UserId: 2, AmountFen: 10000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess, CompleteTime: bound}).Error)
	require.NoError(t, db.Create(&TopUp{TradeNo: "after-commission", AccountID: customer.Account.ID, UserId: 2, AmountFen: 10000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess, CashConfirmedAt: domesticPromotionTierEnd(bound, 12)}).Error)
	require.NoError(t, db.Create(&DomesticBankTopup{AccountID: customer.Account.ID, PayerUserID: 2, OrderNo: "bank-1", AmountFen: 10000, Status: "completed", CompletedAt: endFirstTier}).Error)

	report, err := GetDomesticPromotionReport(db, 1, false, "")
	require.NoError(t, err)
	require.Len(t, report.Links, 1)
	assert.Equal(t, int64(1), report.Links[0].Visits)
	assert.Equal(t, int64(1), report.Links[0].Signups)
	assert.Equal(t, 1, report.Links[0].Paying)
	assert.Equal(t, int64(30000), report.Links[0].NetCashFen)
	assert.Equal(t, int64(1500), report.AvailableFen)
	require.Len(t, report.Orders, 3)
	assert.Empty(t, report.Orders[0].Number)
	assert.Equal(t, int64(500), report.Orders[1].CommissionFen)
	assert.Equal(t, int64(1000), report.Orders[2].CommissionFen)
	filtered, err := GetDomesticPromotionReport(db, 3, true, "online-1")
	require.NoError(t, err)
	require.Len(t, filtered.Orders, 1)
	assert.Equal(t, "online-1", filtered.Orders[0].Number)
	assert.Equal(t, int64(1500), filtered.Links[0].CommissionFen)

	other, err := GetDomesticPromotionReport(db, 2, false, "")
	require.NoError(t, err)
	assert.Empty(t, other.Orders)
	assert.Empty(t, other.Links)

	require.NoError(t, RequestDomesticPromotionWithdrawal(db, 1, 1500))
	assert.ErrorIs(t, RequestDomesticPromotionWithdrawal(db, 1, 1), ErrDomesticPromotionConflict)
	assert.ErrorIs(t, ReviewDomesticPromotionWithdrawal(db, 1, 1, "processing", "payee checked"), ErrDomesticPromotionConflict)
	require.NoError(t, RecordDomesticPromotionRefund(db, "online", cash.Id, 3, 1000, "refund-1"))
	require.NoError(t, RecordDomesticPromotionRefund(db, "online", cash.Id, 3, 1000, "refund-1"))
	assert.ErrorIs(t, ReviewDomesticPromotionWithdrawal(db, 1, 3, "processing", "payee checked"), ErrDomesticPromotionConflict)
	require.NoError(t, ReviewDomesticPromotionWithdrawal(db, 1, 3, "rejected", "The order was partially refunded."))
	require.NoError(t, RequestDomesticPromotionWithdrawal(db, 1, 1400))
	require.NoError(t, ReviewDomesticPromotionWithdrawal(db, 2, 3, "processing", "payee checked"))
	assert.ErrorIs(t, ReviewDomesticPromotionWithdrawal(db, 2, 4, "processing", "payee checked"), ErrDomesticPromotionConflict)
	require.NoError(t, ReviewDomesticPromotionWithdrawal(db, 2, 3, "paid", "transfer-1"))
	require.NoError(t, RecordDomesticPromotionRefund(db, "online", cash.Id, 3, 2000, "refund-2"))

	report, err = GetDomesticPromotionReport(db, 1, false, "")
	require.NoError(t, err)
	assert.Zero(t, report.AvailableFen)
	assert.Equal(t, int64(1300), report.Links[0].CommissionFen)
	require.Len(t, report.Withdrawals, 2)
	assert.Equal(t, "paid", report.Withdrawals[0].Status)
	assert.Equal(t, partner.Account.ID, report.Withdrawals[0].PartnerAccountID)
	assert.ErrorIs(t, RequestDomesticPromotionWithdrawal(db, 1, 1), ErrDomesticPromotionConflict)
}

func TestDomesticPromotionTrackingOnlyAndDisabledCode(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticPromotions(db))
	link := DomesticPromotionLink{Code: "GEO2", Channel: "GEO", Enabled: false}
	require.NoError(t, SaveDomesticPromotionLink(db, 0, link, ""))
	ok, err := VisitDomesticPromotionLink(db, "GEO2")
	require.NoError(t, err)
	assert.False(t, ok)
	assert.ErrorIs(t, BindDomesticPromotion(db, 1, "GEO2", 1), ErrDomesticPromotionCode)
	link.Enabled = true
	require.NoError(t, SaveDomesticPromotionLink(db, 1, link, ""))
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return BindDomesticPromotion(tx, 1, "GEO2", 1)
	}))
	assert.Error(t, db.Transaction(func(tx *gorm.DB) error {
		return BindDomesticPromotion(tx, 1, "GEO2", 2)
	}))
}
