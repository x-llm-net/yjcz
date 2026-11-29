package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func ListDomesticWorkspaces(c *gin.Context) {
	choices, err := model.ListDomesticWorkspaces(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, choices)
}

func GetDomesticScopedWorkspace(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	workspace, err := model.GetDomesticScopedWorkspace(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
		return
	}
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, workspace)
}
