package controller

import (
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func LocateDomesticUsage(c *gin.Context) {
	query, err := url.ParseQuery(c.Request.URL.RawQuery)
	requestID, taskID := strings.TrimSpace(query.Get("request_id")), strings.TrimSpace(query.Get("task_id"))
	if err != nil || len(query) != 1 ||
		(len(query["request_id"]) != 1 && len(query["task_id"]) != 1) ||
		(requestID == "" && taskID == "") {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}

	ctx := c.Request.Context()
	result, err := model.LocateDomesticUsage(model.DB.WithContext(ctx), model.LOG_DB.WithContext(ctx), c.GetInt("id"), requestID, taskID)
	if errors.Is(err, model.ErrDomesticUsageQuery) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load usage records"))
		return
	}
	common.ApiSuccess(c, result)
}
