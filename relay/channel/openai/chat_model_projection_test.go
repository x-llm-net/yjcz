package openai

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChatCompletionModelProjection(t *testing.T) {
	const upstreamBody = `{"id":"chatcmpl-alias","model":"qwen-max-2025-01-25","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10},"vendor_field":{"model":"literal","number":9007199254740993}}`

	for _, tc := range []struct {
		name        string
		projectKey  bool
		mapped      bool
		forceFormat bool
		wantModel   string
	}{
		{name: "mapped project key", projectKey: true, mapped: true, wantModel: "qwen-max-latest"},
		{name: "force formatted", projectKey: true, mapped: true, forceFormat: true, wantModel: "qwen-max-latest"},
		{name: "operator key", mapped: true, wantModel: "qwen-max-2025-01-25"},
		{name: "unmapped project key", projectKey: true, wantModel: "qwen-max-2025-01-25"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			if tc.projectKey {
				common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
			}
			info := &relaycommon.RelayInfo{
				OriginModelName: "qwen-max-latest",
				RelayMode:       relayconstant.RelayModeChatCompletions,
				RelayFormat:     types.RelayFormatOpenAI,
				ChannelMeta: &relaycommon.ChannelMeta{
					UpstreamModelName: "qwen-max",
					IsModelMapped:     tc.mapped,
					ChannelSetting:    dto.ChannelSettings{ForceFormat: tc.forceFormat},
				},
			}

			usage, apiErr := OpenaiHandler(c, info, &http.Response{
				StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(upstreamBody)),
			})
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			require.NotNil(t, info.ResponseModel)

			var response dto.OpenAITextResponse
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.Equal(t, tc.wantModel, response.Model)
			assert.Equal(t, "chatcmpl-alias", response.Id)
			assert.Equal(t, 10, usage.TotalTokens)
			assert.Equal(t, usage.TotalTokens, response.Usage.TotalTokens)
			assert.Equal(t, "qwen-max-2025-01-25", info.ResponseModel.ReturnedModel)
			if !tc.forceFormat {
				assert.Contains(t, recorder.Body.String(), `"vendor_field":{"model":"literal","number":9007199254740993}`)
			}
		})
	}
}

func TestChatCompletionStreamModelProjection(t *testing.T) {
	const contentFrame = `{"id":"chatcmpl-alias","model":"qwen-max-2025-01-25","object":"chat.completion.chunk","created":1700000000,"choices":[{"index":0,"delta":{"content":"hello"}}],"vendor_field":{"model":"literal"}}`
	const stopFrame = `{"id":"chatcmpl-alias","model":"qwen-max-2025-01-25","object":"chat.completion.chunk","created":1700000000,"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`
	const usageFrame = `{"id":"chatcmpl-alias","model":"qwen-max-2025-01-25","object":"chat.completion.chunk","created":1700000000,"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}}`

	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	for _, tc := range []struct {
		name        string
		forceFormat bool
		upstreamSSE string
	}{
		{name: "synthetic usage", upstreamSSE: "data: " + contentFrame + "\n\ndata: " + stopFrame + "\n\ndata: [DONE]\n\n"},
		{name: "upstream usage with force format", forceFormat: true, upstreamSSE: "data: " + contentFrame + "\n\ndata: " + stopFrame + "\n\ndata: " + usageFrame + "\n\ndata: [DONE]\n\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
			info := &relaycommon.RelayInfo{
				OriginModelName:    "qwen-max-latest",
				RelayMode:          relayconstant.RelayModeChatCompletions,
				RelayFormat:        types.RelayFormatOpenAI,
				ShouldIncludeUsage: true,
				IsStream:           true,
				DisablePing:        true,
				ChannelMeta: &relaycommon.ChannelMeta{
					UpstreamModelName: "qwen-max",
					IsModelMapped:     true,
					ChannelSetting:    dto.ChannelSettings{ForceFormat: tc.forceFormat},
				},
			}
			info.SetEstimatePromptTokens(7)

			usage, apiErr := OaiStreamHandler(c, info, &http.Response{
				StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(tc.upstreamSSE)),
			})
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			require.NotNil(t, info.ResponseModel)

			frames := strings.Split(strings.TrimSpace(recorder.Body.String()), "\n\n")
			require.Len(t, frames, 4)
			assert.Equal(t, "data: [DONE]", frames[3])

			var chunks [3]dto.ChatCompletionsStreamResponse
			for i := range chunks {
				payload, ok := strings.CutPrefix(frames[i], "data: ")
				require.True(t, ok)
				require.NoError(t, common.UnmarshalJsonStr(payload, &chunks[i]))
				assert.Equal(t, "qwen-max-latest", chunks[i].Model)
				assert.Equal(t, "chatcmpl-alias", chunks[i].Id)
			}
			if !tc.forceFormat {
				assert.Contains(t, frames[0], `"vendor_field":{"model":"literal"}`)
			}
			require.Len(t, chunks[0].Choices, 1)
			assert.Equal(t, "hello", chunks[0].Choices[0].Delta.GetContentString())
			require.Len(t, chunks[1].Choices, 1)
			require.NotNil(t, chunks[1].Choices[0].FinishReason)
			assert.Equal(t, "stop", *chunks[1].Choices[0].FinishReason)
			assert.Empty(t, chunks[2].Choices)
			require.NotNil(t, chunks[2].Usage)
			assert.Equal(t, 7, chunks[2].Usage.PromptTokens)
			assert.Equal(t, usage.TotalTokens, chunks[2].Usage.TotalTokens)
			assert.Equal(t, "qwen-max-2025-01-25", info.ResponseModel.ReturnedModel)
		})
	}
}
