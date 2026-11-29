package router

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCreatedChannelServesDomesticKeyImmediately(t *testing.T) {
	harness := newRelayHarness(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Model{}, &model.Vendor{}, &model.AuditLog{}, &model.SystemTask{}))
	require.NoError(t, model.MigrateDomesticDiscounts(model.DB))
	t.Cleanup(model.InvalidatePricingCache)

	workspace, err := model.GetDomesticWorkspace(model.DB, harness.userID)
	require.NoError(t, err)
	key, err := model.IssueDomesticKey(model.DB, harness.userID, workspace.Projects[0].ID, "channel launch")
	require.NoError(t, err)

	// The router fixture never starts NodeSync, so only the create handler can
	// publish routes. Start with an empty routing index.
	const name = "deepseek-chat"
	model.InitChannelCache()

	admin := gin.New()
	// The fixture supplies a root identity. The AddChannel handler still
	// validates and persists the channel through the normal creation path.
	admin.POST("/api/channel/", func(c *gin.Context) {
		c.Set("id", harness.userID)
		c.Set("role", common.RoleRootUser)
	}, controller.AddChannel)
	create := func(channelName, group string, status int) {
		t.Helper()
		channel := &model.Channel{
			Type: constant.ChannelTypeAdvancedCustom, Name: channelName, Key: "fixture-key",
			Status: status, Models: name, Group: group, BaseURL: &harness.upstream.URL,
		}
		channel.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: []dto.AdvancedCustomRoute{{IncomingPath: "/v1/chat/completions", UpstreamPath: "/supplier/chat"}},
		}})
		body, err := common.Marshal(controller.AddChannelRequest{Mode: "single", Channel: channel})
		require.NoError(t, err)
		request := httptest.NewRequest(http.MethodPost, "/api/channel/", strings.NewReader(string(body)))
		request.Header.Set("Content-Type", "application/json")
		reply := httptest.NewRecorder()
		admin.ServeHTTP(reply, request)
		require.Equal(t, http.StatusOK, reply.Code)
		var result struct {
			Success bool `json:"success"`
			Data    struct {
				ID int `json:"id"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(reply.Body.Bytes(), &result))
		require.True(t, result.Success, reply.Body.String())
		require.Positive(t, result.Data.ID)
	}
	relayRequest := func(method, path, body string) *http.Response {
		t.Helper()
		request, err := http.NewRequest(method, harness.gateway.URL+path, strings.NewReader(body))
		require.NoError(t, err)
		request.Header.Set("Authorization", "Bearer "+key.Key)
		request.Header.Set("Content-Type", "application/json")
		response, err := harness.gateway.Client().Do(request)
		require.NoError(t, err)
		t.Cleanup(func() { _ = response.Body.Close() })
		return response
	}
	const chat = `{"model":"deepseek-chat","messages":[{"role":"user","content":"first request"}]}`

	create("Disabled channel", "default", common.ChannelStatusManuallyDisabled)
	create("Other group channel", "separate", common.ChannelStatusEnabled)
	assert.Equal(t, http.StatusNotFound, relayRequest(http.MethodGet, "/v1/models/"+name, "").StatusCode)
	assert.Equal(t, http.StatusForbidden, relayRequest(http.MethodPost, "/v1/chat/completions", chat).StatusCode)
	require.Empty(t, harness.upstream.captured())

	create("Customer channel", "default", common.ChannelStatusEnabled)
	details := relayRequest(http.MethodGet, "/v1/models/"+name, "")
	require.Equal(t, http.StatusOK, details.StatusCode)
	var discovered dto.OpenAIModels
	require.NoError(t, common.DecodeJson(details.Body, &discovered))
	assert.Equal(t, name, discovered.Id)
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, discovered.SupportedEndpointTypes)

	actual := relayRequest(http.MethodPost, "/v1/chat/completions", chat)
	require.Equal(t, http.StatusOK, actual.StatusCode, "the first call must work before any background reload")
	var completion struct {
		ID string `json:"id"`
	}
	require.NoError(t, common.DecodeJson(actual.Body, &completion))
	assert.Equal(t, "chatcmpl-1", completion.ID)
	requests := harness.upstream.captured()
	require.Len(t, requests, 1)
	assert.Equal(t, "/supplier/chat", requests[0].URL)
	assert.Contains(t, requests[0].Body, name)

	harness.waitIdle(t)
}
