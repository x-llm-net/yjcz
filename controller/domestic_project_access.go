package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticProjectAccessError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Project or registered user not found"))
	case errors.Is(err, model.ErrDomesticProjectPermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("You do not have permission to perform this action."))
	case errors.Is(err, model.ErrDomesticProjectRole):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	default:
		common.SysError("domestic project access: " + err.Error())
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to access account workspace"))
	}
}

func ListDomesticProjectMembers(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	members, err := model.ListDomesticProjectMembers(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID)
	if err != nil {
		domesticProjectAccessError(c, err)
		return
	}
	common.ApiSuccess(c, members)
}

func SetDomesticProjectMemberRole(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	userID, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	var input struct {
		Role string `json:"role"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		domesticProjectAccessError(c, model.ErrDomesticProjectRole)
		return
	}
	if err := model.SetDomesticProjectMemberRole(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID, userID, input.Role); err != nil {
		domesticProjectAccessError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func RemoveDomesticProjectMember(c *gin.Context) {
	projectID, ok := domesticKeyParam(c, "projectId")
	if !ok {
		return
	}
	userID, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	if err := model.RemoveDomesticProjectMember(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), projectID, userID); err != nil {
		domesticProjectAccessError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
