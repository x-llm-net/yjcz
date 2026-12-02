package controller

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func enterpriseResponse(c *gin.Context, data any, err error) {
	c.Header("Cache-Control", "no-store")
	if err == nil {
		common.ApiSuccess(c, data)
		return
	}
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Enterprise record or registered user not found"))
	case errors.Is(err, model.ErrEnterpriseInput):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid enterprise application or invitation details"))
	case errors.Is(err, model.ErrEnterprisePermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("Enterprise operation is not permitted"))
	case errors.Is(err, model.ErrEnterpriseConflict):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("The enterprise record has already changed"))
	default:
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to access enterprise records"))
	}
}

func GetDomesticEnterprise(c *gin.Context) {
	data, err := model.GetDomesticEnterprise(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	enterpriseResponse(c, data, err)
}
func ApplyDomesticEnterprise(c *gin.Context) {
	var body struct {
		CompanyName string `json:"company_name"`
		CreditCode  string `json:"credit_code"`
	}
	if c.ShouldBindJSON(&body) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	data, err := model.ApplyDomesticEnterprise(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), body.CompanyName, body.CreditCode)
	enterpriseResponse(c, data, err)
}
func ListDomesticEnterpriseApplications(c *gin.Context) {
	if c.GetInt("role") != common.RoleRootUser {
		enterpriseResponse(c, nil, model.ErrEnterprisePermission)
		return
	}
	before, err := strconv.Atoi(c.DefaultQuery("before_id", "0"))
	if err != nil || before < 0 {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	data, err := model.ListDomesticEnterpriseApplications(model.DB.WithContext(c.Request.Context()), before)
	enterpriseResponse(c, data, err)
}
func ReviewDomesticEnterprise(c *gin.Context) {
	if c.GetInt("role") != common.RoleRootUser {
		enterpriseResponse(c, nil, model.ErrEnterprisePermission)
		return
	}
	id, ok := domesticKeyParam(c, "applicationId")
	if !ok {
		return
	}
	var body struct {
		Decision string `json:"decision"`
		Reason   string `json:"reason"`
	}
	if c.ShouldBindJSON(&body) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	reviewerID := c.GetInt("id")
	data, err := model.ReviewDomesticEnterprise(model.DB.WithContext(c.Request.Context()), reviewerID, id, body.Decision, body.Reason)
	enterpriseResponse(c, data, err)
	if err == nil {
		recordManageAudit(c, "domestic.enterprise_review", model.AuditFields{
			"application_id": id,
			"account_id":     data.AccountID,
			"decision":       body.Decision,
			"self_review":    data.ApplicantUserID == reviewerID,
		})
	}
}
func ListDomesticMembers(c *gin.Context) {
	data, err := model.ListDomesticMembers(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	enterpriseResponse(c, data, err)
}
func InviteDomesticMember(c *gin.Context) {
	var body struct {
		Username string `json:"username"`
		Role     string `json:"role"`
	}
	if c.ShouldBindJSON(&body) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	data, err := model.InviteDomesticMember(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), body.Username, body.Role)
	enterpriseResponse(c, data, err)
}
func ListMyDomesticInvitations(c *gin.Context) {
	data, err := model.ListMyDomesticInvitations(model.DB.WithContext(c.Request.Context()), c.GetInt("id"))
	enterpriseResponse(c, data, err)
}
func RespondDomesticInvitation(c *gin.Context) {
	id, ok := domesticKeyParam(c, "invitationId")
	if !ok {
		return
	}
	var body struct {
		Decision string `json:"decision"`
	}
	if c.ShouldBindJSON(&body) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	data, err := model.RespondDomesticInvitation(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), id, body.Decision)
	enterpriseResponse(c, data, err)
}
func RevokeDomesticInvitation(c *gin.Context) {
	id, ok := domesticKeyParam(c, "invitationId")
	if !ok {
		return
	}
	err := model.RevokeDomesticInvitation(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), id)
	enterpriseResponse(c, nil, err)
}
func RemoveDomesticMember(c *gin.Context) {
	id, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	err := model.RemoveDomesticMember(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), id)
	enterpriseResponse(c, nil, err)
}

func ListDomesticAccountMembers(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	data, err := model.ListDomesticAccountMembers(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID)
	enterpriseResponse(c, data, err)
}

func SearchDomesticInviteUsernames(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	data, err := model.SearchDomesticInviteUsernames(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, c.Query("keyword"))
	enterpriseResponse(c, data, err)
}

func InviteDomesticAccountMember(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	var body struct {
		Username string `json:"username"`
		Role     string `json:"role"`
	}
	if c.ShouldBindJSON(&body) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	data, err := model.InviteDomesticAccountMember(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, body.Username, body.Role)
	enterpriseResponse(c, data, err)
}

func RevokeDomesticAccountInvitation(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	invitationID, ok := domesticKeyParam(c, "invitationId")
	if !ok {
		return
	}
	err := model.RevokeDomesticAccountInvitation(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, invitationID)
	enterpriseResponse(c, nil, err)
}

func RemoveDomesticAccountMember(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	userID, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	err := model.RemoveDomesticAccountMember(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, userID)
	enterpriseResponse(c, nil, err)
}

func SetDomesticAccountMemberRole(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	userID, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if c.ShouldBindJSON(&body) != nil || (body.Role != "admin" && body.Role != "member") {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	err := model.SetDomesticAccountMemberRole(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, userID, body.Role)
	enterpriseResponse(c, nil, err)
	content := "Updated enterprise member role"
	if err != nil {
		content = "Failed to update enterprise member role"
	}
	model.RecordOperationAuditLog(c.GetInt("id"), c.GetInt("role"), content, c.ClientIP(), "domestic.member_role",
		model.AuditFields{"account_id": accountID, "target_user_id": userID, "role": body.Role},
		auditOperatorInfo(c), &model.AuditRequestInfo{Method: c.Request.Method, Route: c.FullPath(), Status: c.Writer.Status(), Success: err == nil}, c)
	markAuditLogged(c)
}

func UpdateDomesticMemberMonthlyQuota(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	userID, ok := domesticKeyParam(c, "userId")
	if !ok {
		return
	}
	var body struct {
		MonthlyQuota json.RawMessage `json:"monthly_quota"`
	}
	var quota *int
	if common.DecodeJsonBody(c.Request.Body, &body) != nil || len(body.MonthlyQuota) == 0 ||
		common.Unmarshal(body.MonthlyQuota, &quota) != nil {
		enterpriseResponse(c, nil, model.ErrEnterpriseInput)
		return
	}
	err := model.SetDomesticMemberMonthlyQuota(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, userID, quota)
	enterpriseResponse(c, nil, err)
	content := "Updated enterprise member monthly quota"
	if err != nil {
		content = "Failed to update enterprise member monthly quota"
	}
	model.RecordOperationAuditLog(c.GetInt("id"), c.GetInt("role"), content, c.ClientIP(), "domestic.member_monthly_quota",
		model.AuditFields{"account_id": accountID, "target_user_id": userID, "monthly_quota": quota},
		auditOperatorInfo(c), &model.AuditRequestInfo{Method: c.Request.Method, Route: c.FullPath(), Status: c.Writer.Status(), Success: err == nil}, c)
	markAuditLogged(c)
}
