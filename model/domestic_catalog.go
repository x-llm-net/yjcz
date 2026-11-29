package model

import (
	"regexp"
	"slices"
	"strings"
)

var domesticFamilies = []struct {
	family     string
	model      *regexp.Regexp
	namespaces []string
}{
	{"deepseek", regexp.MustCompile(`(?i)^deepseek-(chat|reasoner|r1|v[234]|coder)`), []string{"deepseek", "deepseek-ai"}},
	{"qwen", regexp.MustCompile(`(?i)^(qwen([2-5]|-|$)|qwq-|qvq-)`), []string{"qwen", "alibaba"}},
	{"kimi", regexp.MustCompile(`(?i)^(kimi-|moonshot-v)`), []string{"kimi", "moonshot", "moonshotai", "moonshot-ai"}},
	{"glm", regexp.MustCompile(`(?i)^(glm-[45]|cogview-|cogvideo-)`), []string{"z-ai", "zai", "thudm", "zhipu", "zhipuai"}},
	{"minimax", regexp.MustCompile(`(?i)^minimax-(m|text|speech|hailuo|music|video|image|h3(?:-max)?$)`), []string{"minimax", "minimaxai"}},
	{"doubao", regexp.MustCompile(`(?i)^(doubao-(seed|pro|lite|vision|embedding)|seedance-|seedream-)`), []string{"doubao", "bytedance", "bytedance-seed"}},
}

func DomesticModelFamily(name string) string {
	namespace, leaf, hasNamespace := strings.Cut(strings.ToLower(name), "/")
	if !hasNamespace {
		leaf = namespace
	}
	if strings.Contains(leaf, "/") {
		return ""
	}
	for _, family := range domesticFamilies {
		if family.model.MatchString(leaf) && (!hasNamespace || slices.Contains(family.namespaces, namespace)) {
			return family.family
		}
	}
	return ""
}

// DomesticListedPricing uses the live catalog of enabled abilities and published
// model metadata. Endpoint consumers receive only groups visible to the caller.
func DomesticListedPricing(groups []string) []Pricing {
	listed := []Pricing{}
	for _, price := range GetPricing() {
		if DomesticModelFamily(price.ModelName) == "" {
			continue
		}
		active := make([]string, 0, len(price.EnableGroup))
		for _, group := range price.EnableGroup {
			if slices.Contains(groups, group) {
				active = append(active, group)
			}
		}
		if len(active) > 0 {
			price.EnableGroup = active
			listed = append(listed, price)
		}
	}
	return listed
}

// DomesticModelListed intentionally matches a configured public ID exactly.
// Routing normalization and upstream model mappings are internal to the relay.
func DomesticModelListed(name string, groups []string) bool {
	if len(groups) == 0 || DomesticModelFamily(name) == "" {
		return false
	}
	for _, price := range GetPricing() {
		if price.ModelName == name {
			return slices.ContainsFunc(price.EnableGroup, func(group string) bool {
				return slices.Contains(groups, group)
			})
		}
	}
	return false
}
