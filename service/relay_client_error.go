package service

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// RelayClientOpenAIError formats an error for the client without changing the
// error used for retries, billing, and operator diagnostics.
func RelayClientOpenAIError(c *gin.Context, err *types.NewAPIError) types.OpenAIError {
	if publicErr, ok := domesticRelayClientError(c, err); ok {
		return publicErr
	}
	return err.ToOpenAIError(common.UpstreamAddresses(c)...)
}

func RelayClientClaudeError(c *gin.Context, err *types.NewAPIError) types.ClaudeError {
	if publicErr, ok := domesticRelayClientError(c, err); ok {
		return types.ClaudeError{Message: publicErr.Message, Type: publicErr.Type}
	}
	return err.ToClaudeError(common.UpstreamAddresses(c)...)
}

func domesticRelayClientError(c *gin.Context, err *types.NewAPIError) (types.OpenAIError, bool) {
	if !common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) {
		return types.OpenAIError{}, false
	}
	if RelayErrorSource(err) == "local" && err.GetErrorCode() != types.ErrorCodeGetChannelFailed {
		return types.OpenAIError{}, false
	}

	messageKey := i18n.MsgDomesticModelTemporarilyUnavailable
	publicErr := types.OpenAIError{Type: "api_error", Code: "model_service_error"}
	switch err.GetErrorCode() {
	case types.ErrorCodeSensitiveWordsDetected, types.ErrorCodePromptBlocked,
		"content_filter", "content_policy_violation", "safety":
		messageKey = i18n.MsgDomesticModelContentBlocked
		publicErr.Type = "invalid_request_error"
		publicErr.Code = string(types.ErrorCodePromptBlocked)
	}
	publicErr.Message = i18n.T(c, messageKey)
	if requestID := c.GetString(common.RequestIdKey); requestID != "" {
		publicErr.Message = common.MessageWithRequestId(publicErr.Message, requestID)
	}
	return publicErr, true
}
