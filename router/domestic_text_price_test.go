package router

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestDomesticProjectKeyRequiresPublishableTextPricing(t *testing.T) {
	h := newRelayHarness(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Model{}, &model.Vendor{}))
	require.NoError(t, model.MigrateDomesticWorkspace(model.DB))
	require.NoError(t, model.MigrateDomesticKeys(model.DB))
	require.NoError(t, model.MigrateDomesticDiscounts(model.DB))
	const name = "deepseek-chat"
	all := config.GlobalConfig.ExportAllConfigs()
	const modeKey = "billing_setting.billing_mode"
	const exprKey = "billing_setting.billing_expr"
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{modeKey: all[modeKey], exprKey: all[exprKey]}))
		model.InvalidatePricingCache()
	})
	setPrice := func(expression string) {
		t.Helper()
		mode, err := common.Marshal(map[string]string{name: "tiered_expr"})
		require.NoError(t, err)
		expr, err := common.Marshal(map[string]string{name: expression})
		require.NoError(t, err)
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{modeKey: string(mode), exprKey: string(expr)}))
		model.InvalidatePricingCache()
	}
	setPrice(`header("X-Internal-Route") == "private" ? tier("a", p*2+c*3) : tier("b", p*4+c*6)`)
	channel := h.newChannel(constant.ChannelTypeOpenAI, "fixture")
	channel.Models = name
	h.install(t, channel)
	model.InvalidatePricingCache()
	workspace, err := model.GetDomesticWorkspace(model.DB, h.userID)
	require.NoError(t, err)
	key, err := model.IssueDomesticKey(model.DB, h.userID, workspace.Projects[0].ID, "test key")
	require.NoError(t, err)

	readCatalog := func() gjson.Result {
		t.Helper()
		catalog := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(catalog)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
		controller.GetDomesticCatalog(c)
		require.Equal(t, http.StatusOK, catalog.Code, catalog.Body.String())
		return gjson.Get(catalog.Body.String(), `data.#(model_name=="deepseek-chat")`)
	}
	makeRequest := func(method, path, body string) (int, string) {
		t.Helper()
		request, err := http.NewRequest(method, h.gateway.URL+path, strings.NewReader(body))
		require.NoError(t, err)
		request.Header.Set("Authorization", "Bearer "+key.Key)
		request.Header.Set("Content-Type", "application/json")
		response, err := h.gateway.Client().Do(request)
		require.NoError(t, err)
		defer response.Body.Close()
		reply, err := io.ReadAll(response.Body)
		require.NoError(t, err)
		h.waitIdle(t)
		return response.StatusCode, string(reply)
	}

	catalogModel := readCatalog()
	require.True(t, catalogModel.Exists())
	require.False(t, catalogModel.Get("pricing_available").Bool())
	status, models := makeRequest(http.MethodGet, "/v1/models", "")
	require.Equal(t, http.StatusOK, status)
	require.False(t, gjson.Get(models, `data.#(id=="deepseek-chat")`).Exists())
	status, _ = makeRequest(http.MethodGet, "/v1/models/"+name, "")
	require.Equal(t, http.StatusNotFound, status)

	before, err := model.GetUserQuota(h.userID, true)
	require.NoError(t, err)
	chatBody := strings.ReplaceAll(relayTestBody, relayTestModel, name)
	status, reply := makeRequest(http.MethodPost, "/v1/chat/completions", chatBody)
	require.Equal(t, http.StatusServiceUnavailable, status, reply)
	require.Equal(t, "model_price_error", gjson.Get(reply, "error.code").String())
	require.Empty(t, h.upstream.captured())
	after, err := model.GetUserQuota(h.userID, true)
	require.NoError(t, err)
	require.Equal(t, before, after)
	var charges int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("type = ? AND token_id = ?", model.LogTypeConsume, key.ID).Count(&charges).Error)
	require.Zero(t, charges)

	legacy := h.post(t, "/v1/chat/completions", chatBody)
	require.Equal(t, http.StatusOK, legacy.status, legacy.body)
	require.Len(t, h.upstream.captured(), 1)

	setPrice(`tier("office hours", p*4+c*6)`)
	catalogModel = readCatalog()
	require.True(t, catalogModel.Get("pricing_available").Bool())
	require.NotContains(t, catalogModel.Get("billing_expr").String(), "office hours")
	status, models = makeRequest(http.MethodGet, "/v1/models", "")
	require.Equal(t, http.StatusOK, status)
	require.True(t, gjson.Get(models, `data.#(id=="deepseek-chat")`).Exists())
	require.NoError(t, model.SetDomesticModelDiscount(model.DB, workspace.Account.ID, name, 8000))
	before, err = model.GetUserQuota(h.userID, true)
	require.NoError(t, err)
	status, reply = makeRequest(http.MethodPost, "/v1/chat/completions", chatBody)
	require.Equal(t, http.StatusOK, status, reply)
	require.Len(t, h.upstream.captured(), 2)
	after, err = model.GetUserQuota(h.userID, true)
	require.NoError(t, err)
	wantCharge := common.QuotaRound(float64(1000*4+2000*6) / 1_000_000 * common.QuotaPerUnit * .8)
	require.Positive(t, wantCharge)
	require.Equal(t, wantCharge, before-after)
	var log model.Log
	require.NoError(t, model.LOG_DB.Where("type = ? AND token_id = ?", model.LogTypeConsume, key.ID).First(&log).Error)
	require.Equal(t, wantCharge, log.Quota)
}
