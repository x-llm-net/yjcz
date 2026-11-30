package helper

import (
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// DomesticTextPriceAvailable requires the billing model selected by the relay
// to have a publishable price under the public ID supplied by the client.
func DomesticTextPriceAvailable(modelName string) bool {
	billingName := resolveBillingModelName(modelName)
	if billing_setting.GetBillingMode(billingName) != billing_setting.GetBillingMode(modelName) {
		return false
	}
	if billing_setting.GetBillingMode(billingName) == billing_setting.BillingModeTieredExpr {
		actual, _ := billing_setting.GetBillingExpr(billingName)
		listed, _ := billing_setting.GetBillingExpr(modelName)
		return actual == listed && billingexpr.PublicModelPriceExpression(listed) != ""
	}
	if billingName != modelName {
		// Ratio pricing can depend on the exact model ID for completion,
		// cache and other quantities, including model-specific defaults.
		return false
	}
	_, fixedPrice := ratio_setting.GetModelPrice(modelName, false)
	return fixedPrice || ratio_setting.HasConfiguredModelRatio(modelName)
}
