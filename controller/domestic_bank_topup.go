package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticBankError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrDomesticBankInput), errors.Is(err, model.ErrTopUpQuotaLimitExceeded):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	case errors.Is(err, model.ErrDomesticBankPermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("You do not have permission to perform this action."))
	case errors.Is(err, model.ErrDomesticBankConflict):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Bank transfer reconciliation conflict"))
	case errors.Is(err, model.ErrDomesticBankUnavailable):
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Bank transfer is unavailable"))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Record not found"))
	default:
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Please try again later."))
	}
}

func GetDomesticBankRecipient(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	value, err := model.GetDomesticBankRecipient(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	common.ApiSuccess(c, value)
}

func CreateDomesticBankTopup(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	var input struct {
		AmountFen int64 `json:"amount_fen"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		domesticBankError(c, model.ErrDomesticBankInput)
		return
	}
	order, err := model.CreateDomesticBankTopup(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, input.AmountFen)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	common.ApiSuccess(c, order)
}

func ListDomesticBankTopups(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 {
		domesticBankError(c, model.ErrDomesticBankInput)
		return
	}
	items, total, err := model.ListDomesticBankTopups(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func ListDomesticBankTopupsForReview(c *gin.Context) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 {
		domesticBankError(c, model.ErrDomesticBankInput)
		return
	}
	items, total, err := model.ListDomesticBankTopupsForReview(model.DB.WithContext(c.Request.Context()), c.DefaultQuery("status", "pending"), page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func ConfirmDomesticBankTopup(c *gin.Context) {
	orderID, ok := domesticKeyParam(c, "orderId")
	if !ok {
		return
	}
	var input struct {
		AmountFen          int64  `json:"amount_fen"`
		StatementReference string `json:"statement_reference"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		domesticBankError(c, model.ErrDomesticBankInput)
		return
	}
	order, err := model.ConfirmDomesticBankTopup(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), orderID, input.AmountFen, input.StatementReference)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	common.ApiSuccess(c, order)
}
