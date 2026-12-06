package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func domesticCampaignCodeError(err error) *common.Message {
	switch {
	case errors.Is(err, model.ErrDomesticCampaignCode):
		return common.NewMessage("Enter four letters or digits.")
	case errors.Is(err, model.ErrDomesticCampaignUnknown):
		return common.NewMessage("The campaign code is invalid or unavailable.")
	case errors.Is(err, model.ErrDomesticCampaignNotStarted):
		return common.NewMessage("This campaign has not started.")
	case errors.Is(err, model.ErrDomesticCampaignExpired):
		return common.NewMessage("This campaign has ended.")
	case errors.Is(err, model.ErrDomesticCampaignPaused):
		return common.NewMessage("This campaign is paused.")
	case errors.Is(err, model.ErrDomesticCampaignClaimed):
		return common.NewMessage("This account has already received a campaign credit.")
	default:
		return nil
	}
}

func writeDomesticCampaignError(c *gin.Context, err error) {
	if message := domesticCampaignCodeError(err); message != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, message)
		return
	}
	switch {
	case errors.Is(err, model.ErrDomesticCampaignInput), errors.Is(err, model.ErrDomesticCampaignAmount):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid campaign settings"))
	case errors.Is(err, model.ErrDomesticCampaignDuplicate):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("This campaign code already exists."))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Campaign not found"))
	default:
		common.SysError("domestic campaign operation failed: " + err.Error())
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Please try again later."))
	}
}

func PreviewDomesticCampaign(c *gin.Context) {
	var body struct {
		Code string `json:"code"`
	}
	if err := common.DecodeJson(c.Request.Body, &body); err != nil {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignCode)
		return
	}
	campaign, err := model.PreviewDomesticCampaign(model.DB.WithContext(c.Request.Context()), body.Code)
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"title": campaign.Title, "amount_fen": campaign.AmountFen, "ends_at": campaign.EndsAt})
}

func CreateDomesticCampaign(c *gin.Context) {
	var input model.DomesticCampaignInput
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
		return
	}
	campaign, err := model.CreateDomesticCampaign(model.DB.WithContext(c.Request.Context()), input)
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, campaign)
}

func SetDomesticCampaignEnabled(c *gin.Context) {
	id, ok := domesticKeyParam(c, "campaignId")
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
	if err := model.SetDomesticCampaignEnabled(model.DB.WithContext(c.Request.Context()), id, *input.Enabled); err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func domesticCampaignPage(c *gin.Context) (*common.PageInfo, bool) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 || page.PageSize < 1 {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
		return nil, false
	}
	return page, true
}

func ListDomesticCampaigns(c *gin.Context) {
	page, ok := domesticCampaignPage(c)
	if !ok {
		return
	}
	campaigns, total, err := model.ListDomesticCampaigns(model.DB.WithContext(c.Request.Context()), page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(campaigns)
	common.ApiSuccess(c, page)
}

func ListDomesticCampaignGrants(c *gin.Context) {
	campaignID, err := strconv.Atoi(c.DefaultQuery("campaign_id", "0"))
	if err != nil || campaignID < 0 {
		writeDomesticCampaignError(c, model.ErrDomesticCampaignInput)
		return
	}
	page, ok := domesticCampaignPage(c)
	if !ok {
		return
	}
	grants, total, err := model.ListDomesticCampaignGrants(model.DB.WithContext(c.Request.Context()), campaignID, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(grants)
	common.ApiSuccess(c, page)
}

func GetDomesticAccountCampaignGrant(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	grant, err := model.GetDomesticAccountCampaignGrant(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), accountID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
		return
	}
	if err != nil {
		writeDomesticCampaignError(c, err)
		return
	}
	common.ApiSuccess(c, grant)
}

func registerWithDomesticCampaign(c *gin.Context, user *model.User, inviterID int, code, promotionCode string) error {
	err := model.DB.WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if err := user.InsertWithTx(tx, inviterID); err != nil {
			return err
		}
		var accountID int
		if strings.TrimSpace(code) == "" {
			workspace, err := model.GetDomesticWorkspace(tx, user.Id)
			if err != nil {
				return err
			}
			accountID = workspace.Account.ID
		} else {
			grant, err := model.ClaimDomesticSignupCampaign(tx, user.Id, code)
			if err != nil {
				return err
			}
			accountID = grant.AccountID
		}
		if strings.TrimSpace(promotionCode) != "" {
			return model.BindDomesticPromotion(tx, accountID, promotionCode, common.GetTimestamp())
		}
		return nil
	})
	if err == nil {
		user.FinishInsert(inviterID)
	}
	return err
}
