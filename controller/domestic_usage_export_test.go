package controller

import (
	"encoding/csv"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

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
		{CreatedAt: 2, UserId: 1, TokenId: 4, Type: model.LogTypeConsume, Quota: 2},
		{CreatedAt: 1, UserId: 1, TokenId: 4, Type: model.LogTypeRefund, Quota: 1},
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
			assert.Equal(t, []string{"display_amount_at_export", "display_unit_at_export"}, rows[0][12:])
			assert.Equal(t, []string{"charge", "2"}, rows[1][7:9])
			assert.Equal(t, []string{"refund", "1"}, rows[2][7:9])
			assert.Equal(t, []string{tc.charge, tc.unit}, rows[1][12:])
			assert.Equal(t, []string{tc.refund, tc.unit}, rows[2][12:])
		})
	}
}
