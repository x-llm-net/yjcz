package controller

import (
	"cmp"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/parser"
	"github.com/gin-gonic/gin"
)

type domesticCatalogModel struct {
	MediaPrices            []domesticMediaRate     `json:"media_prices,omitempty"`
	ModelName              string                  `json:"model_name"`
	PublicDisplayName      string                  `json:"public_display_name,omitempty"`
	PublicDescription      string                  `json:"public_description,omitempty"`
	ContextLength          *int32                  `json:"context_length,omitempty"`
	MaxOutputTokens        *int32                  `json:"max_output_tokens,omitempty"`
	Family                 string                  `json:"family"`
	SupportedEndpointTypes []constant.EndpointType `json:"supported_endpoint_types"`
	GeminiStreamOnly       bool                    `json:"gemini_stream_only,omitempty"`
	InputModalities        []string                `json:"input_modalities,omitempty"`
	PricingAvailable       bool                    `json:"pricing_available"`
	QuotaType              *int                    `json:"quota_type,omitempty"`
	ModelRatio             *float64                `json:"model_ratio,omitempty"`
	CompletionRatio        *float64                `json:"completion_ratio,omitempty"`
	ModelPrice             *float64                `json:"model_price,omitempty"`
	CacheRatio             *float64                `json:"cache_ratio,omitempty"`
	CreateCacheRatio       *float64                `json:"create_cache_ratio,omitempty"`
	ImageRatio             *float64                `json:"image_ratio,omitempty"`
	AudioRatio             *float64                `json:"audio_ratio,omitempty"`
	AudioCompletionRatio   *float64                `json:"audio_completion_ratio,omitempty"`
	BillingMode            string                  `json:"billing_mode,omitempty"`
	BillingExpr            string                  `json:"billing_expr,omitempty"`
}

func GetDomesticCatalog(c *gin.Context) {
	group := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	if group == "" {
		// A new account's project key inherits the registration group.
		group = "default"
	}
	prices := model.DomesticListedPricing(slices.Collect(maps.Keys(service.GetUserUsableGroups(group))))
	var endpointGroups []string
	if c.GetInt("role") < common.RoleRootUser {
		endpointGroups = []string{group}
	}
	if err := model.CompleteDomesticMediaEndpoints(c.Request.Context(), prices, endpointGroups...); err != nil {
		common.SysError("domestic catalog endpoints: " + err.Error())
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false})
		return
	}
	result := make([]domesticCatalogModel, 0, len(prices))
	for _, price := range prices {
		if item, ok := domesticPublicModel(price); ok && len(item.SupportedEndpointTypes) > 0 {
			item.PublicDisplayName = price.PublicDisplayName
			item.PublicDescription = price.PublicDescription
			item.ContextLength = price.ContextLength
			item.MaxOutputTokens = price.MaxOutputTokens
			if len(price.InputModalities) > 0 {
				item.InputModalities = price.InputModalities
			}
			result = append(result, item)
		}
	}
	slices.SortFunc(result, func(a, b domesticCatalogModel) int { return cmp.Compare(a.ModelName, b.ModelName) })
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// Ordinary routing metadata and free-text provider descriptions have no place
// in the public catalog. Keep the returned fields explicit as Pricing evolves.
func domesticPublicModel(price model.Pricing) (domesticCatalogModel, bool) {
	item := domesticCatalogModel{ModelName: price.ModelName, Family: model.DomesticModelFamily(price.ModelName), SupportedEndpointTypes: []constant.EndpointType{}}
	if item.Family == "" {
		return item, false
	}
	hasTextInput := false
	for _, ep := range price.SupportedEndpointTypes {
		switch ep {
		case constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse, constant.EndpointTypeOpenAIResponseCompact, constant.EndpointTypeAnthropic, constant.EndpointTypeGemini:
			hasTextInput = true
		case constant.EndpointTypeImageGeneration, constant.EndpointTypeEmbeddings, constant.EndpointTypeJinaRerank, constant.EndpointTypeOpenAIVideo:
		default:
			continue
		}
		item.SupportedEndpointTypes = append(item.SupportedEndpointTypes, ep)
	}
	if hasTextInput {
		item.InputModalities = []string{"text"}
	}
	item.GeminiStreamOnly = price.GeminiStreamOnly
	image := slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeImageGeneration)
	video := slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
	if image || video {
		item.MediaPrices = domesticTaskRates(price, image, video)
		if len(item.MediaPrices) > 0 {
			item.PricingAvailable = true
			return item, true
		}
		if len(price.BillingUsageSchema) > 0 || len(price.BillingPluginVariants) > 0 {
			return item, true
		}
	}

	// Several price variants cannot be represented as a single public rate.
	if len(price.BillingPluginVariants) > 0 {
		return item, true
	}
	if price.BillingMode == billing_setting.BillingModeTieredExpr {
		expr := publicModelPriceExpression(price.BillingExpr)
		if expr != "" {
			item.PricingAvailable = true
			item.BillingMode = price.BillingMode
			item.BillingExpr = expr
		}
		return item, true
	}
	if price.QuotaType == 1 {
		item.ModelPrice = &price.ModelPrice
	} else if price.QuotaType == 0 {
		// GetPricing also contains a placeholder ratio for unconfigured models.
		if _, ok, _ := ratio_setting.GetModelRatio(price.ModelName); !ok {
			return item, true
		}
		item.ModelRatio = &price.ModelRatio
		item.CompletionRatio = &price.CompletionRatio
		item.CacheRatio = price.CacheRatio
		item.CreateCacheRatio = price.CreateCacheRatio
		item.ImageRatio = price.ImageRatio
		item.AudioRatio = price.AudioRatio
		item.AudioCompletionRatio = price.AudioCompletionRatio
	} else {
		return item, true
	}
	item.QuotaType = &price.QuotaType
	item.PricingAvailable = true
	return item, true
}

