package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func ListDomesticModelPromotions(c *gin.Context) {
	page, ok := domesticCampaignPage(c)
	if !ok {
		return
	}
	items, total, err := model.ListDomesticModelPromotions(model.DB.WithContext(c.Request.Context()), page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(items)
	common.ApiSuccess(c, page)
}

func SaveDomesticModelPromotion(c *gin.Context) {
	id := 0
	if c.Param("promotionId") != "" {
		var ok bool
		id, ok = domesticKeyParam(c, "promotionId")
		if !ok {
			return
		}
	}
	var input model.DomesticModelPromotionInput
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || len(input.ModelNames) == 0 || len(input.ModelNames) > 100 {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
		return
	}
	for _, name := range input.ModelNames {
		if !isDomesticDiscountCatalogModel(name) {
			writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
			return
		}
	}
	if err := model.SaveDomesticModelPromotion(model.DB.WithContext(c.Request.Context()), id, input, common.GetTimestamp()); err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func SetDomesticModelPromotionEnabled(c *gin.Context) {
	id, ok := domesticKeyParam(c, "promotionId")
	if !ok {
		return
	}
	var input struct {
		Enabled *bool `json:"enabled"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || input.Enabled == nil {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
		return
	}
	if err := model.SetDomesticModelPromotionEnabled(model.DB.WithContext(c.Request.Context()), id, *input.Enabled, common.GetTimestamp()); err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
