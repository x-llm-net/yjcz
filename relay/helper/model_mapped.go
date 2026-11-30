package helper

import (
	"errors"

	rootcommon "github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

func ModelMappedHelper(c *gin.Context, info *relaycommon.RelayInfo, request dto.Request) error {
	if info.ChannelMeta == nil {
		info.ChannelMeta = &relaycommon.ChannelMeta{}
	}

	modelMapping := c.GetString("model_mapping")
	target, directSelfMap, err := model.ResolveRelayModelMapping(modelMapping, info.OriginModelName)
	if err != nil {
		return err
	}
	if rootcommon.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) && !model.DomesticUpstreamModelAllowed(target) {
		return errors.New("model is not available")
	}
	if directSelfMap {
		info.IsModelMapped = false
		return nil
	}
	if target != info.OriginModelName {
		info.IsModelMapped = true
	}
	if info.IsModelMapped && modelMapping != "" && modelMapping != "{}" {
		info.UpstreamModelName = target
	}

	if request != nil {
		request.SetModelName(info.UpstreamModelName)
	}
	return nil
}
