package helper

import (
	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

// ProjectDomesticResponseModel presents the public model in a mapped project
// response. Callers should use the original payload for observation and usage.
func ProjectDomesticResponseModel(c *gin.Context, info *relaycommon.RelayInfo, payload []byte, path string) ([]byte, error) {
	if info.ChannelMeta == nil || !info.IsModelMapped || info.OriginModelName == "" ||
		!common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) || !ojson.GetBytes(payload, path).Exists() {
		return payload, nil
	}
	return ojson.SetBytes(payload, path, info.OriginModelName)
}
