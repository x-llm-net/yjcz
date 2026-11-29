package model

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticDiscountAccountModelLifecycle(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	ws, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	other, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, MigrateDomesticDiscounts(db))
	const name = "Qwen/Qwen3-Max"
	const variant = "qwen/qwen3-max"
	require.NoError(t, SetDomesticModelDiscount(db, ws.Account.ID, name, 8000))
	require.NoError(t, SetDomesticModelDiscount(db, ws.Account.ID, variant, 9100))
	require.NoError(t, MigrateDomesticDiscounts(db))
	for _, tc := range []struct {
		payer int
		name  string
		want  int
	}{{1, name, 8000}, {1, variant, 9100}, {1, "Qwen/QWEN3-Max", 10000}, {2, name, 10000}, {1, "Qwen/Qwen3-Max:reasoning", 10000}} {
		got, err := LookupDomesticModelDiscount(db, tc.payer, tc.name)
		require.NoError(t, err)
		assert.Equal(t, tc.want, got)
	}
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, bps := range []int{7000, 7500} {
		go func() { <-start; results <- SetDomesticModelDiscount(db, ws.Account.ID, name, bps) }()
	}
	close(start)
	for range 2 {
		require.NoError(t, <-results)
	}
	rules, total, err := ListDomesticDiscountRules(db, ws.Account.ID, 0, 1)
	require.NoError(t, err)
	require.Len(t, rules, 1)
	assert.EqualValues(t, 2, total)
	got, err := LookupDomesticModelDiscount(db, 1, name)
	require.NoError(t, err)
	assert.Contains(t, []int{7000, 7500}, got)
	require.NoError(t, SetDomesticModelDiscount(db, other.Account.ID, name, 1))
	require.NoError(t, SetDomesticModelDiscount(db, ws.Account.ID, name, 10000))
	require.NoError(t, SetDomesticModelDiscount(db, ws.Account.ID, name, 10000))
	got, err = LookupDomesticModelDiscount(db, 1, name)
	require.NoError(t, err)
	assert.Equal(t, 10000, got)
	got, err = LookupDomesticModelDiscount(db, 2, name)
	require.NoError(t, err)
	assert.Equal(t, 1, got)
	rules, total, err = ListDomesticDiscountRules(db, ws.Account.ID, 0, 10)
	require.NoError(t, err)
	require.Len(t, rules, 1)
	assert.EqualValues(t, 1, total)
	assert.Equal(t, variant, rules[0].ModelName)
	assert.Equal(t, 9100, rules[0].BasisPoints)
	assert.Equal(t, ws.Account.ID, rules[0].AccountID)
	assert.Equal(t, "workspace-one", rules[0].Username)
	for _, bps := range []int{-1, 0, 10001} {
		require.ErrorIs(t, SetDomesticModelDiscount(db, ws.Account.ID, name, bps), ErrDomesticDiscountInput)
	}
	require.ErrorIs(t, SetDomesticModelDiscount(db, 999999, name, 5000), gorm.ErrRecordNotFound)
	require.ErrorIs(t, SetDomesticModelDiscount(db, ws.Account.ID, " "+name, 5000), ErrDomesticDiscountInput)
	// A DB read error must fail pricing instead of silently charging the public rate.
	require.NoError(t, db.Migrator().DropTable(&DomesticModelDiscount{}))
	_, err = LookupDomesticModelDiscount(db, 2, name)
	assert.Error(t, err)
}

func TestDomesticDiscountAccountSearch(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	ws, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	_, err = GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, db.Create(&DomesticEnterpriseApplication{AccountID: ws.Account.ID, CompanyName: "测试_%企业", Status: "approved", ApplicantUserID: 1, CreditCode: "SECRET"}).Error)
	require.NoError(t, db.Create(&DomesticEnterpriseApplication{AccountID: ws.Account.ID, CompanyName: "未公开申请", Status: "rejected", ApplicantUserID: 1, CreditCode: "HIDDEN"}).Error)
	for _, key := range []string{"SPACE-ONE", "_%", strconv.Itoa(ws.Account.ID)} {
		items, total, err := ListDomesticDiscountAccounts(db, key, 0, 10)
		require.NoError(t, err)
		require.Len(t, items, 1)
		assert.EqualValues(t, 1, total)
		assert.Equal(t, ws.Account.ID, items[0].AccountID)
		assert.Equal(t, "测试_%企业", items[0].CompanyName)
	}
	items, total, err := ListDomesticDiscountAccounts(db, "未公开", 0, 10)
	require.NoError(t, err)
	assert.Empty(t, items)
	assert.Zero(t, total)
}
