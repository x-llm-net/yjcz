package controller

import (
	"encoding/csv"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticUsageTaskDatabaseMatrix(t *testing.T) {
	for _, tc := range []struct {
		kind, env string
		logType   common.DatabaseType
	}{
		{"sqlite", "", common.DatabaseTypeSQLite},
		{"mysql", "AUDIT_MYSQL_DSN", common.DatabaseTypeMySQL},
		{"postgres", "AUDIT_POSTGRES_DSN", common.DatabaseTypePostgreSQL},
		{"clickhouse", "AUDIT_CLICKHOUSE_DSN", common.DatabaseTypeClickHouse},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			dsn := os.Getenv(tc.env)
			if tc.env != "" && dsn == "" {
				t.Skip(tc.env + " is not configured")
			}
			logDB, isolatedDSN := newAuditTestDatabase(t, tc.kind, dsn)
			if tc.logType == common.DatabaseTypeSQLite {
				connection, err := logDB.DB()
				require.NoError(t, err)
				t.Cleanup(func() { _ = connection.Close() })
			}
			mainDB, mainType := logDB, tc.logType
			if tc.logType == common.DatabaseTypeClickHouse {
				mainDB, _ = newAuditTestDatabase(t, "sqlite", "")
				mainType = common.DatabaseTypeSQLite
				connection, err := mainDB.DB()
				require.NoError(t, err)
				t.Cleanup(func() { _ = connection.Close() })
			}
			useLogExportDatabases(t, mainDB, logDB, mainType, tc.logType)
			if tc.logType == common.DatabaseTypeClickHouse {
				previousMaster := common.IsMasterNode
				common.IsMasterNode = true
				t.Cleanup(func() { common.IsMasterNode = previousMaster })
				t.Setenv("LOG_SQL_DSN", isolatedDSN)
				require.NoError(t, model.InitLogDB())
				logDB = model.LOG_DB
				connection, err := logDB.DB()
				require.NoError(t, err)
				t.Cleanup(func() { _ = connection.Close() })
			} else {
				require.NoError(t, logDB.AutoMigrate(&model.Log{}))
			}
			require.NoError(t, mainDB.AutoMigrate(&model.DomesticAccount{}, &model.DomesticProject{}, &model.DomesticProjectKey{}))
			require.NoError(t, mainDB.Create(&model.DomesticAccount{ID: 2, OwnerUserID: 1, Kind: "personal"}).Error)
			require.NoError(t, mainDB.Create(&model.DomesticProject{ID: 3, AccountID: 2, Name: "demo"}).Error)
			require.NoError(t, mainDB.Create(&model.DomesticProjectKey{ProjectID: 3, TokenID: 4}).Error)
			now := common.GetTimestamp()
			for _, entry := range []model.Log{
				{CreatedAt: now + 1, UserId: 1, TokenId: 4, TokenName: "metered", ModelName: "billed-model", Type: model.LogTypeConsume, Quota: 9, RequestId: "charge", Other: `{"is_task":true,"task_id":"task_B"}`},
				{CreatedAt: now + 2, UserId: 1, TokenId: 4, Type: model.LogTypeRefund, Quota: 3, RequestId: "refund", Other: `{ "is_task":true, "ta\u0073k_id" : "task_\u0042" }`},
				{CreatedAt: now + 3, UserId: 1, TokenId: 4, Type: model.LogTypeConsume, Quota: 40, RequestId: "case", Other: `{"is_task":true,"task_id":"task_b"}`},
				{CreatedAt: now + 4, UserId: 1, TokenId: 4, Type: model.LogTypeConsume, Quota: 40, RequestId: "malformed", Other: `{"task_id":"task_B"`},
				{CreatedAt: now + 5, UserId: 2, TokenId: 4, Type: model.LogTypeConsume, Quota: 40, RequestId: "other-user", Other: `{"is_task":true,"task_id":"task_B"}`},
			} {
				require.NoError(t, logDB.Create(&entry).Error)
			}
			q := model.DomesticUsageQuery{TaskID: "task_B", Page: 1, PageSize: 20}
			page, err := model.GetDomesticUsage(mainDB, logDB, 1, 0, q)
			require.NoError(t, err)
			assert.EqualValues(t, 6, page.NetQuota)
			require.Len(t, page.Items, 2)
			assert.Equal(t, "refund", page.Items[0].RequestID)
			assert.Equal(t, "charge", page.Items[1].RequestID)
			assert.Equal(t, []model.DomesticUsageKeyChoice{{ID: 4, Name: "metered"}}, page.Filters.Keys)
			assert.Equal(t, []string{"billed-model"}, page.Filters.Models)
			for _, filter := range []string{"task_id=task_B", "request_id=charge"} {
				readUsage := func(query string) model.DomesticUsagePage {
					recorder := httptest.NewRecorder()
					c, _ := gin.CreateTestContext(recorder)
					c.Set("id", 1)
					c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage?"+query, nil)
					GetDomesticAccountUsage(c)
					require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
					var response struct {
						Success bool                    `json:"success"`
						Data    model.DomesticUsagePage `json:"data"`
					}
					require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
					require.True(t, response.Success)
					return response.Data
				}
				defaultPage := readUsage(filter)
				compactPage := readUsage(filter + "&skip_filter_options=true")
				assert.Equal(t, page.Filters, defaultPage.Filters)
				assert.Equal(t, model.DomesticUsageFilters{Keys: []model.DomesticUsageKeyChoice{}, Models: []string{}}, compactPage.Filters)
				compactPage.Filters = defaultPage.Filters
				assert.Equal(t, defaultPage, compactPage)
			}
			var exported []model.DomesticUsageItem
			require.NoError(t, model.StreamDomesticScopedUsage(mainDB, logDB, 1, 0, q, func(item model.DomesticUsageItem) error {
				exported = append(exported, item)
				return nil
			}))
			assert.Equal(t, page.Items, exported)
		})
	}
}

