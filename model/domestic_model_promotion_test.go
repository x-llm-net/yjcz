package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticModelPromotionUsesBestRateForTheSelectedModelAndTime(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticDiscounts(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	require.NoError(t, SetDomesticModelDiscount(db, workspace.Account.ID, "deepseek-chat", 4000))

	input := DomesticModelPromotionInput{
		DomesticPublicModelPromotion: DomesticPublicModelPromotion{
			Title: "DeepSeek offer", Description: "Launch week", Audience: DomesticPromotionAllAccounts, BasisPoints: 5000, EndsAt: 300,
		},
		ModelNames: []string{"deepseek-chat", "deepseek-reasoner"}, StartsAt: 200,
	}
	require.NoError(t, SaveDomesticModelPromotion(db, 0, input, 100))
	rows, total, err := ListDomesticModelPromotions(db, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, rows, 1)
	assert.False(t, rows[0].Enabled)
	assert.Equal(t, input, rows[0].DomesticModelPromotionInput)
	pausedRate, err := LookupDomesticEffectiveModelDiscount(db, 2, "deepseek-chat", 200)
	require.NoError(t, err)
	assert.Equal(t, 10000, pausedRate)
	id := rows[0].ID
	require.NoError(t, SetDomesticModelPromotionEnabled(db, id, true, 100))

	lessGenerous := input
	lessGenerous.Title, lessGenerous.BasisPoints = "Another offer", 7000
	require.NoError(t, SaveDomesticModelPromotion(db, 0, lessGenerous, 100))
	rows, _, err = ListDomesticModelPromotions(db, 0, 20)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	require.NoError(t, SetDomesticModelPromotionEnabled(db, rows[0].ID, true, 100))
	for _, tc := range []struct {
		name  string
		payer int
		model string
		now   int64
		want  int
	}{
		{"before start", 2, "deepseek-chat", 199, 10000},
		{"best public rule at start", 2, "deepseek-chat", 200, 5000},
		{"better account rate", 1, "deepseek-chat", 200, 4000},
		{"second model", 1, "deepseek-reasoner", 299, 5000},
		{"exact model ID", 2, "DeepSeek-chat", 200, 10000},
		{"at expiry", 2, "deepseek-chat", 300, 10000},
		{"account rule after expiry", 1, "deepseek-chat", 300, 4000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rate, err := LookupDomesticEffectiveModelDiscount(db, tc.payer, tc.model, tc.now)
			require.NoError(t, err)
			assert.Equal(t, tc.want, rate)
		})
	}
	input.Description = "Updated public copy"
	require.NoError(t, SaveDomesticModelPromotion(db, id, input, 220))
	active, err := ActiveDomesticModelPromotions(db, 220)
	require.NoError(t, err)
	require.Len(t, active, 2)
	assert.Equal(t, input.Description, active[0].Description)
	require.NoError(t, SetDomesticModelPromotionEnabled(db, id, false, 220))
	rate, err := LookupDomesticEffectiveModelDiscount(db, 2, "deepseek-chat", 220)
	require.NoError(t, err)
	assert.Equal(t, 7000, rate)
	require.ErrorIs(t, SetDomesticModelPromotionEnabled(db, id, true, 300), ErrDomesticCampaignExpired)
}

func TestDomesticModelPromotionUsesThePayingAccountKind(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticDiscounts(db))
	personal, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	enterprise, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	require.NoError(t, db.Model(&enterprise.Account).Update("kind", "enterprise").Error)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: enterprise.Account.ID, UserID: 1, Role: "member"}).Error)
	const name = "deepseek-chat"
	for _, offer := range []struct {
		audience string
		price    int
	}{{"", 8000}, {DomesticPromotionPersonal, 5000}, {DomesticPromotionEnterprise, 7000}} {
		input := DomesticModelPromotionInput{
			DomesticPublicModelPromotion: DomesticPublicModelPromotion{Title: "Offer", Audience: offer.audience, BasisPoints: offer.price, EndsAt: 300},
			ModelNames:                   []string{name},
			StartsAt:                     100,
		}
		require.NoError(t, SaveDomesticModelPromotion(db, 0, input, 100))
		rows, _, err := ListDomesticModelPromotions(db, 0, 1)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.NoError(t, SetDomesticModelPromotionEnabled(db, rows[0].ID, true, 100))
	}
	rate, err := LookupDomesticEffectiveModelDiscount(db, personal.Account.OwnerUserID, name, 200)
	require.NoError(t, err)
	assert.Equal(t, 5000, rate)
	rate, err = LookupDomesticEffectiveModelDiscount(db, enterprise.Account.OwnerUserID, name, 200)
	require.NoError(t, err)
	assert.Equal(t, 7000, rate)
	require.NoError(t, SetDomesticModelDiscount(db, enterprise.Account.ID, name, 4000))
	rate, err = LookupDomesticEffectiveModelDiscount(db, enterprise.Account.OwnerUserID, name, 200)
	require.NoError(t, err)
	assert.Equal(t, 4000, rate)
	rate, err = LookupDomesticEffectiveModelDiscount(db, 3, name, 200)
	require.NoError(t, err)
	assert.Equal(t, 8000, rate)
}
