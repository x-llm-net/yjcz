package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func GetDomesticProjectUsage(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	respondDomesticUsage(c, projectID, 0)
}

func GetDomesticAccountUsage(c *gin.Context) { respondDomesticUsage(c, 0, 0) }

func GetDomesticScopedUsage(c *gin.Context) {
	if id, ok := domesticKeyParam(c, "accountId"); ok {
		respondDomesticUsage(c, 0, id)
	}
}

func respondDomesticUsage(c *gin.Context, projectID, accountID int) {
	var input struct {
		Start                int64  `form:"start_timestamp"`
		End                  int64  `form:"end_timestamp"`
		TokenID              *int   `form:"token_id" binding:"omitempty,gt=0"`
		MemberID             *int   `form:"member_id" binding:"omitempty,gt=0"`
		Model                string `form:"model_name"`
		RequestID            string `form:"request_id"`
		TaskID               string `form:"task_id"`
		Page                 int    `form:"page,default=1"`
		PageSize             int    `form:"page_size,default=20"`
		Daily                bool   `form:"daily"`
		ProjectSummary       bool   `form:"project_summary"`
		ModelSummary         bool   `form:"model_summary"`
		SkipFilterOptions    bool   `form:"skip_filter_options"`
		IncludeRecordedError bool   `form:"include_recorded_error"`
	}
	if err := c.ShouldBindQuery(&input); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	ctx := c.Request.Context()
	query := model.DomesticUsageQuery{
		AccountID: accountID, StartTimestamp: input.Start, EndTimestamp: input.End,
		TokenID: input.TokenID, MemberID: input.MemberID, ModelName: input.Model, RequestID: input.RequestID, TaskID: input.TaskID,
		Page: input.Page, PageSize: input.PageSize, Daily: input.Daily,
		ProjectSummary:       input.ProjectSummary,
		ModelSummary:         input.ModelSummary,
		SkipFilterOptions:    input.SkipFilterOptions,
		IncludeRecordedError: input.IncludeRecordedError,
	}
	data, err := model.GetDomesticUsage(model.DB.WithContext(ctx), model.LOG_DB.WithContext(ctx), c.GetInt("id"), projectID, query)
	if errors.Is(err, model.ErrDomesticUsageQuery) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			message := "Project not found"
			if accountID > 0 {
				message = "Account not found"
			}
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage(message))
			return
		}
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load usage records"))
		return
	}
	common.ApiSuccess(c, data)
}
