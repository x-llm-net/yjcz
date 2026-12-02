package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func ListDomesticModelRouting(c *gin.Context) {
	rows, err := model.ListDomesticModelRouting()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, rows)
}

func SaveDomesticModelRouting(c *gin.Context) {
	var rule model.DomesticModelRoute
	if err := common.UnmarshalBodyReusable(c, &rule); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.SaveDomesticModelRoute(&rule); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "domestic.model_routing.update", map[string]any{
		"model": rule.Model, "primary_id": rule.PrimaryID, "backup_ids": rule.BackupIDs,
	})
	common.ApiSuccess(c, rule)
}
