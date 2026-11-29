package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticUsageDailyRetainsScopeAndTotals(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, db.AutoMigrate(&Token{}, &Log{}))
	own, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	foreign, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	projectID := own.Projects[0].ID
	foreignProjectID := foreign.Projects[0].ID
	require.NoError(t, db.Create(&[]DomesticProjectKey{
		{TokenID: 11, ProjectID: projectID},
		{TokenID: 12, ProjectID: projectID},
		{TokenID: 21, ProjectID: foreignProjectID},
	}).Error)

	// The first two events are one second apart, across midnight in Beijing.
	start := time.Date(2026, time.November, 26, 16, 0, 0, 0, time.UTC).Unix()
	end := start + 3*86400
	require.NoError(t, db.Omit("channel_name").Create(&[]Log{
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: start - 1, Quota: 100, ModelName: "model", RequestId: "receipt"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: start, Quota: 8, ModelName: "model", RequestId: "receipt", PromptTokens: 12, CompletionTokens: 7},
		{UserId: 1, TokenId: 11, Type: LogTypeRefund, CreatedAt: start + 86400, Quota: 13, ModelName: "model", RequestId: "receipt"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: end, Quota: 100, ModelName: "model", RequestId: "receipt"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: start, Quota: 100, ModelName: "other-model", RequestId: "receipt"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: start, Quota: 100, ModelName: "model", RequestId: "other-receipt"},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, CreatedAt: start, Quota: 100, ModelName: "model", RequestId: "receipt"},
		{UserId: 1, TokenId: 11, Type: LogTypeError, CreatedAt: start, Quota: 100, ModelName: "model", RequestId: "receipt"},
		{UserId: 2, TokenId: 21, Type: LogTypeConsume, CreatedAt: start, Quota: 100, ModelName: "model", RequestId: "receipt"},
	}).Error)
	key := 11
	q := DomesticUsageQuery{
		StartTimestamp: start, EndTimestamp: end, TokenID: &key, ModelName: "model", RequestID: "receipt",
		Page: 3, PageSize: 1,
	}
	baseline, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	assert.Nil(t, baseline.Daily)
	assert.Empty(t, baseline.Items)
	assert.Equal(t, DomesticUsageTotals{Total: 2, ChargedQuota: 8, RefundedQuota: 13, InputTokens: 12, OutputTokens: 7}, baseline.DomesticUsageTotals)

	q.Daily = true
	page, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	assert.Equal(t, []DomesticUsageDay{
		{Date: "2026-11-27", ChargedQuota: 8, NetQuota: 8},
		{Date: "2026-11-28", RefundedQuota: 13, NetQuota: -13},
		{Date: "2026-11-29"},
	}, page.Daily)
	page.Daily = nil
	assert.Equal(t, baseline, page)

	_, err = GetDomesticUsage(db, db, 1, foreignProjectID, q)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	empty, err := GetDomesticUsage(db, db, 1, 0, DomesticUsageQuery{
		StartTimestamp: end, EndTimestamp: end + 86400, RequestID: "missing", Daily: true,
		Page: 1, PageSize: 20,
	})
	require.NoError(t, err)
	assert.Equal(t, []DomesticUsageDay{{Date: "2026-11-30"}}, empty.Daily)
	assert.Zero(t, empty.Total)

	noKeys, err := CreateDomesticProject(db, 1, "No events", "")
	require.NoError(t, err)
	unused, err := GetDomesticUsage(db, db, 1, noKeys.ID, q)
	require.NoError(t, err)
	assert.Equal(t, []DomesticUsageDay{{Date: "2026-11-27"}, {Date: "2026-11-28"}, {Date: "2026-11-29"}}, unused.Daily)
}

func TestDomesticUsageDailyRangeDoesNotLimitLedger(t *testing.T) {
	start := time.Date(2026, time.October, 1, 16, 0, 0, 0, time.UTC).Unix()
	for _, tc := range []struct {
		name      string
		start     int64
		end       int64
		wantCount int
	}{
		{name: "93 complete calendar days", start: start, end: start + 93*86400, wantCount: 93},
		{name: "94 complete calendar days", start: start, end: start + 94*86400},
		{name: "94 calendar days with partial first day", start: start - 1, end: start + 93*86400 - 1},
		{name: "open lower bound", end: start + 86400},
		{name: "open upper bound", start: start},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, days := domesticUsageDays(DomesticUsageQuery{Daily: true, StartTimestamp: tc.start, EndTimestamp: tc.end})
			assert.Len(t, days, tc.wantCount)
		})
	}
}
