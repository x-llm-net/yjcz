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
	case errors.Is(err, model.ErrDomesticProjectMembers):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Project or registered user not found"))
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
	createDomesticProject(c, 0)
}

func CreateDomesticScopedProject(c *gin.Context) {
	if id, ok := domesticKeyParam(c, "accountId"); ok {
		createDomesticProject(c, id)
	}
}

func UpdateDomesticProjectMetadata(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	var body struct {
		Name        string  `json:"name"`
		Description *string `json:"description"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	project, err := model.UpdateDomesticProjectMetadata(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID, body.Name, body.Description)
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Project not found"))
	case errors.Is(err, model.ErrDomesticProjectPermission):
		domesticProjectAccessError(c, err)
	case err != nil:
		domesticWorkspaceError(c, err)
	default:
		common.ApiSuccess(c, project)
	}
}

func createDomesticProject(c *gin.Context, accountID int) {
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		MemberIDs   []int  `json:"member_ids"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	db := model.DB.WithContext(c.Request.Context())
	var project model.DomesticProject
	var err error
	if accountID > 0 {
		project, err = model.CreateDomesticScopedProject(db, c.GetInt("id"), accountID, body.Name, body.Description, body.MemberIDs...)
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
			return
		case errors.Is(err, model.ErrDomesticProjectPermission):
			domesticProjectAccessError(c, err)
			return
		}
	} else {
		project, err = model.CreateDomesticProject(db, c.GetInt("id"), body.Name, body.Description, body.MemberIDs...)
	}
	if err != nil {
		domesticWorkspaceError(c, err)
		return
	}
	common.ApiSuccess(c, project)
}
