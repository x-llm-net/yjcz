package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticWorkspaceError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusUnauthorized, common.NewMessage("Authentication required"))
	case errors.Is(err, model.ErrDomesticProjectName), errors.Is(err, model.ErrDomesticProjectDescription):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
	case errors.Is(err, model.ErrDomesticProjectDuplicate):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage(err.Error()))
	default:
		common.SysError("domestic workspace: " + err.Error())
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to access account workspace"))
	}
}

func GetDomesticWorkspace(c *gin.Context) {
	workspace, err := model.GetDomesticWorkspace(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, workspace)
}

func ListDomesticProjects(c *gin.Context) {
	workspace, err := model.GetDomesticWorkspace(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, workspace.Projects)
}

func CreateDomesticProject(c *gin.Context) {
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	project, err := model.CreateDomesticProject(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), body.Name, body.Description)
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, project)
}
