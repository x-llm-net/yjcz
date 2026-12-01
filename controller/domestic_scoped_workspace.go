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
	if workspace.Membership.Role == "admin" {
		quota, err := model.GetUserQuota(workspace.Account.OwnerUserID, false)
		if err != nil {
			domesticWorkspaceError(c, err)
			return
		}
		common.ApiSuccess(c, struct {
			model.DomesticWorkspace
			BalanceQuota int `json:"balance_quota"`
		}{workspace, quota})
		return
	}
	common.ApiSuccess(c, workspace)
}

func UpdateDomesticAccountProfile(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	var body struct {
		Name   *string `json:"name"`
		Avatar *string `json:"avatar"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
	if err := common.DecodeJsonBody(c.Request.Body, &body); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	account, err := model.UpdateDomesticAccountProfile(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, body.Name, body.Avatar)
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
	case errors.Is(err, model.ErrEnterprisePermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("Account settings cannot be changed by this member"))
	case errors.Is(err, model.ErrDomesticAccountProfile), errors.Is(err, model.ErrDomesticAccountName), errors.Is(err, model.ErrDomesticAccountAvatar):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
	case err != nil:
		domesticWorkspaceError(c, err)
	default:
		common.ApiSuccess(c, account)
	}
}