func TestDomesticUsageCSVDisplayAtExport(t *testing.T) {
	db, _ := newAuditTestDatabase(t, "sqlite", "")
	useLogExportDatabases(t, db, db, common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&model.DomesticAccount{}, &model.DomesticProject{}, &model.DomesticProjectKey{}, &model.Log{}))
	require.NoError(t, db.Create(&model.DomesticAccount{ID: 2, OwnerUserID: 1, Kind: "personal"}).Error)
	require.NoError(t, db.Create(&model.DomesticProject{ID: 3, AccountID: 2, Name: "demo"}).Error)
	require.NoError(t, db.Create(&model.DomesticProjectKey{ProjectID: 3, TokenID: 4}).Error)
	require.NoError(t, db.Create(&[]model.Log{
		{CreatedAt: 2, UserId: 1, TokenId: 4, Type: model.LogTypeConsume, Quota: 2, RequestId: "req_%", Other: `{"is_task":true,"task_id":"task_A"}`},
		{CreatedAt: 1, UserId: 1, TokenId: 4, Type: model.LogTypeRefund, Quota: 1, RequestId: "REQ_%", Other: `{"is_task":true,"task_id":"task_A"}`},
	}).Error)
	settings := operation_setting.GetGeneralSetting()
	previous, quotaUnit, rate := *settings, common.QuotaPerUnit, operation_setting.USDExchangeRate
	t.Cleanup(func() { *settings, common.QuotaPerUnit, operation_setting.USDExchangeRate = previous, quotaUnit, rate })
	for _, tc := range []struct {
		mode, symbol         string
		quotaPerUSD, rate    float64
		unit, charge, refund string
	}{
		{"USD", "", 500000, 7.3, "USD", "0.000004", "0.000002"},
		{"CNY", "", 500000, 7.3, "CNY", "0.0000292", "0.0000146"},
		{"CUSTOM", "=unit", 500000, 0.0000001, "'=unit", "0.0000000000004", "0.0000000000002"},
		{"TOKENS", "", 500000, 7.3, "QUOTA", "2", "1"},
		{"USD", "", 3, 7.3, "USD", "0.666666666666666666666667", "0.333333333333333333333333"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			settings.QuotaDisplayType, settings.CustomCurrencySymbol, settings.CustomCurrencyExchangeRate = tc.mode, tc.symbol, tc.rate
			common.QuotaPerUnit, operation_setting.USDExchangeRate = tc.quotaPerUSD, tc.rate
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage/export", nil)
			ctx.Set("id", 1)
			ExportDomesticAccountUsage(ctx)
			require.Equal(t, http.StatusOK, recorder.Code)
			rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(recorder.Body.String(), "\ufeff"))).ReadAll()
			require.NoError(t, err)
			require.Len(t, rows, 3)
			assert.Equal(t, []string{"display_amount_at_export", "display_unit_at_export", "task_id"}, rows[0][12:])
			assert.Equal(t, []string{"charge", "2"}, rows[1][7:9])
			assert.Equal(t, []string{"refund", "1"}, rows[2][7:9])
			assert.Equal(t, []string{tc.charge, tc.unit, "task_A"}, rows[1][12:])
			assert.Equal(t, []string{tc.refund, tc.unit, "task_A"}, rows[2][12:])
		})
	}

	t.Run("request ID applies to both usage and export", func(t *testing.T) {
		for _, tc := range []struct {
			requestID string
			status    int
		}{
			{requestID: "req_%", status: http.StatusOK},
			{requestID: strings.Repeat("汉", 22), status: http.StatusBadRequest},
			{requestID: "req\x00", status: http.StatusBadRequest},
			{requestID: "req\xff", status: http.StatusBadRequest},
		} {
			query := "?request_id=" + url.QueryEscape(tc.requestID)
			usage := httptest.NewRecorder()
			usageContext, _ := gin.CreateTestContext(usage)
			usageContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage"+query, nil)
			usageContext.Set("id", 1)
			GetDomesticAccountUsage(usageContext)
			require.Equal(t, tc.status, usage.Code)
			export := httptest.NewRecorder()
			exportContext, _ := gin.CreateTestContext(export)
			exportContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage/export"+query, nil)
			exportContext.Set("id", 1)
			ExportDomesticAccountUsage(exportContext)
			require.Equal(t, tc.status, export.Code)
			if tc.status != http.StatusOK {
				continue
			}
			var response struct {
				Data model.DomesticUsagePage `json:"data"`
			}
			require.NoError(t, common.Unmarshal(usage.Body.Bytes(), &response))
			assert.EqualValues(t, 1, response.Data.Total)
			assert.EqualValues(t, 2, response.Data.NetQuota)
			require.Len(t, response.Data.Items, 1)
			assert.Equal(t, tc.requestID, response.Data.Items[0].RequestID)
			rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(export.Body.String(), "\ufeff"))).ReadAll()
			require.NoError(t, err)
			require.Len(t, rows, 2)
			assert.Equal(t, response.Data.Items[0].RequestID, rows[1][1])
		}
	})

	t.Run("task ID links separate request IDs in usage and export", func(t *testing.T) {
		usage := httptest.NewRecorder()
		usageContext, _ := gin.CreateTestContext(usage)
		usageContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage?task_id=task_A", nil)
		usageContext.Set("id", 1)
		GetDomesticAccountUsage(usageContext)
		require.Equal(t, http.StatusOK, usage.Code)
		var response struct {
			Data model.DomesticUsagePage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(usage.Body.Bytes(), &response))
		require.Len(t, response.Data.Items, 2)
		assert.EqualValues(t, 2, response.Data.Total)
		assert.EqualValues(t, 1, response.Data.NetQuota)
		assert.Equal(t, "task_A", response.Data.Items[0].TaskID)
		assert.Equal(t, "task_A", response.Data.Items[1].TaskID)
		assert.NotEqual(t, response.Data.Items[0].RequestID, response.Data.Items[1].RequestID)

		export := httptest.NewRecorder()
		exportContext, _ := gin.CreateTestContext(export)
		exportContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/usage/export?task_id=task_A", nil)
		exportContext.Set("id", 1)
		ExportDomesticAccountUsage(exportContext)
		require.Equal(t, http.StatusOK, export.Code)
		rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(export.Body.String(), "\ufeff"))).ReadAll()
		require.NoError(t, err)
		require.Len(t, rows, 3)
		for index, item := range response.Data.Items {
			assert.Equal(t, item.RequestID, rows[index+1][1])
			assert.Equal(t, item.TaskID, rows[index+1][14])
		}
	})
}
