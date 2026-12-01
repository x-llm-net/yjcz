package controller

import (
	"encoding/csv"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticUsageMemberFiltersDatabaseMatrix(t *testing.T) {
	for _, tc := range []struct {
		name, dsnEnv string
		dbType       common.DatabaseType
	}{
		{"sqlite", "", common.DatabaseTypeSQLite},
		{"mysql", "AUDIT_MYSQL_DSN", common.DatabaseTypeMySQL},
		{"postgres", "AUDIT_POSTGRES_DSN", common.DatabaseTypePostgreSQL},
		{"clickhouse", "AUDIT_CLICKHOUSE_DSN", common.DatabaseTypeClickHouse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dsn := os.Getenv(tc.dsnEnv)
			if tc.dsnEnv != "" && dsn == "" {
				t.Skip(tc.dsnEnv + " is not configured")
			}
			logDB, isolatedDSN := newAuditTestDatabase(t, tc.name, dsn)
			mainDB, mainType := logDB, tc.dbType
			if tc.dbType == common.DatabaseTypeClickHouse || tc.dbType == common.DatabaseTypeSQLite {
				mainDB, _ = newAuditTestDatabase(t, "sqlite", "")
				mainType = common.DatabaseTypeSQLite
				mainSQL, err := mainDB.DB()
				require.NoError(t, err)
				t.Cleanup(func() { _ = mainSQL.Close() })
			}
			useLogExportDatabases(t, mainDB, logDB, mainType, tc.dbType)
			if tc.dbType == common.DatabaseTypeClickHouse {
				previousMaster := common.IsMasterNode
				common.IsMasterNode = true
				t.Cleanup(func() { common.IsMasterNode = previousMaster })
				t.Setenv("LOG_SQL_DSN", isolatedDSN)
				require.NoError(t, model.InitLogDB())
				logDB = model.LOG_DB
			} else {
				require.NoError(t, logDB.AutoMigrate(&model.Log{}))
			}
			if tc.dbType == common.DatabaseTypeSQLite || tc.dbType == common.DatabaseTypeClickHouse {
				logSQL, err := logDB.DB()
				require.NoError(t, err)
				t.Cleanup(func() { _ = logSQL.Close() })
			}

			require.NoError(t, mainDB.AutoMigrate(
				&model.User{}, &model.DomesticAccount{}, &model.DomesticAccountMember{}, &model.DomesticProject{},
				&model.DomesticProjectGrant{}, &model.DomesticProjectKey{}, &model.DomesticEnterpriseApplication{}, &model.Token{},
			))
			var version string
			versionQuery := "SELECT version()"
			if mainType == common.DatabaseTypeSQLite {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, mainDB.Raw(versionQuery).Scan(&version).Error)
			t.Logf("Main database %s %s", mainType, version)
			for _, user := range []*model.User{
				{Id: 1, Username: "enterprise-owner", AffCode: "owner1", Quota: 54321},
				{Id: 2, Username: "current-member", AffCode: "active", DisplayName: "Current Member"},
				{Id: 3, Username: "departed-member", AffCode: "former"},
				{Id: 4, Username: "project-admin", AffCode: "proj04"},
				{Id: 5, Username: "company-admin", AffCode: "comp05"},
				{Id: 6, Username: "only-error", AffCode: "err006"},
			} {
				require.NoError(t, mainDB.Create(user).Error)
			}
			require.NoError(t, mainDB.Create(&[]model.DomesticAccount{
				{ID: 1, OwnerUserID: 1, Kind: "enterprise"},
				{ID: 2, OwnerUserID: 2, Kind: "personal"},
			}).Error)
			require.NoError(t, mainDB.Create(&[]model.DomesticAccountMember{
				{AccountID: 1, UserID: 1, Role: "owner"},
				{AccountID: 1, UserID: 2, Role: "member"},
				{AccountID: 1, UserID: 4, Role: "member"},
				{AccountID: 1, UserID: 5, Role: "admin"},
				{AccountID: 2, UserID: 2, Role: "owner"},
			}).Error)
			require.NoError(t, mainDB.Create(&[]model.DomesticProject{
				{ID: 10, AccountID: 1, Name: "Enterprise", IsDefault: true},
				{ID: 11, AccountID: 2, Name: "Personal", IsDefault: true},
				{ID: 12, AccountID: 1, Name: "Other enterprise project"},
			}).Error)
			require.NoError(t, mainDB.Create(&model.DomesticProjectGrant{ProjectID: 10, UserID: 4, Role: "admin"}).Error)
			unassigned, err := model.GetDomesticScopedWorkspace(mainDB, 2, 1)
			require.NoError(t, err)
			assert.Empty(t, unassigned.Projects)
			require.NoError(t, model.SetDomesticProjectMemberRole(mainDB, 1, 10, 2, "member"))
			require.NoError(t, mainDB.Create(&[]model.DomesticProjectKey{
				{ProjectID: 10, TokenID: 20, CreatorUserID: 2, Kind: "personal"},
				{ProjectID: 10, TokenID: 21, CreatorUserID: 3, Kind: "personal", RevokedAt: 123},
				{ProjectID: 10, TokenID: 22, CreatorUserID: 3, Kind: "project"},
				{ProjectID: 11, TokenID: 23, CreatorUserID: 2, Kind: "personal"},
				{ProjectID: 10, TokenID: 24, CreatorUserID: 6, Kind: "personal"},
				{ProjectID: 12, TokenID: 25, CreatorUserID: 99, Kind: "personal", RevokedAt: 123},
			}).Error)
			day := time.Date(2026, time.November, 1, 10, 0, 0, 0, time.UTC).Unix()
			for _, log := range []model.Log{
				{CreatedAt: day + 2, UserId: 1, TokenId: 20, TokenName: "Current", ModelName: "model-a", Type: model.LogTypeConsume, Quota: 7, RequestId: "current"},
				{CreatedAt: day + 3, UserId: 1, TokenId: 21, TokenName: "Departed", ModelName: "model-a", Type: model.LogTypeConsume, Quota: 30, RequestId: "submit", Other: `{"is_task":true,"task_id":"task_Receipt"}`},
				{CreatedAt: day + 4, UserId: 1, TokenId: 21, TokenName: "Departed", ModelName: "model-a", Type: model.LogTypeRefund, Quota: 9, RequestId: "refund", Other: `{"is_task":true,"task_id":"task_Receipt"}`},
				{CreatedAt: day + 5, UserId: 1, TokenId: 22, TokenName: "Service", ModelName: "model-a", Type: model.LogTypeConsume, Quota: 80, RequestId: "service"},
				{CreatedAt: day + 6, UserId: 2, TokenId: 23, TokenName: "Unrelated", ModelName: "model-a", Type: model.LogTypeConsume, Quota: 100, RequestId: "personal"},
				{CreatedAt: day + 7, UserId: 1, TokenId: 24, ModelName: "model-a", Type: model.LogTypeError, RequestId: "recorded-error"},
				{CreatedAt: day + 8, UserId: 1, TokenId: 25, ModelName: "model-a", Type: model.LogTypeConsume, Quota: 5, RequestId: "old-project"},
				{CreatedAt: day - 1, UserId: 1, TokenId: 21, Type: model.LogTypeConsume, Quota: 40, RequestId: "earlier"},
			} {
				require.NoError(t, logDB.Create(&log).Error)
			}

			get := func(actor int, query string, handler gin.HandlerFunc) *httptest.ResponseRecorder {
				recorder := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(recorder)
				c.Set("id", actor)
				c.Params = gin.Params{{Key: "accountId", Value: "1"}, {Key: "projectId", Value: "10"}}
				c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage?"+query, nil)
				handler(c)
				return recorder
			}
			usage := func(actor int, query string, handler gin.HandlerFunc) model.DomesticUsagePage {
				r := get(actor, query, handler)
				require.Equal(t, http.StatusOK, r.Code, r.Body.String())
				var response struct {
					Success bool                    `json:"success"`
					Data    model.DomesticUsagePage `json:"data"`
				}
				require.NoError(t, common.Unmarshal(r.Body.Bytes(), &response))
				require.True(t, response.Success)
				return response.Data
			}
			from := "start_timestamp=" + strconv.FormatInt(day, 10)
			for _, actor := range []int{2, 5} {
				response := get(actor, "", GetDomesticScopedWorkspace)
				require.Equal(t, http.StatusOK, response.Code, response.Body.String())
				var body struct {
					Data struct {
						BalanceQuota *int `json:"balance_quota"`
					} `json:"data"`
				}
				require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
				if actor == 5 {
					require.NotNil(t, body.Data.BalanceQuota)
					assert.Equal(t, 54321, *body.Data.BalanceQuota)
				} else {
					assert.Nil(t, body.Data.BalanceQuota)
				}
			}
			options := []model.DomesticUsageMemberChoice{
				{ID: 99, Name: ""}, {ID: 3, Name: "departed-member"}, {ID: 2, Name: "Current Member"},
			}
			account := usage(1, from+"&project_summary=true&daily=true&end_timestamp="+strconv.FormatInt(day+20, 10), GetDomesticAccountUsage)
			assert.EqualValues(t, 113, account.NetQuota)
			assert.Equal(t, options, account.Filters.Members)
			require.Len(t, account.Daily, 1)
			assert.EqualValues(t, 113, account.Daily[0].NetQuota)
			accountSelection := usage(5, from+"&member_id=3&project_summary=true", GetDomesticScopedUsage)
			assert.EqualValues(t, 21, accountSelection.NetQuota)
			require.Len(t, accountSelection.ProjectSummary, 1)
			assert.EqualValues(t, 21, accountSelection.ProjectSummary[0].NetQuota)
			assert.Equal(t, options, accountSelection.Filters.Members)
			project := usage(4, from+"&member_id=3&model_name=model-a&token_id=21&task_id=task_Receipt", GetDomesticProjectUsage)
			assert.EqualValues(t, 30, project.ChargedQuota)
			assert.EqualValues(t, 9, project.RefundedQuota)
			require.Len(t, project.Items, 2)
			assert.Equal(t, options[1:], project.Filters.Members)
			assert.Equal(t, []model.DomesticUsageMemberChoice{{ID: 99, Name: ""}}, usage(5,
				"start_timestamp="+strconv.FormatInt(day+8, 10), GetDomesticScopedUsage).Filters.Members)

			export := get(4, from+"&member_id=3&model_name=model-a&token_id=21&task_id=task_Receipt", ExportDomesticProjectUsage)
			require.Equal(t, http.StatusOK, export.Code, export.Body.String())
			rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(export.Body.String(), "\ufeff"))).ReadAll()
			require.NoError(t, err)
			require.Len(t, rows, 3)
			assert.Equal(t, []string{"refund", "submit"}, []string{rows[1][1], rows[2][1]})
			assert.Equal(t, []string{"9", "30"}, []string{rows[1][8], rows[2][8]})
			assert.Empty(t, usage(1, from+"&member_id=3&token_id=22", GetDomesticAccountUsage).Items)
			assert.Empty(t, usage(1, from+"&member_id=3&request_id=service", GetDomesticAccountUsage).Items)
			assert.False(t, usage(1, from+"&member_id=3&request_id=recorded-error&include_recorded_error=true", GetDomesticAccountUsage).HasRecordedError)
			assert.True(t, usage(1, from+"&member_id=6&request_id=recorded-error&include_recorded_error=true", GetDomesticAccountUsage).HasRecordedError)
			member := usage(2, from+"&member_id=2", GetDomesticProjectUsage)
			assert.EqualValues(t, 7, member.NetQuota)
			assert.Nil(t, member.Filters.Members)
			assert.EqualValues(t, 87, usage(2, from, GetDomesticProjectUsage).NetQuota)
			memberExport := get(2, from, ExportDomesticProjectUsage)
			require.Equal(t, http.StatusOK, memberExport.Code)
			assert.Contains(t, memberExport.Body.String(), "Service")
			assert.NotContains(t, memberExport.Body.String(), "Departed")
			location, err := model.LocateDomesticUsage(mainDB, logDB, 2, "service", "")
			require.NoError(t, err)
			assert.Equal(t, &model.DomesticUsageLocation{AccountID: 1, ProjectID: 10}, location)
			assert.Empty(t, usage(2, from+"&member_id=3", GetDomesticProjectUsage).Items)
			assert.Equal(t, http.StatusNotFound, get(2, from+"&member_id=3", GetDomesticScopedUsage).Code)
			assert.Nil(t, usage(2, from, GetDomesticAccountUsage).Filters.Members)
			assert.Nil(t, usage(1, from+"&skip_filter_options=true", GetDomesticAccountUsage).Filters.Members)
			for _, invalid := range []string{"0", "-1", "wrong"} {
				assert.Equal(t, http.StatusBadRequest, get(1, "member_id="+invalid, GetDomesticAccountUsage).Code)
				assert.Equal(t, http.StatusBadRequest, get(1, "member_id="+invalid, ExportDomesticAccountUsage).Code)
			}
			key, err := model.IssueDomesticKey(mainDB, 1, 10, "Live project integration")
			require.NoError(t, err)
			assert.Equal(t, "project", key.Kind)
			_, err = model.IssueDomesticKey(mainDB, 5, 10, "Account admin")
			assert.ErrorIs(t, err, model.ErrDomesticProjectPermission)
			_, err = model.DisableDomesticKey(mainDB, 4, 10, key.ID)
			assert.ErrorIs(t, err, model.ErrDomesticProjectPermission)
			require.NoError(t, model.RemoveDomesticProjectMember(mainDB, 1, 10, 2))
			assert.Equal(t, http.StatusNotFound, get(2, from, GetDomesticProjectUsage).Code)
			assert.Equal(t, http.StatusNotFound, get(2, from, ExportDomesticProjectUsage).Code)
			location, err = model.LocateDomesticUsage(mainDB, logDB, 2, "service", "")
			require.NoError(t, err)
			assert.Nil(t, location)
			token := &model.Token{Id: key.ID, UserId: 1}
			managed, err := model.ValidateDomesticKeyAccess(mainDB, token)
			require.NoError(t, err)
			assert.True(t, managed)
			_, err = model.DisableDomesticKey(mainDB, 1, 10, key.ID)
			require.NoError(t, err)
			_, err = model.ValidateDomesticKeyAccess(mainDB, token)
			assert.ErrorIs(t, err, model.ErrTokenInvalid)
		})
	}
}