var publicDimension = regexp.MustCompile(`(?i)^(size|quality|generationConfig\.imageConfig\.imageSize|[1-9][0-9]{1,4}x[1-9][0-9]{1,4}|[1-8]K|auto|low|medium|high|standard|hd|Asia/Shanghai|UTC)$`)

type publicPriceLabels struct {
	tiers    int
	literals map[*ast.StringNode]bool
	private  bool
}

func (v *publicPriceLabels) Visit(node *ast.Node) {
	switch n := (*node).(type) {
	case *ast.CallNode:
		fn, ok := n.Callee.(*ast.IdentifierNode)
		if !ok {
			v.private = true
			return
		}
		switch fn.Value {
		case "tier":
			if len(n.Arguments) != 2 {
				v.private = true
				return
			}
			label, ok := n.Arguments[0].(*ast.StringNode)
			if !ok {
				v.private = true
				return
			}
			delete(v.literals, label)
			v.tiers++
			label.Value = "tier_" + strconv.Itoa(v.tiers)
		case "header", "u":
			// Request headers and plugin usage keys can identify a private contract.
			v.private = true
		}
	case *ast.StringNode:
		if !publicDimension.MatchString(n.Value) {
			v.literals[n] = true
		}
	case *ast.NilNode, *ast.IdentifierNode, *ast.IntegerNode, *ast.FloatNode, *ast.BoolNode, *ast.UnaryNode, *ast.BinaryNode, *ast.ConditionalNode:
		// Numeric token formulas and public request conditions.
	default:
		v.private = true
	}
}

// Return a renderable price expression without administrative tier labels,
// free-text comments, headers, plugin-specific keys or private string values.
func publicModelPriceExpression(expr string) string {
	if _, err := billingexpr.CompileFromCache(expr); err != nil {
		return ""
	}
	_, body := billingexpr.ParseExprVersion(expr)
	tree, err := parser.Parse(body)
	if err != nil {
		return ""
	}
	visitor := publicPriceLabels{literals: make(map[*ast.StringNode]bool)}
	ast.Walk(&tree.Node, &visitor)
	if visitor.private || len(visitor.literals) > 0 {
		return ""
	}
	public := tree.Node.String()
	if _, err = billingexpr.CompileFromCache(public); err != nil {
		return ""
	}
	return public
}
