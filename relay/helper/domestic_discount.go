package helper

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

// FreezeDomesticDiscount resolves the settlement account's price once, even
// when a task's upstream attempts come from different channels.
func FreezeDomesticDiscount(c *gin.Context, info *relaycommon.RelayInfo) error {
	if !common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) {
		return nil
	}
	if info.DomesticDiscountBasisPoints != 0 {
		return nil
	}
	basisPoints, err := model.LookupDomesticEffectiveModelDiscount(model.DB.WithContext(c.Request.Context()), info.UserId, info.OriginModelName, info.StartTime.Unix())
	if err != nil {
		common.SysError(common.LogText("failed to resolve account model discount (user_id=%d): %v", info.UserId, err))
		return errors.New("Account model price is temporarily unavailable")
	}
	info.DomesticDiscountBasisPoints = basisPoints
	common.SetContextKey(c, constant.ContextKeyDomesticDiscountBasisPoints, basisPoints)
	return nil
}
