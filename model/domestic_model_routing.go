package model

import (
	"crypto/sha256"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
)

const domesticModelRoutePrefix = "DomesticModelRoute."

type DomesticModelRoute struct {
	Model     string `json:"model"`
	PrimaryID int    `json:"primary_id"`
	BackupID  int    `json:"backup_id"`
}

type DomesticModelRouteChannel struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

type DomesticModelRouting struct {
	DomesticModelRoute
	Channels []DomesticModelRouteChannel `json:"channels"`
}

func domesticModelRouteKey(name string) string {
	return fmt.Sprintf("%s%x", domesticModelRoutePrefix, sha256.Sum256([]byte(name)))
}

func GetDomesticModelRoute(name string) DomesticModelRoute {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[domesticModelRouteKey(name)]
	common.OptionMapRWMutex.RUnlock()

	var rule DomesticModelRoute
	if raw != "" && common.UnmarshalJsonStr(raw, &rule) == nil && rule.Model == name &&
		rule.PrimaryID > 0 && rule.BackupID >= 0 && rule.BackupID != rule.PrimaryID {
		return rule
	}
	return DomesticModelRoute{}
}

func domesticTextEndpoint(endpoint constant.EndpointType) bool {
	return slices.Contains([]constant.EndpointType{
		constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact, constant.EndpointTypeAnthropic, constant.EndpointTypeGemini,
	}, endpoint)
}

func DomesticChannelServesText(channel *Channel, name string, endpoint constant.EndpointType) bool {
	if channel.Status != common.ChannelStatusEnabled || channel.Type == constant.ChannelTypeTaskPlugin {
		return false
	}
	target, _, err := ResolveRelayModelMapping(channel.GetModelMapping(), name)
	if err != nil || !DomesticUpstreamModelAllowed(target) {
		return false
	}
	endpoints := common.GetEndpointTypesByChannelType(channel.Type, target)
	if common.IsImageGenerationModel(name) || common.IsImageGenerationModel(target) || slices.Contains(endpoints, constant.EndpointTypeOpenAIVideo) {
		return false
	}
	if constant.IsAdvancedCustomChannel(channel.Type) {
		config := channel.GetOtherSettings().AdvancedCustom
		if config == nil {
			return false
		}
		endpoints = config.SupportedEndpointTypesForModel(name)
	}
	for _, candidate := range endpoints {
		if domesticTextEndpoint(candidate) && (endpoint == "" || candidate == endpoint) {
			return true
		}
	}
	return false
}

func ListDomesticModelRouting() ([]DomesticModelRouting, error) {
	var channels []Channel
	if err := DB.Select("id", "name", "type", "status", "models", "model_mapping", "settings").
		Where("status = ?", common.ChannelStatusEnabled).Order("name, id").Find(&channels).Error; err != nil {
		return nil, err
	}
	byModel := make(map[string]DomesticModelRouting)
	for i := range channels {
		channel := &channels[i]
		for _, name := range channel.GetModels() {
			if DomesticModelFamily(name) == "" || !DomesticChannelServesText(channel, name, "") {
				continue
			}
			row := byModel[name]
			row.Model = name
			row.Channels = append(row.Channels, DomesticModelRouteChannel{ID: channel.Id, Name: channel.Name})
			byModel[name] = row
		}
	}

	common.OptionMapRWMutex.RLock()
	for key, raw := range common.OptionMap {
		if !strings.HasPrefix(key, domesticModelRoutePrefix) {
			continue
		}
		var rule DomesticModelRoute
		if common.UnmarshalJsonStr(raw, &rule) == nil && rule.PrimaryID > 0 {
			row := byModel[rule.Model]
			row.DomesticModelRoute = rule
			byModel[rule.Model] = row
		}
	}
	common.OptionMapRWMutex.RUnlock()

	rows := make([]DomesticModelRouting, 0, len(byModel))
	for _, row := range byModel {
		if row.Channels == nil {
			row.Channels = []DomesticModelRouteChannel{}
		}
		rows = append(rows, row)
	}
	slices.SortFunc(rows, func(a, b DomesticModelRouting) int { return strings.Compare(a.Model, b.Model) })
	return rows, nil
}

func SaveDomesticModelRoute(rule DomesticModelRoute) error {
	if strings.TrimSpace(rule.Model) != rule.Model || DomesticModelFamily(rule.Model) == "" ||
		len(rule.Model) > 255 || rule.PrimaryID < 0 || rule.BackupID < 0 ||
		(rule.BackupID > 0 && (rule.PrimaryID == 0 || rule.PrimaryID == rule.BackupID)) {
		return common.NewMessage("Select different eligible channels for this model.", nil)
	}
	for _, id := range []int{rule.PrimaryID, rule.BackupID} {
		if id == 0 {
			continue
		}
		channel, err := GetChannelById(id, false)
		if err != nil {
			return err
		}
		if !slices.Contains(channel.GetModels(), rule.Model) || !DomesticChannelServesText(channel, rule.Model, "") {
			return common.NewMessage("Select different eligible channels for this model.", nil)
		}
	}

	// Store a cleared rule in the existing option store so other instances
	// receive the clear through the same synchronization used for updates.
	raw, err := common.Marshal(rule)
	if err != nil {
		return err
	}
	return UpdateOptionsBulk(map[string]string{domesticModelRouteKey(rule.Model): string(raw)})
}
