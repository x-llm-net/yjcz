package service

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const domesticModelRouteContextKey = "domestic_model_route"

type DomesticModelRoutePlan struct {
	modelName string
	group     string
	endpoint  constant.EndpointType
	channelID int
	backupID  int
}

func domesticRoutingEndpoint(c *gin.Context) constant.EndpointType {
	if c.Request == nil || c.Request.Method != http.MethodPost ||
		!common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) {
		return ""
	}
	path := c.Request.URL.Path
	switch path {
	case "/v1/chat/completions":
		return constant.EndpointTypeOpenAI
	case "/v1/responses":
		return constant.EndpointTypeOpenAIResponse
	case "/v1/responses/compact":
		return constant.EndpointTypeOpenAIResponseCompact
	case "/v1/messages":
		return constant.EndpointTypeAnthropic
	}
	if strings.HasPrefix(path, "/v1beta/models/") &&
		(strings.HasSuffix(path, ":generateContent") || strings.HasSuffix(path, ":streamGenerateContent")) {
		return constant.EndpointTypeGemini
	}
	return ""
}

// Load the rule once and keep both attempts in the selected authorized group.
func selectDomesticModelRoute(c *gin.Context, modelName, tokenGroup string) (*model.Channel, string, bool) {
	endpoint := domesticRoutingEndpoint(c)
	if endpoint == "" {
		return nil, "", false
	}
	rule := model.GetDomesticModelRoute(modelName)
	if rule.PrimaryID == 0 {
		return nil, "", false
	}
	groups := []string{tokenGroup}
	if tokenGroup == "auto" {
		groups = GetRequestAutoGroups(c, common.GetContextKeyString(c, constant.ContextKeyUserGroup))
	}
	plan := DomesticModelRoutePlan{modelName: modelName, endpoint: endpoint}
	for _, group := range groups {
		plan.group = group
		channel := plan.eligibleChannel(c, rule.PrimaryID)
		if channel != nil {
			plan.channelID = channel.Id
			plan.backupID = rule.BackupID
			c.Set(domesticModelRouteContextKey, plan)
			if tokenGroup == "auto" {
				common.SetContextKey(c, constant.ContextKeyAutoGroup, group)
			}
			return channel, group, true
		}
	}
	for _, group := range groups {
		plan.group = group
		channel := plan.eligibleChannel(c, rule.BackupID)
		if channel != nil {
			plan.channelID = channel.Id
			c.Set(domesticModelRouteContextKey, plan)
			if tokenGroup == "auto" {
				common.SetContextKey(c, constant.ContextKeyAutoGroup, group)
			}
			RequestPolicy(c).AddEvent(PolicyEvent{ChannelID: channel.Id, Group: group, Decision: PolicyDecision{
				Action: "select", Reason: "preferred_channel_unavailable", Source: "model_routing",
			}})
			return channel, group, true
		}
	}
	return nil, tokenGroup, true
}

func GetDomesticModelRoutePlan(c *gin.Context) (DomesticModelRoutePlan, bool) {
	value, _ := c.Get(domesticModelRouteContextKey)
	plan, ok := value.(DomesticModelRoutePlan)
	return plan, ok
}

func (p DomesticModelRoutePlan) MaxRetries() int {
	if p.backupID == 0 {
		return 0
	}
	return 1
}

func (p DomesticModelRoutePlan) Channel(c *gin.Context, attempt int) (*model.Channel, string) {
	id := p.channelID
	if attempt > 0 {
		id = p.backupID
	}
	return p.eligibleChannel(c, id), p.group
}

func (p DomesticModelRoutePlan) eligibleChannel(c *gin.Context, id int) *model.Channel {
	if id == 0 || !model.IsChannelEnabledForGroupModel(p.group, p.modelName, id) {
		return nil
	}
	channel, err := model.CacheGetChannel(id)
	if err != nil || channel == nil || !model.DomesticChannelServesText(channel, p.modelName, p.endpoint) {
		return nil
	}
	if ok, _ := model.ChannelSatisfiesFilters(channel, p.modelName, GetChannelConstraints(c).Filters); !ok {
		return nil
	}
	return channel
}

func (p DomesticModelRoutePlan) DecideRetry(c *gin.Context, err *types.NewAPIError, retries int) PolicyDecision {
	stop := PolicyDecision{Action: "stop", Reason: "backup_channel_unavailable", Source: "model_routing"}
	if retries <= 0 {
		return stop
	}
	if c.Writer.Written() || c.Request.Context().Err() != nil {
		stop.Reason = "response_started_or_request_cancelled"
		return stop
	}
	source := RelayErrorSource(err)
	upstreamFailure := source == "upstream" && (err.StatusCode == http.StatusTooManyRequests || err.StatusCode >= 500)
	if types.IsSkipRetryError(err) || (source != "transport" && !upstreamFailure) {
		stop.Reason = "non_retryable_error"
		return stop
	}
	decision := DecideRelayRetry(c, err, retries)
	if decision.Action == "retry" {
		if p.eligibleChannel(c, p.backupID) == nil {
			return stop
		}
		decision.Source = "model_routing"
	}
	return decision
}
