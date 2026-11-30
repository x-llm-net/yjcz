package openai

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

func projectResponsesModel(c *gin.Context, info *relaycommon.RelayInfo, payload []byte, path string) ([]byte, error) {
	if info.RelayMode != relayconstant.RelayModeResponses || info.RelayFormat != types.RelayFormatOpenAIResponses ||
		info.ChannelMeta == nil {
		return payload, nil
	}
	return helper.ProjectDomesticResponseModel(c, info, payload, path)
}

func OaiResponsesHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	// read response body
	var responsesResponse dto.OpenAIResponsesResponse
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	err = common.Unmarshal(responseBody, &responsesResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := responsesResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.ObserveResponseModel(responsesResponse.Model)
	responseBody = rewriteSGLangResponsesCreatedAt(info, responseBody, "created_at", responsesResponse.CreatedAt)
	clientBody, err := projectResponsesModel(c, info, responseBody, "model")
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	// 写入新的 response body
	service.IOCopyBytesGracefully(c, resp, clientBody)

	// compute usage
	usage := &dto.Usage{}
	service.ApplyResponsesUsage(usage, responsesResponse.Usage)
	// Count actual tool invocations from Output (not tool declarations).
	for _, output := range responsesResponse.Output {
		switch output.Type {
		case dto.BuildInCallWebSearchCall:
			info.CountBillableToolCall(dto.BuildInCallWebSearchCall, "")
		case dto.BuildInCallFileSearchCall:
			info.CountBillableToolCall(dto.BuildInCallFileSearchCall, "")
		case dto.BuildInCallFunctionCall:
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, output.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	imageCounter := &relaycommon.ImageGenerationCallCounter{}
	for i := range responsesResponse.Output {
		imageCounter.Observe(&responsesResponse.Output[i], &i)
	}
	imageCounter.Commit(info)

	return usage, nil
}

func OaiResponsesStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse)
	}

	defer service.CloseResponseBodyGracefully(resp)

	accumulator := service.NewResponsesUsageAccumulator(info)

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {

		// 检查当前数据是否包含 completed 状态和 usage 信息
		var streamResponse dto.ResponsesStreamResponse
		if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
			logger.LogError(c, common.LogText("failed to unmarshal stream response: %s", err.Error()))
			sr.Error(err)
			return
		}
		if streamResponse.Response != nil {
			data = string(rewriteSGLangResponsesCreatedAt(info, []byte(data), "response.created_at", streamResponse.Response.CreatedAt))
		}
		accumulator.Observe(&streamResponse, common.StringToByteSlice(data))
		if streamResponse.Response != nil {
			clientBody, err := projectResponsesModel(c, info, common.StringToByteSlice(data), "response.model")
			if err != nil {
				sr.Stop(err)
				return
			}
			data = string(clientBody)
		}
		if common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) {
			clientData, err := projectResponsesStreamFailure(c, streamResponse, data)
			if err != nil {
				sr.Stop(err)
				return
			}
			data = clientData
		}
		if err := helper.ResponseChunkData(c, streamResponse, data); err != nil {
			sr.Stop(err)
			return
		}
		if (streamResponse.Type == "response.completed" || streamResponse.Type == "response.done") &&
			streamResponse.Response != nil && info.StreamStatus.ResponseOutcome() == string(relaycommon.ResponseOutcomeCompleted) {
			sr.Done()
		}
	})

	common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, info.StreamStatus)
	info.StreamStatus.RequireTerminal()
	return accumulator.Finish(), nil
}

// Project only the client frame. The usage accumulator receives the original
// event, including the provider error code used for operator diagnostics.
func projectResponsesStreamFailure(c *gin.Context, event dto.ResponsesStreamResponse, data string) (string, error) {
	failureEvent := event.Type == "error" || event.Type == "response.error" || event.Type == "response.failed"
	var nestedError *types.OpenAIError
	if event.Response != nil {
		nestedError = event.Response.GetOpenAIError()
	}
	if !failureEvent && nestedError == nil {
		return data, nil
	}

	providerError := types.OpenAIError{Code: event.Code}
	if nestedError != nil {
		providerError = *nestedError
	} else if raw := ojson.Get(data, "error"); raw.IsObject() {
		_ = common.UnmarshalJsonStr(raw.Raw, &providerError)
	}
	code, _ := providerError.Code.(string)
	if code == "" {
		code = providerError.Type
	}
	providerError.Code = code
	publicError := service.RelayClientOpenAIError(c, types.WithOpenAIError(providerError, http.StatusInternalServerError))

	if !failureEvent {
		errorBody, err := common.Marshal(gin.H{"code": publicError.Code, "message": publicError.Message})
		if err != nil {
			return "", err
		}
		return ojson.SetRaw(data, "response.error", string(errorBody))
	}

	frame := gin.H{"type": event.Type}
	if event.SequenceNumber != nil {
		frame["sequence_number"] = *event.SequenceNumber
	}
	if event.Response == nil {
		frame["code"] = publicError.Code
		frame["message"] = publicError.Message
		frame["param"] = nil
	} else {
		errorBody, err := common.Marshal(gin.H{"code": publicError.Code, "message": publicError.Message})
		if err != nil {
			return "", err
		}
		response, err := ojson.SetRaw(ojson.Get(data, "response").Raw, "error", string(errorBody))
		if err != nil {
			return "", err
		}
		frame["response"] = json.RawMessage(response)
	}
	projected, err := common.Marshal(frame)
	return string(projected), err
}

func rewriteSGLangResponsesCreatedAt(info *relaycommon.RelayInfo, payload []byte, path string, createdAt dto.IntValue) []byte {
	if info.GetChannelType() != constant.ChannelTypeSGLang {
		return payload
	}
	if !ojson.GetBytes(payload, path).Exists() {
		return payload
	}
	patched, err := ojson.SetBytes(payload, path, int(createdAt))
	if err != nil {
		return payload
	}
	return patched
}
