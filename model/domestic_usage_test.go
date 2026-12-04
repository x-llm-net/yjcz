package model

import (
	"math"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticUsageSeparateLogDatabaseAndScopedRefunds(t *testing.T) {
	mainDB := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticKeys(mainDB))
	require.NoError(t, mainDB.AutoMigrate(&Token{}))
	logDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "logs.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := logDB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, logDB.AutoMigrate(&Log{}))
	first, err := GetDomesticWorkspace(mainDB, 1)
	require.NoError(t, err)
	project := first.Projects[0].ID
	second, err := CreateDomesticProject(mainDB, 1, "Analytics", "")
	require.NoError(t, err)
	foreign, err := GetDomesticWorkspace(mainDB, 2)
	require.NoError(t, err)
	require.NoError(t, mainDB.Create(&[]DomesticProjectKey{{TokenID: 11, ProjectID: project}, {TokenID: 12, ProjectID: second.ID}, {TokenID: 13, ProjectID: foreign.Projects[0].ID}}).Error)
	// Model token no longer exists; historical ownership and the billed key name survive.
	entries := []Log{
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: 100, Quota: 70, TokenName: "deleted-key", ModelName: "sample", PromptTokens: 14, CompletionTokens: 3, RequestId: "req-charge", Content: "private-prompt", Other: `{"matched_tier":"tier_2","expr_b64":"private-expression","admin_info":{"route":"hidden-route"}}`, UpstreamRequestId: "upstream-identity", ChannelId: 88},
		{UserId: 1, TokenId: 11, Type: LogTypeRefund, CreatedAt: 110, Quota: 25, ModelName: "sample", RequestId: "req-refund", Other: `{"matched_tier":"estimated"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: 120, Quota: 5, ModelName: "sample_%", RequestId: "req-delta_%"},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, CreatedAt: 105, Quota: 10, ModelName: "sample", RequestId: "req-delta_%"},
		{UserId: 2, TokenId: 11, Type: LogTypeConsume, CreatedAt: 104, Quota: 1000, RequestId: "req-delta_%"},
		{UserId: 1, TokenId: 13, Type: LogTypeConsume, CreatedAt: 107, Quota: 1000, RequestId: "wrong-project"},
		{UserId: 2, TokenId: 13, Type: LogTypeConsume, CreatedAt: 107, Quota: 30, RequestId: "other-owner"},
		{UserId: 1, TokenId: 11, Type: LogTypeTopup, CreatedAt: 110, Quota: 1000},
		{UserId: 1, TokenId: 11, Type: LogTypeError, CreatedAt: 110, Quota: 1000},
		{UserId: 1, TokenId: 99, Type: LogTypeConsume, CreatedAt: 110, Quota: 1000},
	}
	require.NoError(t, logDB.Omit("channel_name").Create(&entries).Error)
	request := DomesticUsageQuery{Page: 1, PageSize: 1, StartTimestamp: 100, EndTimestamp: 120}
	page, err := GetDomesticUsage(mainDB, logDB, 1, project, request)
	require.NoError(t, err)
	assert.Equal(t, 1, page.Page)
	assert.Equal(t, 1, page.PageSize)
	assert.EqualValues(t, 2, page.Total)
	assert.EqualValues(t, 70, page.ChargedQuota)
	assert.EqualValues(t, 25, page.RefundedQuota)
	assert.EqualValues(t, 45, page.NetQuota)
	assert.EqualValues(t, 14, page.InputTokens)
	assert.EqualValues(t, 3, page.OutputTokens)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "refund", page.Items[0].EventType)
	assert.Equal(t, 25, page.Items[0].Quota)
	assert.NotContains(t, common.GetJsonString(page.Items[0]), "matched_tier")
	request.Page = 2
	page, err = GetDomesticUsage(mainDB, logDB, 1, project, request)
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "charge", page.Items[0].EventType)
	assert.Equal(t, "req-charge", page.Items[0].RequestID)
	assert.Equal(t, project, page.Items[0].ProjectID)
	assert.Equal(t, "deleted-key", page.Items[0].KeyName)
	assert.Equal(t, "sample", page.Items[0].ModelName)
	data, err := common.Marshal(page)
	require.NoError(t, err)
	assert.Contains(t, string(data), `"matched_tier":"tier_2"`)
	for _, private := range []string{"private-prompt", "hidden-route", "upstream-identity", "private-expression", "channel_id", "upstream_request_id"} {
		assert.NotContains(t, string(data), private)
	}
	request.Page = 3
	page, err = GetDomesticUsage(mainDB, logDB, 1, project, request)
	require.NoError(t, err)
	assert.Equal(t, 3, page.Page)
	assert.Equal(t, 1, page.PageSize)
	assert.NotNil(t, page.Items)
	assert.Empty(t, page.Items)
	assert.EqualValues(t, 2, page.Total)
	empty, err := GetDomesticUsage(mainDB, logDB, 1, project, DomesticUsageQuery{Page: 1, PageSize: 17, StartTimestamp: 999})
	require.NoError(t, err)
	assert.Equal(t, 1, empty.Page)
	assert.Equal(t, 17, empty.PageSize)
	assert.Zero(t, empty.Total)
	assert.NotNil(t, empty.Items)
	assert.Empty(t, empty.Items)
	request = DomesticUsageQuery{Page: 1, PageSize: 20}
	account, err := GetDomesticUsage(mainDB, logDB, 1, 0, request)
	require.NoError(t, err)
	assert.EqualValues(t, 4, account.Total)
	assert.EqualValues(t, 60, account.NetQuota)
	require.Len(t, account.Items, 4)
	assert.Equal(t, second.ID, account.Items[2].ProjectID)
	assert.Equal(t, "Analytics", account.Items[2].ProjectName)
	assert.Empty(t, account.ProjectSummary)

	ranked, err := GetDomesticUsage(mainDB, logDB, 1, project, DomesticUsageQuery{Page: 1, PageSize: 1, ModelSummary: true})
	require.NoError(t, err)
	require.Len(t, ranked.Items, 1)
	assert.Equal(t, []DomesticUsageModelTotal{
		{ModelName: "sample", NetQuota: 45},
		{ModelName: "sample_%", NetQuota: 5},
	}, ranked.ModelSummary)
	assert.Empty(t, page.ModelSummary)

	summaryQuery := DomesticUsageQuery{
		Page: 1, PageSize: 1, StartTimestamp: 100, EndTimestamp: 120,
		ModelName: "sample", Daily: true, ProjectSummary: true,
	}
	summarized, err := GetDomesticUsage(mainDB, logDB, 1, 0, summaryQuery)
	require.NoError(t, err)
	require.Len(t, summarized.Items, 1)
	assert.Equal(t, DomesticUsageTotals{Total: 3, ChargedQuota: 80, RefundedQuota: 25, InputTokens: 14, OutputTokens: 3}, summarized.DomesticUsageTotals)
	assert.EqualValues(t, 55, summarized.NetQuota)
	assert.Equal(t, []DomesticUsageProjectTotal{
		{ProjectID: project, ProjectName: first.Projects[0].Name, ChargedQuota: 70, RefundedQuota: 25, NetQuota: 45},
		{ProjectID: second.ID, ProjectName: "Analytics", ChargedQuota: 10, NetQuota: 10},
	}, summarized.ProjectSummary)
	summaryQuery.Page = 2
	nextSummary, err := GetDomesticUsage(mainDB, logDB, 1, 0, summaryQuery)
	require.NoError(t, err)
	assert.Equal(t, summarized.ProjectSummary, nextSummary.ProjectSummary)
	detail, err := GetDomesticUsage(mainDB, logDB, 1, project, summaryQuery)
	require.NoError(t, err)
	assert.EqualValues(t, summarized.ProjectSummary[0].NetQuota, detail.NetQuota)
	assert.Empty(t, detail.ProjectSummary)

	keyID := 11
	selection := DomesticUsageQuery{TokenID: &keyID, ModelName: "sample", Page: 1, PageSize: 20}
	filtered, err := GetDomesticUsage(mainDB, logDB, 1, 0, selection)
	require.NoError(t, err)
	assert.EqualValues(t, 2, filtered.Total)
	assert.EqualValues(t, 45, filtered.NetQuota)
	assert.EqualValues(t, 25, filtered.RefundedQuota)
	assert.EqualValues(t, 14, filtered.InputTokens)
	assert.Equal(t, []string{"sample", "sample_%"}, filtered.Filters.Models)
	assert.Equal(t, []DomesticUsageKeyChoice{{ID: 12}, {ID: 11, Name: "deleted-key"}}, filtered.Filters.Keys)
	var selectedExport []DomesticUsageItem
	require.NoError(t, StreamDomesticScopedUsage(mainDB, logDB, 1, 0, selection, func(item DomesticUsageItem) error {
		selectedExport = append(selectedExport, item)
		return nil
	}))
	assert.Equal(t, filtered.Items, selectedExport)
	selection.ModelName = "sample_%"
	literal, err := GetDomesticUsage(mainDB, logDB, 1, project, selection)
	require.NoError(t, err)
	require.Len(t, literal.Items, 1)
	assert.Equal(t, "req-delta_%", literal.Items[0].RequestID)
	for _, tc := range []struct {
		requestID string
		wantQuota int64
	}{
		{requestID: "req-delta_%", wantQuota: 5},
		{requestID: "REQ-delta_%"},
		{requestID: "req-delta%"},
		{requestID: "req-delta_% "},
		{requestID: strings.Repeat("a", 64)},
	} {
		query := DomesticUsageQuery{Page: 1, PageSize: 20, RequestID: tc.requestID}
		result, err := GetDomesticUsage(mainDB, logDB, 1, project, query)
		require.NoError(t, err)
		assert.Equal(t, tc.wantQuota, result.NetQuota, "request ID %q", tc.requestID)
		var rows []DomesticUsageItem
		require.NoError(t, StreamDomesticScopedUsage(mainDB, logDB, 1, project, query, func(item DomesticUsageItem) error {
			rows = append(rows, item)
			return nil
		}))
		assert.ElementsMatch(t, result.Items, rows)
		if tc.wantQuota > 0 {
			require.Len(t, result.Items, 1)
			assert.Equal(t, tc.requestID, result.Items[0].RequestID)
		} else {
			assert.Empty(t, result.Items)
		}
	}
	selection.ModelName = "SAMPLE_%"
	missing, err := GetDomesticUsage(mainDB, logDB, 1, project, selection)
	require.NoError(t, err)
	assert.Zero(t, missing.Total)
	assert.Empty(t, missing.Items)
	foreignKey := 13
	selection.TokenID = &foreignKey
	selection.ModelName = ""
	foreignPage, err := GetDomesticUsage(mainDB, logDB, 1, project, selection)
	require.NoError(t, err)
	assert.Zero(t, foreignPage.Total)
	assert.Zero(t, foreignPage.NetQuota)
	assert.Equal(t, []DomesticUsageKeyChoice{{ID: 11, Name: "deleted-key"}}, foreignPage.Filters.Keys)
	require.NoError(t, StreamDomesticScopedUsage(mainDB, logDB, 1, project, selection, func(item DomesticUsageItem) error {
		t.Fatalf("foreign key filter returned a record: %v", item.RequestID)
		return nil
	}))

	require.NoError(t, mainDB.Model(&DomesticAccount{}).Where("id = ?", first.Account.ID).Update("kind", "enterprise").Error)
	member := DomesticAccountMember{AccountID: first.Account.ID, UserID: 2, Role: "member"}
	require.NoError(t, mainDB.Create(&member).Error)
	request.AccountID = first.Account.ID
	_, err = GetDomesticUsage(mainDB, logDB, 2, 0, request)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	summaryQuery.AccountID = first.Account.ID
	_, err = GetDomesticUsage(mainDB, logDB, 2, 0, summaryQuery)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, mainDB.Model(&member).Update("role", "admin").Error)
	delegated, err := GetDomesticUsage(mainDB, logDB, 2, 0, request)
	require.NoError(t, err)
	assert.Equal(t, account, delegated)
	delegatedSummary, err := GetDomesticUsage(mainDB, logDB, 2, 0, summaryQuery)
	require.NoError(t, err)
	assert.Equal(t, summarized.ProjectSummary, delegatedSummary.ProjectSummary)
	var exported []DomesticUsageItem
	require.NoError(t, StreamDomesticScopedUsage(mainDB, logDB, 2, 0, request, func(item DomesticUsageItem) error {
		exported = append(exported, item)
		return nil
	}))
	assert.Equal(t, account.Items, exported)
	require.NoError(t, mainDB.Model(&member).Update("role", "member").Error)
	require.ErrorIs(t, StreamDomesticScopedUsage(mainDB, logDB, 2, 0, request, func(item DomesticUsageItem) error {
		t.Fatalf("unauthorized export returned a record: %v", item.RequestID)
		return nil
	}), gorm.ErrRecordNotFound)
	require.NoError(t, mainDB.Delete(&member).Error)

	request.AccountID = 0
	request.StartTimestamp = 110
	request.EndTimestamp = 111
	request.ProjectSummary = true
	refunds, err := GetDomesticUsage(mainDB, logDB, 1, 0, request)
	require.NoError(t, err)
	assert.EqualValues(t, -25, refunds.NetQuota)
	assert.Equal(t, []DomesticUsageProjectTotal{
		{ProjectID: project, ProjectName: first.Projects[0].Name, RefundedQuota: 25, NetQuota: -25},
	}, refunds.ProjectSummary)
	_, err = GetDomesticUsage(mainDB, logDB, 2, project, request)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	for _, invalid := range []DomesticUsageQuery{{Page: 0, PageSize: 3}, {Page: 1, PageSize: 101}, {Page: math.MaxInt, PageSize: 2}, {Page: 1, PageSize: 2, StartTimestamp: 9, EndTimestamp: 9}} {
		_, err = GetDomesticUsage(mainDB, logDB, 1, 0, invalid)
		assert.ErrorIs(t, err, ErrDomesticUsageQuery)
	}
}
