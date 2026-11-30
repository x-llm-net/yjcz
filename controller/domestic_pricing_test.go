package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticCatalogResponseExcludesPrivateRouting(t *testing.T) {
	price := model.Pricing{
		ModelName: "Qwen/Qwen3-Max", Description: "private vendor", Tags: "private tag", OwnerBy: "private owner", VendorID: 1634,
		EnableGroup: []string{"private VIP"}, QuotaType: 1, ModelPrice: 0,
		SupportedEndpointTypes: []constant.EndpointType{constant.EndpointTypeOpenAI, "private-plugin"},
	}
	item, ok := domesticPublicModel(price)
	require.True(t, ok)
	body, err := common.Marshal(item)
	require.NoError(t, err)
	assert.JSONEq(t, `{"model_name":"Qwen/Qwen3-Max","family":"qwen","supported_endpoint_types":["openai"],"input_modalities":["text"],"pricing_available":true,"quota_type":1,"model_price":0}`, string(body))

	price.BillingPluginVariants = []model.PricingPluginVariant{{PluginKey: "private plugin", PluginName: "private channel", BillingExpr: `tier("private price",fixed(10))`}}
	item, ok = domesticPublicModel(price)
	require.True(t, ok)
	body, err = common.Marshal(item)
	require.NoError(t, err)
	assert.JSONEq(t, `{"model_name":"Qwen/Qwen3-Max","family":"qwen","supported_endpoint_types":["openai"],"input_modalities":["text"],"pricing_available":false}`, string(body))
	for _, name := range []string{"openai/gpt-4o", "private-vendor/qwen3-max", "qwen/internal/qwen3-max"} {
		price.ModelName = name
		_, ok = domesticPublicModel(price)
		assert.False(t, ok, name)
	}
}

func TestDomesticCatalogInputModalitiesFollowPublicTextProtocols(t *testing.T) {
	for _, endpoints := range [][]constant.EndpointType{
		{constant.EndpointTypeOpenAIResponse},
		{constant.EndpointTypeOpenAIResponseCompact},
		{constant.EndpointTypeAnthropic},
		{constant.EndpointTypeGemini, constant.EndpointTypeOpenAI, constant.EndpointTypeImageGeneration},
	} {
		item, listed := domesticPublicModel(model.Pricing{ModelName: "qwen3-max", SupportedEndpointTypes: endpoints})
		require.True(t, listed)
		assert.Equal(t, []string{"text"}, item.InputModalities, endpoints)
	}
	price := model.Pricing{ModelName: "qwen-image", Tags: "text,image", SupportedEndpointTypes: []constant.EndpointType{constant.EndpointTypeImageGeneration, "private-chat"}}
	item, listed := domesticPublicModel(price)
	require.True(t, listed)
	body, err := common.Marshal(item)
	require.NoError(t, err)
	assert.NotContains(t, string(body), "input_modalities")
	assert.NotContains(t, string(body), "private-chat")
}

func TestDomesticCatalogTierAmountsSurviveRedaction(t *testing.T) {
	expr := `len > 100 ? tier("private-name", p*4+c*6) : tier("another-name", p*2+c*3)`
	item, ok := domesticPublicModel(model.Pricing{ModelName: "deepseek-reasoner", BillingMode: billing_setting.BillingModeTieredExpr, BillingExpr: expr})
	require.True(t, ok)
	require.True(t, item.PricingAvailable)
	assert.NotContains(t, item.BillingExpr, "private-name")
	assert.NotContains(t, item.BillingExpr, "another-name")
	for _, tokens := range []billingexpr.TokenParams{{Len: 50, P: 50, C: 5}, {Len: 200, P: 200, C: 5}} {
		expected, _, err := billingexpr.RunExpr(expr, tokens)
		require.NoError(t, err)
		got, _, err := billingexpr.RunExpr(item.BillingExpr, tokens)
		require.NoError(t, err)
		assert.Equal(t, expected, got)
	}
	for _, private := range []string{`header("X-Private-Route") == "secret" ? tier("a",p) : tier("b",p*3)`, `param("provider.privateName") == "private-route" ? tier("a",p) : tier("b",p*3)`, `invalid_name * 3`} {
		assert.Empty(t, billingexpr.PublicModelPriceExpression(private), private)
	}
}

func TestDomesticCatalogPreservesPublicImageSizePrice(t *testing.T) {
	expr := `(param("size") == "1024x1024" ? tier("private-square", fixed(0.20)) : tier("private-other", fixed(0.40))) * image_count`
	public := billingexpr.PublicModelPriceExpression(expr)
	require.NotEmpty(t, public)
	assert.NotContains(t, public, "private")
	count := 2
	for _, size := range []string{"1024x1024", "2048x2048"} {
		body, err := common.Marshal(map[string]string{"size": size})
		require.NoError(t, err)
		request := billingexpr.RequestInput{Body: body, ImageCount: &count}
		expected, _, err := billingexpr.RunExprWithRequest(expr, billingexpr.TokenParams{}, request)
		require.NoError(t, err)
		result, _, err := billingexpr.RunExprWithRequest(public, billingexpr.TokenParams{}, request)
		require.NoError(t, err)
		assert.Equal(t, expected, result)
	}
}
