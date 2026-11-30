package model

import (
	"errors"
	"math"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticCampaignLifecycle(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticCampaign(db))
	now := common.GetTimestamp()
	input := DomesticCampaignInput{Title: "  首发  ", Code: "a9Z0", AmountFen: 1234, StartsAt: now - 100, EndsAt: now + 1000}
	campaign, err := CreateDomesticCampaign(db, input)
	require.NoError(t, err)
	assert.Equal(t, "A9Z0", campaign.Code)
	assert.Equal(t, "首发", campaign.Title)
	preview, err := PreviewDomesticCampaign(db, "A9z0")
	require.NoError(t, err)
	assert.Equal(t, campaign, preview)
	assert.ErrorIs(t, campaign.activeAt(input.StartsAt-1), ErrDomesticCampaignNotStarted)
	assert.NoError(t, campaign.activeAt(input.StartsAt))
	assert.ErrorIs(t, campaign.activeAt(input.EndsAt), ErrDomesticCampaignExpired)
	input.Code = "A9Z0"
	_, err = CreateDomesticCampaign(db, input)
	assert.ErrorIs(t, err, ErrDomesticCampaignDuplicate)
	for _, code := range []string{"", "ABCDE", "abc", "K001", "ab c", "A@A1", "  A1"} {
		_, err := PreviewDomesticCampaign(db, code)
		assert.ErrorIs(t, err, ErrDomesticCampaignCode, code)
	}
	_, err = PreviewDomesticCampaign(db, "MISS")
	assert.ErrorIs(t, err, ErrDomesticCampaignUnknown)
	require.NoError(t, SetDomesticCampaignEnabled(db, campaign.ID, false))
	require.NoError(t, SetDomesticCampaignEnabled(db, campaign.ID, false))
	_, err = PreviewDomesticCampaign(db, input.Code)
	assert.ErrorIs(t, err, ErrDomesticCampaignPaused)
	require.NoError(t, db.Model(&campaign).Update("ends_at", now).Error)
	_, err = PreviewDomesticCampaign(db, input.Code)
	assert.ErrorIs(t, err, ErrDomesticCampaignExpired)
	require.NoError(t, db.Model(&campaign).Update("ends_at", input.EndsAt).Error)
	var userID int
	err = db.Transaction(func(tx *gorm.DB) error {
		user := User{Username: "cancel-signup", AffCode: "canc", Password: "unused"}
		if err := tx.Create(&user).Error; err != nil {
			return err
		}
		userID = user.Id
		_, err := ClaimDomesticSignupCampaign(tx, userID, input.Code)
		return err
	})
	require.ErrorIs(t, err, ErrDomesticCampaignPaused)
	var count int64
	require.NoError(t, db.Unscoped().Model(&User{}).Where("id = ?", userID).Count(&count).Error)
	assert.Zero(t, count)
	require.NoError(t, db.Model(&DomesticAccount{}).Count(&count).Error)
	assert.Zero(t, count)
	require.NoError(t, SetDomesticCampaignEnabled(db, campaign.ID, true))
	_, err = PreviewDomesticCampaign(db, input.Code)
	assert.NoError(t, err)
	input.Code = "NEXT"
	input.AmountFen = -1
	_, err = CreateDomesticCampaign(db, input)
	assert.ErrorIs(t, err, ErrDomesticCampaignAmount)
	input.AmountFen = 1
	input.EndsAt = input.StartsAt
	_, err = CreateDomesticCampaign(db, input)
	assert.ErrorIs(t, err, ErrDomesticCampaignInput)
	input.EndsAt = now
	_, err = CreateDomesticCampaign(db, input)
	assert.ErrorIs(t, err, ErrDomesticCampaignInput)
	input.StartsAt = now + 100
	input.EndsAt = now + 200
	_, err = CreateDomesticCampaign(db, input)
	require.NoError(t, err)
	_, err = PreviewDomesticCampaign(db, input.Code)
	assert.ErrorIs(t, err, ErrDomesticCampaignNotStarted)
}

