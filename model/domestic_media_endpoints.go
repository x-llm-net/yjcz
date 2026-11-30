package model

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	channeldto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	hostreasoning "github.com/QuantumNous/new-api/setting/reasoning"
)

// CompleteDomesticMediaEndpoints scopes the catalog to enabled channels in the
// caller's groups. It also resolves media prices for those exact channels using
// the same public model and mapped model precedence as task submission.
// When endpointGroups is set, only those groups contribute callable endpoints.
// Price variants still use all eligible groups to enforce the shared quote.
func CompleteDomesticMediaEndpoints(ctx context.Context, prices []Pricing, endpointGroups ...string) error {
	type route struct {
		endpoint constant.EndpointType
		path     string
		bindings []jsplugin.ProtocolBinding
	}
	type listing struct {
		index         int
		routes        []route
		taskPrices    []PricingPluginVariant
		ordinaryMedia bool
		geminiSync    bool
	}
	generation := jsplugin.DefaultRegistry.Generation()
	listings := make(map[string]*listing, len(prices))
	names := make([]string, 0, len(prices))
	for index, price := range prices {
		entry := &listing{index: index}
		listings[price.ModelName] = entry
		names = append(names, price.ModelName)
		declared, ok := generation.CanonicalModel(price.ModelName)
		if !ok {
			target, found := ResolveTaskModelAlias(generation, price.ModelName)
			if !found || target.Declared == "" {
				continue
			}
			declared = target.Declared
		}
		for _, candidate := range []route{
			{endpoint: constant.EndpointTypeImageGeneration, path: "/v1/images/generations"},
			{endpoint: constant.EndpointTypeOpenAIVideo, path: "/v1/videos"},
			{endpoint: constant.EndpointTypeOpenAIResponse, path: "/v1/responses"},
		} {
			candidate.bindings = generation.LookupEndpointCandidates(http.MethodPost, candidate.path, declared)
			if len(candidate.bindings) > 0 {
				entry.routes = append(entry.routes, candidate)
			}
		}
	}
	if len(names) == 0 {
		return nil
	}
	var rows []struct {
		Ability
		ChannelType  int
		Setting      *string
		Settings     string
		ModelMapping *string
	}
	// Only routing settings are needed. Channel getters repair malformed
	// settings, so validate the JSON before using any of those getters.
	err := DB.WithContext(ctx).Table("abilities").
		Select("abilities.*, channels.type AS channel_type, channels.setting, channels.settings, channels.model_mapping").
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where("abilities.enabled = ? AND channels.status = ? AND abilities.model IN ?", true, common.ChannelStatusEnabled, names).
		Order("abilities.channel_id").
		Scan(&rows).Error
	if err != nil {
		return err
	}
	if common.MemoryCacheEnabled {
		// A different node may have committed a channel change that this node
		// has not loaded yet. Quote and advertise only locally loaded routes,
		// using the same settings and mapping that the relay will read.
		channelSyncLock.RLock()
		ready := rows[:0]
		for _, row := range rows {
			cached := channelsIDM[row.ChannelId]
			if cached == nil || cached.Status != common.ChannelStatusEnabled ||
				!isChannelIDInList(group2model2channels[row.Group][row.Model], row.ChannelId) {
				continue
			}
			row.ChannelType = cached.Type
			row.Setting = cached.Setting
			row.Settings = cached.OtherSettings
			row.ModelMapping = cached.ModelMapping
			ready = append(ready, row)
		}
		channelSyncLock.RUnlock()
		rows = ready
	}
	// The shared pricing cache merges every group's routes and model metadata.
	// For domestic callers, only an enabled channel can supply an endpoint.
	for i := range prices {
		prices[i].SupportedEndpointTypes = nil
	}
	for _, row := range rows {
		entry := listings[row.Model]
		if entry == nil || !slices.Contains(prices[entry.index].EnableGroup, row.Group) {
			continue
		}
		advertise := len(endpointGroups) == 0 || slices.Contains(endpointGroups, row.Group)
		channel := Channel{Type: row.ChannelType, Setting: row.Setting, OtherSettings: row.Settings, ModelMapping: row.ModelMapping}
		mappingJSON := channel.GetModelMapping()
		if !DomesticChannelModelAllowed(mappingJSON, row.Model) {
			continue
		}
		var settings channeldto.ChannelSettings
		if row.Setting != nil && *row.Setting != "" && common.UnmarshalJsonStr(*row.Setting, &settings) != nil {
			continue
		}
		var other channeldto.ChannelOtherSettings
		if row.Settings != "" && common.UnmarshalJsonStr(row.Settings, &other) != nil {
			continue
		}
		price := &prices[entry.index]
		var taskEndpoints []constant.EndpointType
		var pricePlugins []*jsplugin.LoadedPlugin
		for _, candidate := range entry.routes {
			for _, binding := range candidate.bindings {
				plugin := binding.Plugin
				filters := []dto.ChannelFilter{
					{Kind: dto.FilterRequestPath, RequestPath: candidate.path},
					{Kind: dto.FilterTaskPluginIdentity, TaskPluginKey: plugin.Meta.Key, TaskPluginChannelTypes: plugin.Meta.ChannelTypes},
				}
				if matches, _ := ChannelSatisfiesFilters(&channel, row.Model, filters); !matches {
					continue
				}
				taskEndpoints = append(taskEndpoints, candidate.endpoint)
				if candidate.endpoint == constant.EndpointTypeImageGeneration || candidate.endpoint == constant.EndpointTypeOpenAIVideo {
					if !slices.Contains(pricePlugins, plugin) {
						pricePlugins = append(pricePlugins, plugin)
					}
				}
			}
		}
		var relayEndpoints []constant.EndpointType
		var relayConfig *channeldto.AdvancedCustomConfig
		switch channel.Type {
		case constant.ChannelTypeTaskPlugin:
			if plugin, ok := generation.Get(settings.TaskPluginKey); ok {
				relayConfig = plugin.Meta.ChannelRelayConfig(nil, other.PluginRoutes)
			}
		case constant.ChannelTypeAdvancedCustom:
			relayConfig = other.AdvancedCustom
		default:
			// A native task channel's generic chat inference does not serve
			// the model's media contract. A New API channel can still
			// relay ordinary requests with a task plugin bound.
			if len(pricePlugins) == 0 || channel.Type == constant.ChannelTypeNewAPI {
				relayEndpoints = common.GetEndpointTypesByChannelType(channel.Type, row.Model)
			}
		}
		if relayConfig != nil {
			relayEndpoints = relayConfig.SupportedEndpointTypesForModel(row.Model)
		}
		if index := slices.Index(relayEndpoints, constant.EndpointTypeGemini); index >= 0 {
			// Routing reads the decoded URL path and ends the model name at
			// the first colon. A custom {model} matches one segment, while
			// a literal can include a slash.
			path := "/v1beta/models/" + row.Model
			switch {
			case strings.Contains(row.Model, ":"):
				relayEndpoints = slices.Delete(relayEndpoints, index, index+1)
			case relayConfig == nil || relayConfig.SupportsPathForModel(path+":generateContent", row.Model):
				entry.geminiSync = entry.geminiSync || advertise
			case !relayConfig.SupportsPathForModel(path+":streamGenerateContent", row.Model):
				relayEndpoints = slices.Delete(relayEndpoints, index, index+1)
			}
		}
		for _, endpoint := range relayEndpoints {
			if (endpoint == constant.EndpointTypeImageGeneration || endpoint == constant.EndpointTypeOpenAIVideo) &&
				!slices.Contains(taskEndpoints, endpoint) {
				entry.ordinaryMedia = true
			}
		}
		if advertise {
			for _, endpoint := range append(relayEndpoints, taskEndpoints...) {
				if !slices.Contains(price.SupportedEndpointTypes, endpoint) {
					price.SupportedEndpointTypes = append(price.SupportedEndpointTypes, endpoint)
				}
			}
		}
		if len(pricePlugins) == 0 {
			continue
		}
		// Use the selected channel's actual mapping, rather than the alias's
		// registry target, which describes route ownership across channels.
		var mapping map[string]string
		mappingOK := mappingJSON == "" || common.UnmarshalJsonStr(mappingJSON, &mapping) == nil
		mapped, cyclic := followChannelModelMapping(mapping, row.Model)
		// The simple mapping walk does not apply relay-only reasoning suffix
		// fallbacks, so withhold a quote when that may change the billing name.
		for _, target := range mapping {
			if hostreasoning.BaseModelName(target) != target {
				mappingOK = false
				break
			}
		}
		for _, plugin := range pricePlugins {
			variant := PricingPluginVariant{PluginKey: plugin.Meta.Key}
			if mappingOK && !cyclic && hostreasoning.BaseModelName(row.Model) == row.Model {
				expr, overridden, found := billing_setting.ResolveTaskBillingExpr(plugin.Meta.Key, row.Model, mapped)
				schema, _ := plugin.Meta.UsageForModels(mapped, row.Model)
				if found && billing_setting.TaskExprCompatible(expr, schema) && billing_setting.TaskPriceExpr(expr, overridden, plugin.Meta.RelaysModel(row.Model)) {
					variant.BillingExpr = expr
					variant.BillingUsageSchema = schema
				}
			}
			entry.taskPrices = append(entry.taskPrices, variant)
		}
	}
	for _, entry := range listings {
		price := &prices[entry.index]
		price.GeminiStreamOnly = !entry.geminiSync && slices.Contains(price.SupportedEndpointTypes, constant.EndpointTypeGemini)
		if len(entry.taskPrices) == 0 {
			continue
		}
		if entry.ordinaryMedia {
			// A relay path for this model can follow a different billing
			// scheme. There is no single publishable task price.
			entry.taskPrices = append(entry.taskPrices, PricingPluginVariant{})
		}
		price.BillingPluginVariants = entry.taskPrices
	}
	return nil
}
