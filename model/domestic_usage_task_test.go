package model

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticUsageTaskMatchesAuthorizedLedgerEvents(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, db.AutoMigrate(&Log{}, &Task{}))
	owner, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	foreign, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	projectID := owner.Projects[0].ID
	foreignProjectID := foreign.Projects[0].ID
	require.NoError(t, db.Create(&[]DomesticProjectKey{{TokenID: 11, ProjectID: projectID}, {TokenID: 12, ProjectID: foreignProjectID}}).Error)
	start := time.Date(2026, time.November, 28, 0, 0, 0, 0, domesticUsageBeijing).Unix()
	secondDay := start + domesticUsageDaySeconds
	logs := []Log{
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: start, Quota: 40, PromptTokens: 7, RequestId: "submit", Other: `{"is_task":true,"task_id":"task_A"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 10, CompletionTokens: 3, RequestId: "adjustment", Other: `{ "is_task" : true, "ta\u0073k_id" : "task_\u0041" }`},
		{UserId: 1, TokenId: 11, Type: LogTypeRefund, CreatedAt: secondDay + 1, Quota: 5, RequestId: "refund", Other: `{"is_task":true,"task_id":"task_A","root_info":{"upstream_task_id":"hidden-supplier"}}`},
		{UserId: 1, TokenId: 11, Type: LogTypeRefund, CreatedAt: secondDay, Quota: 100, Other: `{"task_id":"task_A"`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"root_info":{"task_id":"task_A","upstream_task_id":"task_A"}}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"task_id":"Task_A"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"TASK_ID":"task_A"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"task_id":"task_A1"}`},
		{UserId: 2, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"task_id":"task_A"}`},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"task_id":"task_A"}`},
		{UserId: 2, TokenId: 12, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, Other: `{"is_task":true,"task_id":"task_A"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, RequestId: "masked-supplier", Other: `{"is_task":true,"task_id":"supplier-123"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, RequestId: "markerless", Other: `{"task_id":"task_A"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: secondDay, Quota: 100, RequestId: "legacy-gateway", Other: `{"task_id":"task_0123456789abcdefghijklmnopqrstuv"}`},
	}
	require.NoError(t, db.Omit("channel_name").Create(&logs).Error)
	q := DomesticUsageQuery{TaskID: "task_A", Page: 2, PageSize: 1, Daily: true, StartTimestamp: start, EndTimestamp: start + 2*domesticUsageDaySeconds}
	page, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	assert.Equal(t, DomesticUsageTotals{Total: 3, ChargedQuota: 50, RefundedQuota: 5, InputTokens: 7, OutputTokens: 3}, page.DomesticUsageTotals)
	assert.EqualValues(t, 45, page.NetQuota)
	assert.Equal(t, []DomesticUsageDay{
		{Date: "2026-11-28", ChargedQuota: 40, NetQuota: 40},
		{Date: "2026-11-29", ChargedQuota: 10, RefundedQuota: 5, NetQuota: 5},
	}, page.Daily)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "adjustment", page.Items[0].RequestID)
	assert.Equal(t, q.TaskID, page.Items[0].TaskID)
	q.ProjectSummary = true
	account, err := GetDomesticUsage(db, db, 1, 0, q)
	require.NoError(t, err)
	assert.Equal(t, page.DomesticUsageTotals, account.DomesticUsageTotals)
	assert.Equal(t, []DomesticUsageProjectTotal{
		{ProjectID: projectID, ProjectName: owner.Projects[0].Name, ChargedQuota: 50, RefundedQuota: 5, NetQuota: 45},
	}, account.ProjectSummary)

	var exported []string
	require.NoError(t, StreamDomesticScopedUsage(db, db, 1, projectID, q, func(item DomesticUsageItem) error {
		assert.Equal(t, q.TaskID, item.TaskID)
		exported = append(exported, item.RequestID)
		return nil
	}))
	assert.Equal(t, []string{"refund", "adjustment", "submit"}, exported)
	_, err = GetDomesticUsage(db, db, 1, foreignProjectID, q)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	q.Page, q.RequestID = 1, "refund"
	intersection, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	assert.EqualValues(t, 1, intersection.Total)
	assert.EqualValues(t, -5, intersection.NetQuota)
	require.Len(t, intersection.Items, 1)
	assert.Equal(t, "refund", intersection.Items[0].RequestID)
	q.RequestID, q.TaskID = "masked-supplier", ""
	unfiltered, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	require.Len(t, unfiltered.Items, 1)
	assert.Empty(t, unfiltered.Items[0].TaskID)
	q.RequestID, q.TaskID = "", "supplier-123"
	hidden, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	assert.Empty(t, hidden.Items)
	q.TaskID = "task_0123456789abcdefghijklmnopqrstuv"
	legacy, err := GetDomesticUsage(db, db, 1, projectID, q)
	require.NoError(t, err)
	require.Len(t, legacy.Items, 1)
	assert.Equal(t, q.TaskID, legacy.Items[0].TaskID)
	assert.Nil(t, legacy.Items[0].MediaUsage)
	q.TaskID = strings.Repeat("例", 64)
	_, err = GetDomesticUsage(db, db, 1, projectID, q)
	assert.ErrorIs(t, err, ErrDomesticUsageQuery)
}
