package controller

import (
	"errors"
	"maps"
	"math"
	"net/http"
	"regexp"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/parser"
	"github.com/gin-gonic/gin"
)

// checkDomesticMediaQuote applies the catalog's sellable price decision to a
// project key before it can reserve funds or request new work from a supplier.
// Native task routes can share a model with the standard media endpoints.
func checkDomesticMediaQuote(c *gin.Context, modelName string, requiredEndpoint constant.EndpointType) *types.NewAPIError {
	if !common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) || model.DomesticModelFamily(modelName) == "" {
		return nil
	}
	group := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	groups := service.GetUserUsableGroups(group)
	prices := model.DomesticListedPricing(slices.Collect(maps.Keys(groups)))
	for i := range prices {
		if prices[i].ModelName != modelName {
			continue
		}
		if err := model.CompleteDomesticMediaEndpoints(c.Request.Context(), prices[i:i+1]); err != nil {
			common.SysError("domestic media quote: " + err.Error())
			break
		}
		item, ok := domesticPublicModel(prices[i])
		image := slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeImageGeneration)
		video := slices.Contains(item.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
		if requiredEndpoint == "" && !image && !video {
			return nil
		}
		if ok && item.PricingAvailable && (requiredEndpoint == "" || slices.Contains(item.SupportedEndpointTypes, requiredEndpoint)) {
			return nil
		}
		break
	}
	return types.NewErrorWithStatusCode(errors.New("Model pricing is temporarily unavailable"), types.ErrorCodeModelPriceError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
}

type domesticMediaRate struct {
	Kind           string  `json:"kind"`
	USDPerUnit     float64 `json:"usd_per_unit"`
	Resolution     string  `json:"resolution,omitempty"`
	IncludedUnits  int     `json:"included_units,omitempty"`
	GenerationMode string  `json:"generation_mode,omitempty"`
}

type domesticMediaMeter struct {
	kind       string
	unit       string
	resolution string
}

var domesticImageMeters = map[string]domesticMediaMeter{
	"images_up_to_1_5k": {kind: "output_image", unit: "count", resolution: "up_to_1_5k"},
	"images_above_1_5k": {kind: "output_image", unit: "count", resolution: "above_1_5k"},
	"input_images":      {kind: "reference_image", unit: "count"},
}

var domesticVideoMeters = map[string]domesticMediaMeter{
	"seconds":             {kind: "output_video", unit: "second"},
	"input_images":        {kind: "reference_image", unit: "count"},
	"input_video_seconds": {kind: "reference_video", unit: "second"},
}

var domesticVideoResolution = regexp.MustCompile("^(480[Pp]|512[Pp]|720[Pp]|768[Pp]|1080[Pp]|[124]K)$")

func domesticTaskRates(price model.Pricing, image, video bool) []domesticMediaRate {
	// Different runtime prices cannot be described as a single rate. A shared
	// rate from several providers is publishable only if each projects equally.
	if len(price.BillingPluginVariants) > 0 {
		var rates []domesticMediaRate
		for _, variant := range price.BillingPluginVariants {
			candidate := domesticTaskRateRows(variant.BillingExpr, variant.BillingUsageSchema, image, video)
			if len(candidate) == 0 || (rates != nil && !slices.Equal(rates, candidate)) {
				return nil
			}
			rates = candidate
		}
		return rates
	}
	if price.BillingMode == billing_setting.BillingModeTieredExpr {
		return domesticTaskRateRows(price.BillingExpr, price.BillingUsageSchema, image, video)
	}
	return nil
}

type domesticMediaScope struct {
	schema map[string]jsplugin.UsageFieldSchema
	meters map[string]domesticMediaMeter
}

func domesticTaskRateRows(expression string, schema map[string]jsplugin.UsageFieldSchema, image, video bool) []domesticMediaRate {
	if image == video || !billing_setting.TaskExprCompatible(expression, schema) {
		return nil
	}
	_, body := billingexpr.ParseExprVersion(expression)
	tree, err := parser.Parse(body)
	if err != nil {
		return nil
	}
	scope := domesticMediaScope{schema: schema, meters: domesticVideoMeters}
	facts := map[string]any{}
	resolutions := []string{""}
	modes := []string{""}
	used := billingexpr.UsedUsageKeys(expression)
	if image {
		scope.meters = domesticImageMeters
		if schema["layer_decomposition"].Type == "boolean" && used["layer_decomposition"] {
			modes = []string{"standard", "layers"}
		}
	} else if used["resolution"] {
		resolutions = schema["resolution"].Enum
	}
	if len(resolutions) == 0 || len(resolutions) > 8 {
		return nil
	}
	var rates []domesticMediaRate
	for _, mode := range modes {
		if mode != "" {
			facts["layer_decomposition"] = mode == "layers"
		}
		for _, resolution := range resolutions {
			if resolution != "" {
				if !domesticVideoResolution.MatchString(resolution) {
					return nil
				}
				facts["resolution"] = resolution
			}
			rules, ok := scope.terms(tree.Node, facts)
			if !ok {
				return nil
			}
			if len(rules) == 0 {
				rules = []domesticMediaRate{{Kind: "request"}}
			}
			for _, row := range rules {
				row.GenerationMode = mode
				if video {
					row.Resolution = resolution
				}
				rates = append(rates, row)
			}
		}
	}
	return rates
}

