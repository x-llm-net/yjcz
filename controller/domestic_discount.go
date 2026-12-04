package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticDiscountError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrDomesticDiscountInput):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
	default:
		common.SysError("domestic discount operation failed: " + err.Error())
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Please try again later."))
	}
}

func ListDomesticDiscountAccounts(c *gin.Context) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 {
		domesticDiscountError(c, model.ErrDomesticDiscountInput)
		return
	}
	items, total, err := model.ListDomesticDiscountAccounts(model.DB.WithContext(c.Request.Context()), c.Query("keyword"), page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticDiscountError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(items)
	common.ApiSuccess(c, page)
}

func ListDomesticDiscountRules(c *gin.Context) {
	page := common.GetPageQuery(c)
	accountID, err := strconv.Atoi(c.DefaultQuery("account_id", "0"))
	if err != nil || page.Page < 1 || page.Page > 1000000 {
		domesticDiscountError(c, model.ErrDomesticDiscountInput)
		return
	}
	items, total, err := model.ListDomesticDiscountRules(model.DB.WithContext(c.Request.Context()), accountID, page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticDiscountError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(items)
	common.ApiSuccess(c, page)
}

func isDomesticDiscountCatalogModel(modelName string) bool {
	for _, price := range filterPricingByUsableGroups(model.GetPricing(), service.GetUserUsableGroups("")) {
		if price.ModelName == modelName {
			_, ok := domesticPublicModel(price)
			return ok
		}
	}
	return false
}

func SetDomesticDiscountRule(c *gin.Context) {
	var input struct {
		AccountID   int    `json:"account_id"`
		ModelName   string `json:"model_name"`
		BasisPoints int    `json:"basis_points"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || input.BasisPoints <= 0 || input.BasisPoints > model.DomesticFullPriceBasisPoints {
		domesticDiscountError(c, model.ErrDomesticDiscountInput)
		return
	}
	// Allow removing a rule after delisting. New agreements must refer to an
	// exact model from the public catalog instead of an operator's upstream alias.
	if input.BasisPoints < model.DomesticFullPriceBasisPoints && !isDomesticDiscountCatalogModel(input.ModelName) {
		domesticDiscountError(c, model.ErrDomesticDiscountInput)
		return
	}
	if err := model.SetDomesticModelDiscount(model.DB.WithContext(c.Request.Context()), input.AccountID, input.ModelName, input.BasisPoints); err != nil {
		domesticDiscountError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func GetDomesticWorkspaceModelDiscount(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	db := model.DB.WithContext(c.Request.Context())
	workspace, err := model.GetDomesticScopedWorkspace(db, c.GetInt("id"), accountID)
	if err != nil {
		domesticDiscountError(c, err)
		return
	}
	name := c.Query("model_name")
	if !isDomesticDiscountCatalogModel(name) {
		domesticDiscountError(c, model.ErrDomesticDiscountInput)
		return
	}
	points, err := model.LookupDomesticEffectiveModelDiscount(db, workspace.Account.OwnerUserID, name, common.GetTimestamp())
	if err != nil {
		domesticDiscountError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"account_id": accountID, "model_name": name, "basis_points": points})
}
