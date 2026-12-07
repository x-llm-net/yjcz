package controller

import (
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func writeDomesticPromotionError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrDomesticPromotionInput):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
	case errors.Is(err, model.ErrDomesticPromotionConflict):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage(err.Error()))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Record not found"))
	default:
		common.SysError("domestic promotion operation failed: " + err.Error())
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Please try again later."))
	}
}

func VisitDomesticPromotion(c *gin.Context) {
	code := strings.ToUpper(c.Param("code"))
	active, err := model.VisitDomesticPromotionLink(model.DB.WithContext(c.Request.Context()), code)
	if err != nil {
		common.SysError("domestic promotion visit failed: " + err.Error())
	}
	target := "/sign-up"
	if active {
		target += "?ref=" + url.QueryEscape(code)
	}
	c.Redirect(http.StatusFound, target)
}

func GetDomesticPromotion(c *gin.Context) {
	writeDomesticPromotionReport(c, false)
}

func GetDomesticPromotionAdmin(c *gin.Context) {
	writeDomesticPromotionReport(c, true)
}

func SearchDomesticPromotionPartners(c *gin.Context) {
	usernames, err := model.SearchDomesticPromotionPartners(model.DB.WithContext(c.Request.Context()), c.Query("keyword"))
	if err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, usernames)
}

func writeDomesticPromotionReport(c *gin.Context, admin bool) {
	var orderNumber string
	if admin {
		orderNumber = strings.TrimSpace(c.Query("order_number"))
	}
	report, err := model.GetDomesticPromotionReport(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), admin, orderNumber)
	if err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

func SaveDomesticPromotion(c *gin.Context) {
	var input struct {
		ID       int                            `json:"id"`
		Code     string                         `json:"code"`
		Channel  string                         `json:"channel"`
		Username string                         `json:"partner_username"`
		Tiers    []model.DomesticCommissionTier `json:"tiers"`
		Enabled  *bool                          `json:"enabled"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || input.ID < 0 || input.Enabled == nil {
		writeDomesticPromotionError(c, model.ErrDomesticPromotionInput)
		return
	}
	link := model.DomesticPromotionLink{Code: input.Code, Channel: input.Channel, Tiers: input.Tiers, Enabled: *input.Enabled}
	if err := model.SaveDomesticPromotionLink(model.DB.WithContext(c.Request.Context()), input.ID, link, input.Username); err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func RequestDomesticPromotionWithdrawal(c *gin.Context) {
	var input struct {
		AmountFen int64 `json:"amount_fen"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		writeDomesticPromotionError(c, model.ErrDomesticPromotionInput)
		return
	}
	if err := model.RequestDomesticPromotionWithdrawal(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), input.AmountFen); err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func ReviewDomesticPromotionWithdrawal(c *gin.Context) {
	id, ok := domesticKeyParam(c, "withdrawalId")
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		writeDomesticPromotionError(c, model.ErrDomesticPromotionInput)
		return
	}
	if err := model.ReviewDomesticPromotionWithdrawal(model.DB.WithContext(c.Request.Context()), id, c.GetInt("id"), input.Status, input.Note); err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func RecordDomesticPromotionRefund(c *gin.Context) {
	var input struct {
		Source      string `json:"source"`
		OrderID     int    `json:"order_id"`
		RefundedFen int64  `json:"refunded_fen"`
		Reference   string `json:"reference"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		writeDomesticPromotionError(c, model.ErrDomesticPromotionInput)
		return
	}
	if err := model.RecordDomesticPromotionRefund(model.DB.WithContext(c.Request.Context()), input.Source, input.OrderID, c.GetInt("id"), input.RefundedFen, input.Reference); err != nil {
		writeDomesticPromotionError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
