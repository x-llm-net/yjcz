package middleware

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

func DomesticCampaignPreviewRateLimit() func(c *gin.Context) {
	if !common.CriticalRateLimitEnable {
		return defNext
	}
	return rateLimitFactory(common.CriticalRateLimitNum, common.CriticalRateLimitDuration, "DCP")
}