// Project only the exact, displayable subset of task billing expressions.
// A conditional may depend on the published resolution or layer mode. Each
// leaf adds fixed amounts and linear per-unit charges, with optional included
// quantities. Anything outside this subset remains private.
func (scope domesticMediaScope) terms(node ast.Node, facts map[string]any) ([]domesticMediaRate, bool) {
	switch n := node.(type) {
	case *ast.ConditionalNode:
		ok, valid := domesticMediaCondition(n.Cond, facts)
		if !valid {
			return nil, false
		}
		if ok {
			return scope.terms(n.Exp1, facts)
		}
		return scope.terms(n.Exp2, facts)
	case *ast.CallNode:
		if domesticMediaCall(n, "tier", 2) {
			if _, label := n.Arguments[0].(*ast.StringNode); label {
				return scope.terms(n.Arguments[1], facts)
			}
		}
	case *ast.BinaryNode:
		if n.Operator == "+" {
			left, leftOK := scope.terms(n.Left, facts)
			right, rightOK := scope.terms(n.Right, facts)
			if !leftOK || !rightOK {
				return nil, false
			}
			for _, a := range left {
				for _, b := range right {
					if a.Kind == b.Kind && a.Resolution == b.Resolution {
						return nil, false
					}
				}
			}
			return append(left, right...), true
		}
		if n.Operator == "*" {
			quantity := n.Left
			price, literal := domesticMediaNumber(n.Right)
			if !literal {
				price, literal = domesticMediaNumber(n.Left)
				quantity = n.Right
			}
			field, included := domesticMediaQuantity(quantity)
			meter, known := scope.meters[field]
			schema := scope.schema[field]
			if literal && known && schema.Type == "number" && schema.Unit == meter.unit {
				return []domesticMediaRate{{Kind: meter.kind, Resolution: meter.resolution, USDPerUnit: price, IncludedUnits: included}}, true
			}
		}
	default:
		if price, ok := domesticMediaNumber(node); ok {
			if price == 0 {
				return nil, true
			}
			return []domesticMediaRate{{Kind: "request", USDPerUnit: price}}, true
		}
	}
	return nil, false
}

func domesticMediaCall(node *ast.CallNode, name string, args int) bool {
	id, ok := node.Callee.(*ast.IdentifierNode)
	return ok && id.Value == name && len(node.Arguments) == args
}

func domesticMediaUsageField(node ast.Node) string {
	call, ok := node.(*ast.CallNode)
	if !ok || !domesticMediaCall(call, "u", 1) {
		return ""
	}
	if field, ok := call.Arguments[0].(*ast.StringNode); ok {
		return field.Value
	}
	return ""
}

func domesticMediaQuantity(node ast.Node) (string, int) {
	if field := domesticMediaUsageField(node); field != "" {
		return field, 0
	}
	call, ok := node.(*ast.BuiltinNode)
	if !ok || call.Name != "max" || len(call.Arguments) != 2 {
		return "", 0
	}
	zero, zeroOK := domesticMediaNumber(call.Arguments[1])
	sub, subOK := call.Arguments[0].(*ast.BinaryNode)
	if !zeroOK || zero != 0 || !subOK || sub.Operator != "-" {
		return "", 0
	}
	free, ok := sub.Right.(*ast.IntegerNode)
	if !ok || free.Value < 1 || free.Value > 128 {
		return "", 0
	}
	return domesticMediaUsageField(sub.Left), free.Value
}

func domesticMediaNumber(node ast.Node) (float64, bool) {
	var number float64
	switch n := node.(type) {
	case *ast.IntegerNode:
		number = float64(n.Value)
	case *ast.FloatNode:
		number = n.Value
	default:
		return 0, false
	}
	return number, number >= 0 && !math.IsNaN(number) && !math.IsInf(number, 0)
}

func domesticMediaCondition(node ast.Node, facts map[string]any) (bool, bool) {
	if name := domesticMediaUsageField(node); name == "layer_decomposition" {
		value, ok := facts[name].(bool)
		return value, ok
	}
	cmp, ok := node.(*ast.BinaryNode)
	if !ok || cmp.Operator != "==" {
		return false, false
	}
	switch domesticMediaUsageField(cmp.Left) {
	case "layer_decomposition":
		value, present := facts["layer_decomposition"].(bool)
		want, ok := cmp.Right.(*ast.BoolNode)
		return present && ok && value == want.Value, present && ok
	case "resolution":
		value, present := facts["resolution"].(string)
		want, ok := cmp.Right.(*ast.StringNode)
		if !present || !ok || !domesticVideoResolution.MatchString(want.Value) {
			return false, false
		}
		return value == want.Value, true
	}
	return false, false
}
