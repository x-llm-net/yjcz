package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticCatalogMatchesCustomerProjectGroups(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	originalGroups := setting.UserUsableGroups2JSONString()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalGroups))
		model.InvalidatePricingCache()
	})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))

	const shared, exclusive = "deepseek-chat", "qwen-vip-only"
	withTieredBillingConfig(t, map[string]string{shared: "tiered_expr", exclusive: "tiered_expr"}, map[string]string{shared: "p + c", exclusive: "p + c"})
	for _, fixture := range []struct {
		group, name, path string
	}{
		{"default", shared, "/v1/chat/completions"},
		{"vip", shared, "/v1/responses"},
		{"vip", exclusive, "/v1/responses"},
	} {
		row := model.Channel{Type: constant.ChannelTypeAdvancedCustom, Group: fixture.group, Models: fixture.name, Status: common.ChannelStatusEnabled}
		row.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: []dto.AdvancedCustomRoute{{IncomingPath: fixture.path, UpstreamPath: fixture.path}},
		}})
		require.NoError(t, db.Create(&row).Error)
		require.NoError(t, db.Create(&model.Ability{Group: fixture.group, Model: fixture.name, ChannelId: row.Id, Enabled: true}).Error)
	}
	model.InvalidatePricingCache()

	for _, tc := range []struct {
		name, group string
		role        int
		want        map[string][]constant.EndpointType
	}{
		{"visitor", "", 0, map[string][]constant.EndpointType{shared: {constant.EndpointTypeOpenAI}}},
		{"new account", "default", common.RoleCommonUser, map[string][]constant.EndpointType{shared: {constant.EndpointTypeOpenAI}}},
		{"VIP customer", "vip", common.RoleCommonUser, map[string][]constant.EndpointType{shared: {constant.EndpointTypeOpenAIResponse}, exclusive: {constant.EndpointTypeOpenAIResponse}}},
		{"discount operator", "default", common.RoleRootUser, map[string][]constant.EndpointType{shared: {constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse}, exclusive: {constant.EndpointTypeOpenAIResponse}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
			c.Set("role", tc.role)
			common.SetContextKey(c, constant.ContextKeyUserGroup, tc.group)
			GetDomesticCatalog(c)
			require.Equal(t, http.StatusOK, recorder.Code)
			var payload struct {
				Data []domesticCatalogModel `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			require.Len(t, payload.Data, len(tc.want))
			for _, row := range payload.Data {
				assert.ElementsMatch(t, tc.want[row.ModelName], row.SupportedEndpointTypes, row.ModelName)
			}
			if tc.role != common.RoleCommonUser {
				return
			}
			keyRecorder := httptest.NewRecorder()
			keyContext, _ := gin.CreateTestContext(keyRecorder)
			keyContext.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
			common.SetContextKey(keyContext, constant.ContextKeyDomesticProjectKey, true)
			common.SetContextKey(keyContext, constant.ContextKeyUserGroup, tc.group)
			ListModels(keyContext, constant.ChannelTypeOpenAI)
			models := decodeListModelsPayload(t, keyRecorder).Data
			require.Len(t, models, len(tc.want))
			for _, row := range models {
				assert.ElementsMatch(t, tc.want[row.Id], row.SupportedEndpointTypes, row.Id)
			}
		})
	}
}

func TestDomesticModelDiscoveryScopesProtocolsToUsableChannels(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	t.Cleanup(model.InvalidatePricingCache)
	const name = "deepseek-chat"
	withTieredBillingConfig(t, map[string]string{name: "tiered_expr"}, map[string]string{name: "p + c"})
	for _, channel := range []struct {
		group string
		path  string
	}{
		{"project", "/v1/chat/completions"},
		{"unlisted", "/v1/responses"},
	} {
		row := model.Channel{Type: constant.ChannelTypeAdvancedCustom, Group: channel.group, Models: name, Status: common.ChannelStatusEnabled}
		row.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: []dto.AdvancedCustomRoute{{IncomingPath: channel.path, UpstreamPath: channel.path}},
		}})
		require.NoError(t, db.Create(&row).Error)
		require.NoError(t, db.Create(&model.Ability{Group: channel.group, Model: name, ChannelId: row.Id, Enabled: true}).Error)
	}
	metadata := model.Model{ModelName: name, Status: 1, Endpoints: `{"anthropic":"/v1/messages"}`}
	require.NoError(t, db.Create(&metadata).Error)
	model.InvalidatePricingCache()
	assert.ElementsMatch(t, []constant.EndpointType{constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse, constant.EndpointTypeAnthropic},
		pricingByModelName(model.GetPricing())[name].SupportedEndpointTypes)

	for group, endpoint := range map[string]constant.EndpointType{"project": constant.EndpointTypeOpenAI, "unlisted": constant.EndpointTypeOpenAIResponse} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
		common.SetContextKey(c, constant.ContextKeyUserGroup, group)
		ListModels(c, constant.ChannelTypeOpenAI)
		models := decodeListModelsPayload(t, recorder).Data
		require.Len(t, models, 1)
		assert.Equal(t, name, models[0].Id)
		assert.Equal(t, []constant.EndpointType{endpoint}, models[0].SupportedEndpointTypes)
	}
}

func TestDomesticDiscoveryUsesTheLocalRoutingSnapshot(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	previousCacheMode := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	t.Cleanup(func() {
		common.MemoryCacheEnabled = previousCacheMode
		model.InvalidatePricingCache()
	})
	model.InitChannelCache()
	const name = "deepseek-chat"
	withTieredBillingConfig(t, map[string]string{name: "tiered_expr"}, map[string]string{name: "p + c"})
	channel := model.Channel{Type: constant.ChannelTypeAdvancedCustom, Group: "default", Models: name, Status: common.ChannelStatusEnabled}
	channel.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
		Routes: []dto.AdvancedCustomRoute{{IncomingPath: "/v1/chat/completions", UpstreamPath: "/v1/chat/completions"}},
	}})
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "default", Model: name, ChannelId: channel.Id, Enabled: true}).Error)
	model.InvalidatePricingCache()
	require.Contains(t, pricingByModelName(model.GetPricing()), name)

	assertEndpoints := func(expected ...constant.EndpointType) {
		t.Helper()
		catalogRecorder := httptest.NewRecorder()
		catalogContext, _ := gin.CreateTestContext(catalogRecorder)
		catalogContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
		GetDomesticCatalog(catalogContext)
		require.Equal(t, http.StatusOK, catalogRecorder.Code)
		var catalog struct {
			Data []domesticCatalogModel `json:"data"`
		}
		require.NoError(t, common.Unmarshal(catalogRecorder.Body.Bytes(), &catalog))

		modelRecorder := httptest.NewRecorder()
		modelContext, _ := gin.CreateTestContext(modelRecorder)
		modelContext.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		common.SetContextKey(modelContext, constant.ContextKeyDomesticProjectKey, true)
		common.SetContextKey(modelContext, constant.ContextKeyUserGroup, "default")
		ListModels(modelContext, constant.ChannelTypeOpenAI)
		models := decodeListModelsPayload(t, modelRecorder).Data

		detailRecorder := httptest.NewRecorder()
		detailContext, _ := gin.CreateTestContext(detailRecorder)
		detailContext.Request = httptest.NewRequest(http.MethodGet, "/v1/models/"+name, nil)
		detailContext.Params = gin.Params{{Key: "model", Value: name}}
		common.SetContextKey(detailContext, constant.ContextKeyDomesticProjectKey, true)
		common.SetContextKey(detailContext, constant.ContextKeyUserGroup, "default")
		RetrieveModel(detailContext, constant.ChannelTypeOpenAI)
		if len(expected) == 0 {
			assert.Empty(t, catalog.Data)
			assert.Empty(t, models)
			assert.Equal(t, http.StatusNotFound, detailRecorder.Code)
			return
		}
		require.Len(t, catalog.Data, 1)
		assert.Equal(t, name, catalog.Data[0].ModelName)
		assert.Equal(t, expected, catalog.Data[0].SupportedEndpointTypes)
		require.Len(t, models, 1)
		assert.Equal(t, name, models[0].Id)
		assert.Equal(t, expected, models[0].SupportedEndpointTypes)
		require.Equal(t, http.StatusOK, detailRecorder.Code)
		var detail dto.OpenAIModels
		require.NoError(t, common.Unmarshal(detailRecorder.Body.Bytes(), &detail))
		assert.Equal(t, models[0], detail)
	}

	assertEndpoints()
	model.InitChannelCache()
	assertEndpoints(constant.EndpointTypeOpenAI)

	// A write from another node can change the configured protocol before
	// this node's local relay switches to that protocol.
	channel.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
		Routes: []dto.AdvancedCustomRoute{{IncomingPath: "/v1/responses", UpstreamPath: "/v1/responses"}},
	}})
	require.NoError(t, db.Model(&channel).Update("settings", channel.OtherSettings).Error)
	model.InvalidatePricingCache()
	assertEndpoints(constant.EndpointTypeOpenAI)
	model.InitChannelCache()
	assertEndpoints(constant.EndpointTypeOpenAIResponse)

	foreignMapping := `{"deepseek-chat":"private-route","private-route":"gpt-4o"}`
	require.NoError(t, db.Model(&channel).Update("model_mapping", foreignMapping).Error)
	model.InvalidatePricingCache()
	assertEndpoints(constant.EndpointTypeOpenAIResponse)
	model.InitChannelCache()
	assertEndpoints()

	opaqueMapping := `{"deepseek-chat":"ep-test-default"}`
	fallback := model.Channel{Type: constant.ChannelTypeOpenAI, Group: "default", Models: name, Status: common.ChannelStatusEnabled, ModelMapping: &opaqueMapping}
	require.NoError(t, db.Create(&fallback).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "default", Model: name, ChannelId: fallback.Id, Enabled: true}).Error)
	model.InitChannelCache()
	assertEndpoints(constant.EndpointTypeOpenAI)
}

func TestDomesticCatalogAdvertisesCallableGeminiActions(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	t.Cleanup(model.InvalidatePricingCache)
	const geminiPrefix = "/v1beta/models/"
	const literalModel = "deepseek-ai/deepseek-chat-literal"
	const wildcardModel = "deepseek-ai/deepseek-chat-wildcard"
	const streamModel = "deepseek-ai/deepseek-chat-stream"
	const mixedModel = "deepseek-ai/deepseek-chat-mixed"
	const nativeModel = "deepseek-ai/deepseek-chat-native"
	const literalColonModel = "deepseek-chat:custom"
	const nativeColonModel = "deepseek-chat:native"
	for _, fixture := range []struct {
		modelName  string
		geminiPath string
	}{
		{literalModel, geminiPrefix + literalModel + ":generateContent"},
		{wildcardModel, geminiPrefix + "{model}:generateContent"},
		{streamModel, geminiPrefix + streamModel + ":streamGenerateContent"},
		{mixedModel, geminiPrefix + mixedModel + ":generateContent"},
		{mixedModel, geminiPrefix + mixedModel + ":streamGenerateContent"},
		{nativeModel, ""},
		{literalColonModel, geminiPrefix + literalColonModel + ":generateContent"},
		{nativeColonModel, ""},
	} {
		channel := model.Channel{Type: constant.ChannelTypeGemini, Group: "default", Models: fixture.modelName, Status: common.ChannelStatusEnabled}
		if fixture.geminiPath != "" {
			channel.Type = constant.ChannelTypeAdvancedCustom
			channel.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
				Routes: []dto.AdvancedCustomRoute{
					{IncomingPath: fixture.geminiPath, UpstreamPath: fixture.geminiPath},
					{IncomingPath: "/v1/chat/completions", UpstreamPath: "/v1/chat/completions"},
				},
			}})
		}
		require.NoError(t, db.Create(&channel).Error)
		require.NoError(t, db.Create(&model.Ability{Group: channel.Group, Model: fixture.modelName, ChannelId: channel.Id, Enabled: true}).Error)
	}
	model.InvalidatePricingCache()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
	GetDomesticCatalog(c)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Data []struct {
			ModelName              string                  `json:"model_name"`
			SupportedEndpointTypes []constant.EndpointType `json:"supported_endpoint_types"`
			GeminiStreamOnly       *bool                   `json:"gemini_stream_only"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.Len(t, response.Data, 7)
	for _, item := range response.Data {
		assert.Contains(t, item.SupportedEndpointTypes, constant.EndpointTypeOpenAI, item.ModelName)
		switch item.ModelName {
		case wildcardModel, literalColonModel, nativeColonModel:
			assert.NotContains(t, item.SupportedEndpointTypes, constant.EndpointTypeGemini, item.ModelName)
		default:
			assert.Contains(t, item.SupportedEndpointTypes, constant.EndpointTypeGemini, item.ModelName)
		}
		if item.ModelName == streamModel {
			require.NotNil(t, item.GeminiStreamOnly, item.ModelName)
			assert.True(t, *item.GeminiStreamOnly, item.ModelName)
		} else {
			assert.Nil(t, item.GeminiStreamOnly, item.ModelName)
		}
	}
}

func TestDomesticMediaDiscoveryKeepsNewAPIRelayAndBoundTaskProtocols(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	t.Cleanup(model.InvalidatePricingCache)
	const name = "MiniMax-H3"
	withTieredBillingConfig(t, map[string]string{name: "tiered_expr"}, map[string]string{name: "p + c"})
	channel := model.Channel{Type: constant.ChannelTypeNewAPI, Group: "default", Models: name, Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{TaskExtendPluginKeys: []string{"hailuo"}})
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "default", Model: name, ChannelId: channel.Id, Enabled: true}).Error)
	model.InvalidatePricingCache()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
	common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
	ListModels(c, constant.ChannelTypeOpenAI)
	models := decodeListModelsPayload(t, recorder).Data
	require.Len(t, models, 1)
	assert.Equal(t, name, models[0].Id)
	assert.Contains(t, models[0].SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
	assert.Contains(t, models[0].SupportedEndpointTypes, constant.EndpointTypeOpenAI)
	assert.Contains(t, models[0].SupportedEndpointTypes, constant.EndpointTypeOpenAIResponseCompact)
}

func TestDomesticMediaAliasUsesEligibleChannelPrices(t *testing.T) {
	withSelfUseModeDisabled(t)
	db := setupModelListControllerTestDB(t)
	originalGroups := setting.UserUsableGroups2JSONString()
	t.Cleanup(func() { require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalGroups)) })
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	const alias, source = "MiniMax-Hailuo-promo", "MiniMax-H3"
	const standardPrice = `u("seconds") * 0.01`
	const overridePrice = `u("seconds") * 0.04`
	const otherPrice = `u("seconds") * 0.07`
	withTieredBillingConfig(t, map[string]string{source: "tiered_expr"}, map[string]string{source: standardPrice})

	addChannel := func(group, target string) {
		t.Helper()
		data, err := common.Marshal(map[string]string{alias: target})
		require.NoError(t, err)
		mapping := string(data)
		row := model.Channel{Type: constant.ChannelTypeMiniMax, Group: group, Models: alias, Status: common.ChannelStatusEnabled, ModelMapping: &mapping}
		require.NoError(t, db.Create(&row).Error)
		require.NoError(t, db.Create(&model.Ability{Group: group, Model: alias, ChannelId: row.Id, Enabled: true}).Error)
		model.InitChannelCache()
	}
	addChannel("default", source)

	readCatalog := func() domesticCatalogModel {
		t.Helper()
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
		GetDomesticCatalog(c)
		require.Equal(t, http.StatusOK, recorder.Code)
		var response struct {
			Success bool                   `json:"success"`
			Data    []domesticCatalogModel `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.True(t, response.Success)
		require.Len(t, response.Data, 1)
		require.Equal(t, alias, response.Data[0].ModelName)
		return response.Data[0]
	}
	modelsFor := func(limit map[string]bool) []dto.OpenAIModels {
		t.Helper()
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(c, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(c, constant.ContextKeyTokenModelLimit, limit)
		ListModels(c, constant.ChannelTypeOpenAI)
		return decodeListModelsPayload(t, recorder).Data
	}

	initial := readCatalog()
	require.True(t, initial.PricingAvailable)
	assert.Equal(t, []domesticMediaRate{{Kind: "output_video", USDPerUnit: 0.01}}, initial.MediaPrices)
	quoteContext, _ := gin.CreateTestContext(httptest.NewRecorder())
	quoteContext.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", nil)
	common.SetContextKey(quoteContext, constant.ContextKeyDomesticProjectKey, true)
	common.SetContextKey(quoteContext, constant.ContextKeyUserGroup, "default")
	require.Nil(t, checkDomesticMediaQuote(quoteContext, alias, constant.EndpointTypeOpenAIVideo))
	listed := modelsFor(map[string]bool{alias: true})
	require.Len(t, listed, 1)
	assert.Equal(t, alias, listed[0].Id)
	assert.Contains(t, listed[0].SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
	assert.Empty(t, modelsFor(map[string]bool{source: true}))

	overrides, err := common.Marshal(map[string]string{"hailuo::" + source: overridePrice})
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{"billing_setting.plugin_billing_expr": string(overrides)}))
	updated := readCatalog()
	require.True(t, updated.PricingAvailable)
	assert.Equal(t, []domesticMediaRate{{Kind: "output_video", USDPerUnit: 0.04}}, updated.MediaPrices)

	// The selected plugin still owns the alias by its enabled native mapping.
	// On another eligible channel the same plugin can use a different upstream
	// model identifier, with a different operator-supplied price.
	const mappedEndpoint = "local-endpoint"
	const foreignModel = "gpt-4o"
	overrides, err = common.Marshal(map[string]string{
		"hailuo::" + source:         overridePrice,
		"hailuo::" + mappedEndpoint: otherPrice,
		"hailuo::" + foreignModel:   otherPrice,
	})
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{"billing_setting.plugin_billing_expr": string(overrides)}))
	addChannel("default", foreignModel)
	assert.Equal(t, updated.MediaPrices, readCatalog().MediaPrices)
	addChannel("unlisted-catalog-group", mappedEndpoint)
	assert.Equal(t, updated.MediaPrices, readCatalog().MediaPrices)
	require.Nil(t, checkDomesticMediaQuote(quoteContext, alias, constant.EndpointTypeOpenAIVideo))
	addChannel("vip", mappedEndpoint)
	sharedQuote := readCatalog()
	assert.False(t, sharedQuote.PricingAvailable)
	assert.Empty(t, sharedQuote.MediaPrices)
	assert.Contains(t, sharedQuote.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
	require.NotNil(t, checkDomesticMediaQuote(quoteContext, alias, constant.EndpointTypeOpenAIVideo))
	addChannel("default", mappedEndpoint)
	conflicting := readCatalog()
	assert.False(t, conflicting.PricingAvailable)
	assert.Empty(t, conflicting.MediaPrices)
	assert.Contains(t, conflicting.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
	require.Len(t, modelsFor(map[string]bool{alias: true}), 1)
	for _, endpoint := range []constant.EndpointType{constant.EndpointTypeOpenAIVideo, ""} {
		apiErr := checkDomesticMediaQuote(quoteContext, alias, endpoint)
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusServiceUnavailable, apiErr.StatusCode)
		assert.Equal(t, types.ErrorCodeModelPriceError, apiErr.GetErrorCode())
	}
	common.SetContextKey(quoteContext, constant.ContextKeyDomesticProjectKey, false)
	require.Nil(t, checkDomesticMediaQuote(quoteContext, alias, constant.EndpointTypeOpenAIVideo))
	common.SetContextKey(quoteContext, constant.ContextKeyDomesticProjectKey, true)
	overrides, err = common.Marshal(map[string]string{
		"hailuo::" + source:         overridePrice,
		"hailuo::" + mappedEndpoint: overridePrice,
	})
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{"billing_setting.plugin_billing_expr": string(overrides)}))
	assert.Equal(t, updated.MediaPrices, readCatalog().MediaPrices)
	require.Nil(t, checkDomesticMediaQuote(quoteContext, alias, constant.EndpointTypeOpenAIVideo))
}
