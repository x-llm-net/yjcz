package model

import (
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestLocateDomesticUsageAppliesProjectLedgerVisibility(t *testing.T) {
	mainDB := domesticWorkspaceFixture(t)
	logDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "logs.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlLogDB, err := logDB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlLogDB.Close() })
	previous := common.LogDatabaseType()
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() { common.SetLogDatabaseType(previous) })
	require.NoError(t, mainDB.AutoMigrate(&DomesticProjectKey{}, &DomesticProjectGrant{}, &Task{}))
	require.NoError(t, logDB.AutoMigrate(&Log{}))

	workspace, err := GetDomesticWorkspace(mainDB, 1)
	require.NoError(t, err)
	accountID := workspace.Account.ID
	require.NoError(t, mainDB.Model(&workspace.Account).Update("kind", "enterprise").Error)
	require.NoError(t, mainDB.Create(&DomesticAccountMember{AccountID: accountID, UserID: 2, Role: "member"}).Error)
	project, err := CreateDomesticProject(mainDB, 1, "Enterprise receipt project", "", 2)
	require.NoError(t, err)
	require.NoError(t, mainDB.Create(&[]DomesticProjectKey{
		{TokenID: 11, ProjectID: project.ID, CreatorUserID: 2, Kind: "personal", RevokedAt: 100},
		{TokenID: 12, ProjectID: project.ID, CreatorUserID: 1, Kind: "personal"},
		{TokenID: 13, ProjectID: project.ID, CreatorUserID: 2, Kind: "project"},
	}).Error)

	require.NoError(t, logDB.Omit("channel_name").Create(&[]Log{
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, RequestId: "member-request"},
		{UserId: 1, TokenId: 11, Type: LogTypeError, RequestId: "member-request"},
		{UserId: 1, TokenId: 11, Type: LogTypeError, RequestId: "member-recorded-error"},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, RequestId: "owner-request"},
		{UserId: 1, TokenId: 13, Type: LogTypeConsume, RequestId: "project-request"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, RequestId: "ambiguous-request"},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, RequestId: "ambiguous-request"},
		{UserId: 2, TokenId: 11, Type: LogTypeConsume, RequestId: "wrong-payer"},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, Other: `{"is_task":true,"task_id":"task_done"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeRefund, Other: `{"is_task":true,"task_id":"task_failed"}`},
		{UserId: 1, TokenId: 12, Type: LogTypeConsume, Other: `{"is_task":true,"task_id":"task_owner"}`},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, Other: `{"task_id":"task_no_receipt"}`},
	}).Error)
	require.NoError(t, mainDB.Create(&[]Task{
		{UserId: 1, TaskID: "task_done", PrivateData: TaskPrivateData{TokenId: 11}, Status: TaskStatusSuccess},
		{UserId: 1, TaskID: "task_failed", PrivateData: TaskPrivateData{TokenId: 11}, Status: TaskStatusFailure},
		{UserId: 1, TaskID: "task_owner", PrivateData: TaskPrivateData{TokenId: 12}, Status: TaskStatusSuccess},
		{UserId: 1, TaskID: "task_no_receipt", PrivateData: TaskPrivateData{TokenId: 11}, Status: TaskStatusSuccess},
	}).Error)

	location := &DomesticUsageLocation{AccountID: accountID, ProjectID: project.ID}
	for _, tc := range []struct {
		name      string
		actorID   int
		requestID string
		taskID    string
		want      *DomesticUsageLocation
	}{
		{name: "member's historical key", actorID: 2, requestID: "member-request", want: location},
		{name: "member's error receipt", actorID: 2, requestID: "member-recorded-error", want: location},
		{name: "owner reads project key", actorID: 1, requestID: "project-request", want: location},
		{name: "member and another personal key", actorID: 2, requestID: "owner-request"},
		{name: "member and shared project key", actorID: 2, requestID: "project-request", want: location},
		{name: "ambiguous request", actorID: 1, requestID: "ambiguous-request"},
		{name: "same key with unrelated payer", actorID: 2, requestID: "wrong-payer"},
		{name: "completed task with receipt", actorID: 2, taskID: "task_done", want: location},
		{name: "failed task with refund", actorID: 2, taskID: "task_failed", want: location},
		{name: "another personal key's task", actorID: 2, taskID: "task_owner"},
		{name: "task with unpublished ledger data", actorID: 2, taskID: "task_no_receipt"},
		{name: "request ID case matters", actorID: 2, requestID: "Member-request"},
		{name: "task ID case matters", actorID: 2, taskID: "task_Done"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := LocateDomesticUsage(mainDB, logDB, tc.actorID, tc.requestID, tc.taskID)
			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
		})
	}

	require.NoError(t, SetDomesticProjectMemberRole(mainDB, 1, project.ID, 2, "admin"))
	got, err := LocateDomesticUsage(mainDB, logDB, 2, "owner-request", "")
	require.NoError(t, err)
	assert.Equal(t, location, got)

	require.NoError(t, mainDB.Delete(&DomesticProjectGrant{ProjectID: project.ID, UserID: 2}).Error)
	got, err = LocateDomesticUsage(mainDB, logDB, 2, "member-request", "")
	require.NoError(t, err)
	assert.Nil(t, got)
}