func TestDomesticCampaignSignupWalletAndLedger(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticCampaign(db))
	unit, rate := common.QuotaPerUnit, operation_setting.USDExchangeRate
	t.Cleanup(func() { common.QuotaPerUnit, operation_setting.USDExchangeRate = unit, rate })
	common.QuotaPerUnit, operation_setting.USDExchangeRate = 500000, 10
	now := common.GetTimestamp()
	input := DomesticCampaignInput{Title: "Registration", Code: "SALE", AmountFen: 1234, StartsAt: now - 100, EndsAt: now + 1000}
	campaign, err := CreateDomesticCampaign(db, input)
	require.NoError(t, err)
	input.Code = "FREE"
	other, err := CreateDomesticCampaign(db, input)
	require.NoError(t, err)
	noCode, err := ClaimDomesticSignupCampaign(db, 1, "")
	require.NoError(t, err)
	assert.Nil(t, noCode)
	_, err = ClaimDomesticSignupCampaign(db, 1, campaign.Code)
	require.ErrorIs(t, err, gorm.ErrInvalidTransaction)
	for _, quotaTest := range []struct{ userID, initial int }{{1, 750}, {2, 1000}} {
		require.NoError(t, db.Model(&User{}).Where("id = ?", quotaTest.userID).Update("quota", quotaTest.initial).Error)
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		_, err := ClaimDomesticSignupCampaign(tx, 1, "sale")
		if err != nil {
			return err
		}
		return errors.New("signup later rolled back")
	})
	require.EqualError(t, err, "signup later rolled back")
	var first User
	require.NoError(t, db.First(&first, 1).Error)
	assert.Equal(t, 750, first.Quota)
	// The same identity cannot obtain two grants even with different valid codes.
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, code := range []string{"sale", "SALE"} {
		go func() {
			<-start
			results <- db.Transaction(func(tx *gorm.DB) error {
				_, err := ClaimDomesticSignupCampaign(tx, 1, code)
				return err
			})
		}()
	}
	close(start)
	var successes, duplicates int
	for range 2 {
		err := <-results
		switch {
		case err == nil:
			successes++
		case errors.Is(err, ErrDomesticCampaignClaimed):
			duplicates++
		default:
			require.NoError(t, err)
		}
	}
	require.Equal(t, 1, successes)
	require.Equal(t, 1, duplicates)
	err = db.Transaction(func(tx *gorm.DB) error {
		_, err := ClaimDomesticSignupCampaign(tx, 1, other.Code)
		return err
	})
	require.ErrorIs(t, err, ErrDomesticCampaignClaimed)
	var secondGrant *DomesticCampaignGrant
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		var err error
		secondGrant, err = ClaimDomesticSignupCampaign(tx, 2, "Sale")
		return err
	}))
	require.NoError(t, db.First(&first, 1).Error)
	assert.Equal(t, 617750, first.Quota)
	var second User
	require.NoError(t, db.First(&second, 2).Error)
	assert.Equal(t, 618000, second.Quota)
	assert.Equal(t, 617000, secondGrant.Quota)
	assert.Equal(t, campaign.ID, secondGrant.CampaignID)
	workspace, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	assert.Equal(t, workspace.Account.ID, secondGrant.AccountID)
	require.NoError(t, MigrateDomesticCampaign(db))
	items, total, err := ListDomesticCampaigns(db, 0, 1)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.EqualValues(t, 2, total)
	assert.Equal(t, other.ID, items[0].ID)
	assert.Zero(t, items[0].IssuedCount)
	items, _, err = ListDomesticCampaigns(db, 1, 1)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.EqualValues(t, 2, items[0].IssuedCount)
	assert.EqualValues(t, 2468, items[0].IssuedAmountFen)
	grants, total, err := ListDomesticCampaignGrants(db, campaign.ID, 0, 1)
	require.NoError(t, err)
	assert.EqualValues(t, 2, total)
	require.Equal(t, []DomesticCampaignGrant{*secondGrant}, grants)
}

func TestDomesticAccountCampaignGrantTracksOwner(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticCampaign(db))
	require.NoError(t, MigrateDomesticEnterprise(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	accountID := workspace.Account.ID
	before, err := GetDomesticAccountCampaignGrant(db, 1, accountID)
	require.NoError(t, err)
	assert.Nil(t, before)

	campaign := DomesticCampaign{Title: "首发活动", Code: "GIFT", AmountFen: 200, StartsAt: 1, EndsAt: 2}
	require.NoError(t, db.Create(&campaign).Error)
	ledger := DomesticCampaignGrant{CampaignID: campaign.ID, AccountID: accountID, UserID: 1, Code: campaign.Code, AmountFen: 123, Quota: 500, CreatedAt: 1760000000}
	require.NoError(t, db.Create(&ledger).Error)
	want := &DomesticAccountCampaignGrant{Title: campaign.Title, AmountFen: ledger.AmountFen, CreatedAt: ledger.CreatedAt}
	personal, err := GetDomesticAccountCampaignGrant(db, 1, accountID)
	require.NoError(t, err)
	assert.Equal(t, want, personal)
	other, err := GetDomesticAccountCampaignGrant(db, 2, accountID)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	assert.Nil(t, other)

	reviewer := User{Username: "grant-reviewer", AffCode: "grant1", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	application, err := ApplyDomesticEnterprise(db, 1, "示例公司", "91310000MA1G12345X")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, application.ID, "approve", "")
	require.NoError(t, err)
	enterprise, err := GetDomesticAccountCampaignGrant(db, 1, accountID)
	require.NoError(t, err)
	assert.Equal(t, want, enterprise)

	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: accountID, UserID: 2, Role: "admin"}).Error)
	other, err = GetDomesticAccountCampaignGrant(db, 2, accountID)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	assert.Nil(t, other)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("status", common.UserStatusDisabled).Error)
	disabled, err := GetDomesticAccountCampaignGrant(db, 1, accountID)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	assert.Nil(t, disabled)
}

func TestDomesticCampaignRejectsUnrepresentableWalletAmount(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticCampaign(db))
	unit, rate := common.QuotaPerUnit, operation_setting.USDExchangeRate
	t.Cleanup(func() { common.QuotaPerUnit, operation_setting.USDExchangeRate = unit, rate })
	common.QuotaPerUnit, operation_setting.USDExchangeRate = 500000, 10
	now := common.GetTimestamp()
	input := DomesticCampaignInput{Title: "credit", Code: "0000", AmountFen: math.MaxInt64, StartsAt: now - 10, EndsAt: now + 3600}
	_, err := CreateDomesticCampaign(db, input)
	require.ErrorIs(t, err, ErrDomesticCampaignAmount)
	input.AmountFen = 100
	campaign, err := CreateDomesticCampaign(db, input)
	require.NoError(t, err)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("quota", common.MaxWalletQuota).Error)
	err = db.Transaction(func(tx *gorm.DB) error {
		_, err := ClaimDomesticSignupCampaign(tx, 1, campaign.Code)
		return err
	})
	require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
	grants, count, err := ListDomesticCampaignGrants(db, 0, 0, 10)
	require.NoError(t, err)
	assert.Empty(t, grants)
	assert.Zero(t, count)
	for _, badRate := range []float64{0, math.Inf(1), math.NaN()} {
		operation_setting.USDExchangeRate = badRate
		_, err := domesticCampaignQuota(input.AmountFen)
		assert.ErrorIs(t, err, ErrDomesticCampaignAmount)
	}
}
