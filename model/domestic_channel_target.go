package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	hostreasoning "github.com/QuantumNous/new-api/setting/reasoning"
)

// ResolveRelayModelMapping follows a channel's explicit and reasoning-base
// mappings in the same order as relay request conversion.
func ResolveRelayModelMapping(raw, name string) (target string, directSelfMap bool, err error) {
	if raw == "" || raw == "{}" {
		return name, false, nil
	}
	var mapping map[string]string
	if err := common.UnmarshalJsonStr(raw, &mapping); err != nil {
		return "", false, errors.New("unmarshal_model_mapping_failed")
	}
	current := name
	visited := map[string]bool{current: true}
	for {
		next := mapping[current]
		if next == "" {
			if base := hostreasoning.BaseModelName(current); base != current {
				next = mapping[base]
			}
		}
		if next == "" {
			return current, false, nil
		}
		if next == current {
			return current, current == name, nil
		}
		if visited[next] {
			return "", false, errors.New("model_mapping_contains_cycle")
		}
		visited[next] = true
		current = next
	}
}

// DomesticChannelModelAllowed rejects malformed mappings and known foreign
// terminal model names. A deployment ID or private alias needs operator evidence.
func DomesticChannelModelAllowed(rawMapping, modelName string) bool {
	target, _, err := ResolveRelayModelMapping(rawMapping, modelName)
	return err == nil && DomesticUpstreamModelAllowed(target)
}

// DomesticUpstreamModelAllowed classifies recognizable model IDs only. The
// resolved model's leaf may follow a provider or reseller namespace.
func DomesticUpstreamModelAllowed(modelName string) bool {
	name := strings.ToLower(strings.TrimSpace(modelName))
	if slash := strings.LastIndexByte(name, '/'); slash >= 0 {
		name = name[slash+1:]
	}
	for _, prefix := range []string{
		"gpt-", "chatgpt-", "claude-", "gemini-", "gemma-", "grok-", "dall-e-", "sora-", "veo-", "imagen-", "llama-", "mistral-", "mixtral-", "text-embedding-3-",
	} {
		if strings.HasPrefix(name, prefix) {
			return false
		}
	}
	series, _, _ := strings.Cut(name, "@")
	if series == "nano-banana" || strings.HasPrefix(series, "nano-banana-") {
		return false
	}
	series, _, _ = strings.Cut(series, "-")
	return series != "o1" && series != "o3" && series != "o4" && series != "sora"
}
