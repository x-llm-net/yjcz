package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticInvoiceError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrDomesticInvoiceInput):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	case errors.Is(err, model.ErrEnterprisePermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("You do not have permission to perform this action."))
	case errors.Is(err, model.ErrDomesticInvoiceConflict):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("An invoice request already exists for this month or has been processed."))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Record not found"))
	default:
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Please try again later."))
	}
}

func CreateDomesticInvoice(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	var input model.DomesticInvoiceInput
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		domesticInvoiceError(c, model.ErrDomesticInvoiceInput)
		return
	}
	invoice, err := model.CreateDomesticInvoice(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, input)
	if err != nil {
		domesticInvoiceError(c, err)
		return
	}
	common.ApiSuccess(c, invoice)
}

func ListDomesticInvoices(c *gin.Context) {
	if id, ok := domesticKeyParam(c, "accountId"); ok {
		listDomesticInvoices(c, id)
	}
}

func ListDomesticInvoicesForReview(c *gin.Context) { listDomesticInvoices(c, 0) }

func listDomesticInvoices(c *gin.Context, accountID int) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 {
		domesticInvoiceError(c, model.ErrDomesticInvoiceInput)
		return
	}
	items, total, err := model.ListDomesticInvoices(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID, page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticInvoiceError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func ReviewDomesticInvoice(c *gin.Context) {
	id, ok := domesticKeyParam(c, "invoiceId")
	if !ok {
		return
	}
	var input model.DomesticInvoiceReview
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		domesticInvoiceError(c, model.ErrDomesticInvoiceInput)
		return
	}
	invoice, err := model.ReviewDomesticInvoice(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), id, input)
	if err != nil {
		domesticInvoiceError(c, err)
		return
	}
	common.ApiSuccess(c, invoice)
}
