package controller

import (
	"cmp"
	"context"
	"maps"
	"net/http"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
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

	Promotion          *model.DomesticPublicModelPromotion   `json:"promotion,omitempty"`
	AudiencePromotions []*model.DomesticPublicModelPromotion `json:"audience_promotions,omitempty"`
}

func GetDomesticCatalog(c *gin.Context) {
	group := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	if group == "" {
		// A new account's project key inherits the registration group.
		group = "default"
	}
	var endpointGroups []string
	if c.GetInt("role") < common.RoleRootUser {
		endpointGroups = []string{group}
	}
	result, err := loadDomesticCatalog(c.Request.Context(), group, endpointGroups...)
	if err != nil {
		common.SysError("domestic catalog endpoints: " + err.Error())
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false})
		return
	}
	if len(result) > 0 {
		campaigns, err := model.ActiveDomesticModelPromotions(model.DB.WithContext(c.Request.Context()), common.GetTimestamp())
		if err != nil {
			common.SysError("domestic catalog model promotions: " + err.Error())
			c.JSON(http.StatusServiceUnavailable, gin.H{"success": false})
			return
		}
		type promotionKey struct {
			modelName string
			audience  string
		}
		best := make(map[promotionKey]*model.DomesticPublicModelPromotion)
		for i := range campaigns {
			for _, name := range campaigns[i].ModelNames {
				key := promotionKey{name, campaigns[i].Audience}
				if best[key] == nil {
					best[key] = &campaigns[i].DomesticPublicModelPromotion
				}
			}
		}
		for i := range result {
			item := &result[i]
			item.Promotion = best[promotionKey{item.ModelName, model.DomesticPromotionAllAccounts}]
			for _, audience := range []string{model.DomesticPromotionPersonal, model.DomesticPromotionEnterprise} {
				scoped := best[promotionKey{item.ModelName, audience}]
				if scoped != nil && (item.Promotion == nil || scoped.BasisPoints < item.Promotion.BasisPoints) {
					item.AudiencePromotions = append(item.AudiencePromotions, scoped)
				}
			}
		}
	}
	slices.SortFunc(result, func(a, b domesticCatalogModel) int { return cmp.Compare(a.ModelName, b.ModelName) })
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

func loadDomesticCatalog(ctx context.Context, group string, endpointGroups ...string) ([]domesticCatalogModel, error) {
	prices := model.DomesticListedPricing(slices.Collect(maps.Keys(service.GetUserUsableGroups(group))))
	if err := model.CompleteDomesticMediaEndpoints(ctx, prices, endpointGroups...); err != nil {
		return nil, err
	}
	result := make([]domesticCatalogModel, 0, len(prices))
	for _, price := range prices {
		item, ok := domesticPublicModel(price)
		if !ok || !item.PricingAvailable || len(item.SupportedEndpointTypes) == 0 {
			continue
		}
		media := slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeImageGeneration) ||
			slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
		if !media && !helper.DomesticTextPriceAvailable(price.ModelName) {
			continue
		}
		item.PublicDisplayName = price.PublicDisplayName
		item.PublicDescription = price.PublicDescription
		item.ContextLength = price.ContextLength
		item.MaxOutputTokens = price.MaxOutputTokens
		if len(price.InputModalities) > 0 {
			item.InputModalities = price.InputModalities
		}
		result = append(result, item)
	}
	return result, nil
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
		expr := billingexpr.PublicModelPriceExpression(price.BillingExpr)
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
		if !ratio_setting.HasConfiguredModelRatio(price.ModelName) {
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
