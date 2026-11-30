package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticKeyError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Project or API key not found"))
	case errors.Is(err, model.ErrDomesticKeyName):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Key name must contain 1 to 50 bytes"))
	case errors.Is(err, model.ErrDomesticKeyKind):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	case errors.Is(err, model.ErrDomesticKeyExpiry):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Expiration time cannot be earlier than current time"))
	case errors.Is(err, model.ErrDomesticProjectPermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("You do not have permission to perform this action."))
	case errors.Is(err, model.ErrDomesticKeyLimit):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Maximum number of tokens reached ({{max}})", map[string]any{"max": operation_setting.GetMaxUserTokens()}))
	default:
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to access project API keys"))
	}
}

func domesticKeyParam(c *gin.Context, name string) (int, bool) {
	value, err := strconv.Atoi(c.Param(name))
	if err != nil || value <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return 0, false
	}
	return value, true
}

func ListDomesticKeys(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	keys, err := model.ListDomesticKeys(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID)
	if err != nil {
		domesticKeyError(c, err)
		return
	}
	respondDomesticKeyList(c, keys)
}

func ListDomesticAccountKeys(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	keys, err := model.ListDomesticAccountKeys(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
		return
	}
	if err != nil {
		domesticKeyError(c, err)
		return
	}
	respondDomesticKeyList(c, keys)
}

func respondDomesticKeyList(c *gin.Context, keys []model.DomesticKeyView) {
	if err := model.FillDomesticKeyRecordedUsage(model.LOG_DB.WithContext(c.Request.Context()), keys); err != nil {
		common.SysError(common.LogText("domestic key usage summary failed: %v", err))
	}
	common.ApiSuccess(c, keys)
}

func CreateDomesticKey(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	var input struct {
		Name        string `json:"name"`
		Kind        string `json:"kind"`
		ExpiredTime *int64 `json:"expired_time"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	key, err := model.IssueDomesticKey(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID, input.Name, model.DomesticKeyOptions{
		Kind: input.Kind, ExpiredTime: input.ExpiredTime,
	})
	if err != nil {
		domesticKeyError(c, err)
		return
	}
	params := tokenAuditParams(c)
	params["id"], params["name"] = key.ID, key.Name
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	common.ApiSuccess(c, key)
}

func DisableDomesticKey(c *gin.Context) {
	revokeDomesticKey(c, model.DisableDomesticKey)
}

func DeleteDomesticKey(c *gin.Context) {
	revokeDomesticKey(c, model.DeleteDomesticKey)
}

func revokeDomesticKey(c *gin.Context, revoke func(*gorm.DB, int, int, int) (model.DomesticKeyView, error)) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	tokenID, ok := domesticKeyParam(c, "keyId")
	if !ok {
		return
	}
	key, err := revoke(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID, tokenID)
	if err != nil {
		domesticKeyError(c, err)
		return
	}
	params := tokenAuditParams(c)
	params["id"], params["name"], params["to"] = key.ID, key.Name, common.TokenStatusDisabled
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	common.ApiSuccess(c, key)
}
