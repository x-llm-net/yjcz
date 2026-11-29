package model

import (
	"context"
	"net/http"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	channeldto "github.com/QuantumNous/new-api/relaykit/dto"
)

// CompleteDomesticMediaEndpoints adds the public protocols a visible channel can
// execute. The supplied price rows belong to the caller; their endpoint slices
// still share backing arrays with the gateway's pricing cache.
func CompleteDomesticMediaEndpoints(ctx context.Context, prices []Pricing) error {
	generation := jsplugin.DefaultRegistry.Generation()
	if generation == nil {
		return nil
	}
	type route struct {
		endpoint constant.EndpointType
		bindings []jsplugin.ProtocolBinding
	}
	type listing struct {
		index     int
		routes    []route
		available map[constant.EndpointType]bool
		hasChat   bool
	}
	listings := make(map[string]*listing)
	var names []string
	for index, price := range prices {
		if len(price.BillingUsageSchema) == 0 && len(price.BillingPluginVariants) == 0 {
			continue
		}
		declared, ok := generation.CanonicalModel(price.ModelName)
		if !ok {
			target, found := ResolveTaskModelAlias(generation, price.ModelName)
			if !found || target.Declared == "" {
				continue
			}
			declared = target.Declared
		}
		entry := &listing{index: index, available: make(map[constant.EndpointType]bool)}
		for _, info := range []struct {
			endpoint constant.EndpointType
			path     string
		}{
			{constant.EndpointTypeImageGeneration, "/v1/images/generations"},
			{constant.EndpointTypeOpenAIVideo, "/v1/videos"},
		} {
			if bindings := generation.LookupEndpointCandidates(http.MethodPost, info.path, declared); len(bindings) > 0 {
				entry.routes = append(entry.routes, route{info.endpoint, bindings})
			}
		}
		if len(entry.routes) == 0 {
			continue
		}
		if bindings := generation.LookupEndpointCandidates(http.MethodPost, "/v1/responses", declared); len(bindings) > 0 {
			entry.routes = append(entry.routes, route{constant.EndpointTypeOpenAIResponse, bindings})
		}
		listings[price.ModelName] = entry
		names = append(names, price.ModelName)
	}
	if len(names) == 0 {
		return nil
	}
	var rows []struct {
		Ability
		ChannelType int
		Setting     *string
		Settings    string
	}
	// Join once for all catalog models. Only routing settings are needed to
	// verify bindings; no credentials are selected.
	err := DB.WithContext(ctx).Table("abilities").
		Select("abilities.*, channels.type AS channel_type, channels.setting, channels.settings").
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where("abilities.enabled = ? AND channels.status = ? AND abilities.model IN ?", true, common.ChannelStatusEnabled, names).
		Scan(&rows).Error
	if err != nil {
		return err
	}
	for _, row := range rows {
		entry := listings[row.Model]
		if entry == nil || !slices.Contains(prices[entry.index].EnableGroup, row.Group) {
			continue
		}
		// Channel getters repair malformed settings. A public catalog read
		// must never trigger such a repair when old rows contain invalid JSON.
		var settings channeldto.ChannelSettings
		if row.Setting != nil && *row.Setting != "" && common.UnmarshalJsonStr(*row.Setting, &settings) != nil {
			continue
		}
		var other channeldto.ChannelOtherSettings
		if row.Settings != "" && common.UnmarshalJsonStr(row.Settings, &other) != nil {
			continue
		}
		channel := Channel{Type: row.ChannelType, Setting: row.Setting, OtherSettings: row.Settings}
		claimed := false
		for _, r := range entry.routes {
			for _, binding := range r.bindings {
				plugin := binding.Plugin
				filters := []dto.ChannelFilter{{Kind: dto.FilterTaskPluginIdentity, TaskPluginKey: plugin.Meta.Key, TaskPluginChannelTypes: plugin.Meta.ChannelTypes}}
				ok, _ := ChannelSatisfiesFilters(&channel, row.Model, filters)
				if !ok {
					continue
				}
				claimed = true
				entry.available[r.endpoint] = true
				if _, ok := plugin.Meta.ChannelRelayRoute(other.PluginRoutes, "/v1/chat/completions", row.Model); ok {
					entry.hasChat = true
				}
			}
		}
		if !claimed {
			filters := []dto.ChannelFilter{{Kind: dto.FilterRequestPath, RequestPath: "/v1/chat/completions"}, {Kind: dto.FilterTaskPluginIdentity, RequestPath: "/v1/chat/completions"}}
			if ok, _ := ChannelSatisfiesFilters(&channel, row.Model, filters); ok {
				entry.hasChat = true
			}
		}
	}
	for _, entry := range listings {
		if !entry.available[constant.EndpointTypeImageGeneration] && !entry.available[constant.EndpointTypeOpenAIVideo] {
			continue
		}
		price := &prices[entry.index]
		endpoints := slices.Clone(price.SupportedEndpointTypes)
		if !entry.hasChat {
			endpoints = slices.DeleteFunc(endpoints, func(ep constant.EndpointType) bool { return ep == constant.EndpointTypeOpenAI })
		}
		for _, r := range entry.routes {
			if entry.available[r.endpoint] && !slices.Contains(endpoints, r.endpoint) {
				endpoints = append(endpoints, r.endpoint)
			}
		}
		price.SupportedEndpointTypes = endpoints
	}
	return nil
}
