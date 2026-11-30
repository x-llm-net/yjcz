package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticChannelModelTargetUsesTerminalMapping(t *testing.T) {
	for _, tc := range []struct {
		name    string
		model   string
		mapping string
		want    string
		allowed bool
	}{
		{"unmapped", "qwen-max", "", "qwen-max", true},
		{"opaque deployment", "qwen-max", `{"qwen-max":"ep-123"}`, "ep-123", true},
		{"proprietary alias", "qwen-max", `{"qwen-max":"vendor/internal-9"}`, "vendor/internal-9", true},
		{"direct self map", "qwen-max", `{"qwen-max":"qwen-max"}`, "qwen-max", true},
		{"terminal self map", "qwen-max", `{"qwen-max":"qwen-v3","qwen-v3":"qwen-v3"}`, "qwen-v3", true},
		{"foreign terminal", "qwen-max", `{"qwen-max":"route-alias","route-alias":"reseller/GPT-4o"}`, "reseller/GPT-4o", false},
		{"intermediate name resolved by configuration", "qwen-max", `{"qwen-max":"claude-route","claude-route":"qwen-v3"}`, "qwen-v3", true},
		{"reasoning fallback", "qwen-max@effort:high", `{"qwen-max":"google/gemini-2.5-pro"}`, "google/gemini-2.5-pro", false},
		{"exact mapping before reasoning fallback", "qwen-max@effort:high", `{"qwen-max@effort:high":"qwen-pro","qwen-max":"veo-3"}`, "qwen-pro", true},
		{"foreign video", "h3", `{"h3":"google/veo-3"}`, "google/veo-3", false},
		{"foreign image", "seedream", `{"seedream":"google/nano-banana-pro"}`, "google/nano-banana-pro", false},
		{"cyclic", "qwen-max", `{"qwen-max":"route-alias","route-alias":"qwen-max"}`, "", false},
		{"invalid mapping", "qwen-max", `{"qwen-max":1}`, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, directSelfMap, err := ResolveRelayModelMapping(tc.mapping, tc.model)
			if tc.want == "" {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
				assert.Equal(t, tc.want, got)
			}
			assert.Equal(t, tc.name == "direct self map", directSelfMap)
			assert.Equal(t, tc.allowed, DomesticChannelModelAllowed(tc.mapping, tc.model))
		})
	}
}
