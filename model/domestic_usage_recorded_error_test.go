package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticUsageExactRequestLookupReportsOnlyAuthorizedRecordedErrors(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, db.AutoMigrate(&Log{}))
	owner, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	project := owner.Projects[0].ID
	other, err := CreateDomesticProject(db, 1, "Other", "")
	require.NoError(t, err)
	require.NoError(t, db.Create(&[]DomesticProjectKey{
		{TokenID: 11, ProjectID: project, CreatorUserID: 1, Kind: "personal"},
		{TokenID: 12, ProjectID: other.ID, CreatorUserID: 1, Kind: "personal"},
	}).Error)
	require.NoError(t, db.Omit("channel_name").Create(&[]Log{
		{UserId: 1, TokenId: 11, Type: LogTypeError, CreatedAt: 101, RequestId: "req-match_%", ModelName: "model-a", Content: "private message", Other: "private metadata", UpstreamRequestId: "private upstream", ChannelId: 55},
		{UserId: 1, TokenId: 11, Type: LogTypeConsume, CreatedAt: 104, RequestId: "req-match_%", ModelName: "model-a", Quota: 12},
		{UserId: 1, TokenId: 11, Type: LogTypeError, CreatedAt: 102, RequestId: "req-error-only", ModelName: "model-a"},
		{UserId: 2, TokenId: 11, Type: LogTypeError, CreatedAt: 102, RequestId: "req-other-payer", ModelName: "model-a"},
		{UserId: 1, TokenId: 12, Type: LogTypeError, CreatedAt: 102, RequestId: "req-other-project", ModelName: "model-a"},
	}).Error)

	for _, tc := range []struct {
		name      string
		requestID string
		model     string
		keyID     *int
		start     int64
		include   bool
		found     bool
		charge    int64
	}{
		{name: "charge with recorded error", requestID: "req-match_%", include: true, found: true, charge: 12},
		{name: "error without a charge", requestID: "req-error-only", include: true, found: true},
		{name: "opt-in required", requestID: "req-match_%", charge: 12},
		{name: "request ID required", include: true, charge: 12},
		{name: "request ID is literal", requestID: "req-match_", include: true},
		{name: "request ID is case sensitive", requestID: "REQ-match_%", include: true},
		{name: "excludes different model", requestID: "req-match_%", model: "model-b", include: true},
		{name: "excludes different key", requestID: "req-match_%", keyID: common.GetPointer(12), include: true},
		{name: "excludes errors outside the range", requestID: "req-match_%", start: 102, include: true, charge: 12},
		{name: "excludes different payer", requestID: "req-other-payer", include: true},
		{name: "excludes different project", requestID: "req-other-project", include: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			query := DomesticUsageQuery{
				RequestID: tc.requestID, ModelName: tc.model, TokenID: tc.keyID,
				StartTimestamp: tc.start, IncludeRecordedError: tc.include, Page: 1, PageSize: 20,
			}
			page, err := GetDomesticUsage(db, db, 1, project, query)
			require.NoError(t, err)
			assert.Equal(t, tc.found, page.HasRecordedError)
			assert.Equal(t, tc.charge, page.ChargedQuota)
			assert.Equal(t, tc.charge, page.NetQuota)
			if tc.charge == 0 {
				assert.Empty(t, page.Items)
			}
			data, err := common.Marshal(page)
			require.NoError(t, err)
			assert.NotContains(t, string(data), "private")
			if !tc.found {
				assert.NotContains(t, string(data), "has_recorded_error")
			}
		})
	}

	var exported []DomesticUsageItem
	require.NoError(t, StreamDomesticScopedUsage(db, db, 1, project, DomesticUsageQuery{
		RequestID: "req-match_%", IncludeRecordedError: true,
	}, func(item DomesticUsageItem) error {
		exported = append(exported, item)
		return nil
	}))
	require.Len(t, exported, 1)
	assert.Equal(t, "charge", exported[0].EventType)
}
