package controller

import (
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

func domesticRechargeOwner(c *gin.Context) (*gorm.DB, int, bool) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return nil, 0, false
	}
	db := model.DB.WithContext(c.Request.Context())
	if err := model.RequireDomesticRechargeOwner(db, c.GetInt("id"), accountID); err != nil {
		domesticBankError(c, err)
		return nil, 0, false
	}
	return db, accountID, true
}

// Use the configured site origin or the public origin already trusted by the
// deployment. The built-in localhost default and request headers are not site configuration.
func domesticRechargeOrigins() (site, callback string) {
	common.OptionMapRWMutex.RLock()
	configuredSite := common.Interface2String(common.OptionMap["ServerAddress"])
	callbackOverride := strings.TrimSpace(operation_setting.CustomCallbackAddress)
	common.OptionMapRWMutex.RUnlock()

	site, _ = common.NormalizeOrigin(configuredSite)
	if site == "" && len(common.SessionCookieTrustedURLs) > 0 {
		site = common.SessionCookieTrustedURLs[0]
	}
	if callbackOverride == "" {
		return site, site
	}
	callback, _ = common.NormalizeOrigin(callbackOverride)
	return site, callback
}

func ListDomesticRecharge(c *gin.Context) {
	db, accountID, ok := domesticRechargeOwner(c)
	if !ok {
		return
	}
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.Page > 1000000 || page.PageSize < 1 {
		domesticBankError(c, model.ErrDomesticBankInput)
		return
	}
	items, total, err := model.ListDomesticRechargeOrders(db, accountID, c.GetInt("id"), page.GetStartIdx(), page.PageSize)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	site, callback := domesticRechargeOrigins()
	gatewayReady := isEpayTopUpEnabled() && operation_setting.ContainsPayMethod("alipay") && GetEpayClient() != nil
	common.ApiSuccess(c, gin.H{
		"items": items, "total": total,
		"online_enabled":         gatewayReady && site != "" && callback != "",
		"payment_origin_missing": gatewayReady && (site == "" || callback == ""),
	})
}

func GetDomesticRechargeOrder(c *gin.Context) {
	db, accountID, ok := domesticRechargeOwner(c)
	if !ok {
		return
	}
	orderNo := c.Param("orderNo")
	if strings.HasPrefix(orderNo, "BT") && len(orderNo) == 34 {
		var order model.DomesticBankTopup
		if err := db.Where("account_id = ? AND order_no = ?", accountID, orderNo).Take(&order).Error; err != nil {
			domesticBankError(c, err)
			return
		}
		common.ApiSuccess(c, gin.H{
			"order_no": order.OrderNo, "amount_fen": order.AmountFen, "method": "bank", "provider": "bank",
			"status": order.Status, "created_at": order.CreatedAt, "recipient": order.Recipient,
		})
		return
	}
	order, err := model.GetDomesticOnlineTopUp(db, accountID, c.GetInt("id"), orderNo)
	if err != nil {
		domesticBankError(c, err)
		return
	}
	common.ApiSuccess(c, model.DomesticRechargeOrder{
		OrderNo: order.TradeNo, AmountFen: order.AmountFen, Money: order.Money,
		Method: order.PaymentMethod, Provider: order.PaymentProvider, Status: order.Status, CreatedAt: order.CreateTime,
		CanPay: order.AccountID > 0 && order.Status == common.TopUpStatusPending,
	})
}

func PayDomesticRecharge(c *gin.Context) {
	db, accountID, ok := domesticRechargeOwner(c)
	if !ok {
		return
	}
	client := GetEpayClient()
	if client == nil || !isEpayTopUpEnabled() || !operation_setting.ContainsPayMethod("alipay") {
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Payment information has not been configured by administrator"))
		return
	}
	site, callback := domesticRechargeOrigins()
	if site == "" || callback == "" {
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Payment information has not been configured by administrator"))
		return
	}
	returnURL, _ := url.Parse(site)
	notifyURL, _ := url.Parse(callback + "/api/user/epay/notify")
	var err error
	var order model.TopUp
	if orderNo := c.Param("orderNo"); orderNo != "" {
		order, err = model.GetDomesticOnlineTopUp(db, accountID, c.GetInt("id"), orderNo)
		if err == nil && (order.AccountID != accountID || order.PaymentProvider != model.PaymentProviderEpay ||
			order.PaymentMethod != "alipay" || order.Status != common.TopUpStatusPending) {
			common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Order is not pending payment and cannot be completed"))
			return
		}
	} else {
		var input struct {
			AmountFen int64 `json:"amount_fen"`
		}
		if err := common.DecodeJson(c.Request.Body, &input); err != nil ||
			input.AmountFen <= 0 || input.AmountFen > common.MaxWalletQuota {
			domesticBankError(c, model.ErrDomesticBankInput)
			return
		}
		order, err = model.CreateDomesticOnlineTopUp(db, accountID, c.GetInt("id"), input.AmountFen)
	}
	if err != nil {
		if errors.Is(err, model.ErrInvalidTopUpQuota) {
			err = model.ErrDomesticBankInput
		}
		domesticBankError(c, err)
		return
	}
	// Epay's signed fields cannot include an unescaped parameter separator.
	returnURL.Path = "/api/domestic/recharge/return/" + strconv.Itoa(accountID) + "/" + order.TradeNo
	action, params, err := client.Purchase(&epay.PurchaseArgs{
		Type: order.PaymentMethod, ServiceTradeNo: order.TradeNo, Name: "云极创智账户充值",
		Money: decimal.New(order.AmountFen, -2).StringFixed(2), Device: epay.PC,
		NotifyUrl: notifyURL, ReturnUrl: returnURL,
	})
	if err != nil {
		common.SysError(common.LogText("Domestic Epay checkout failed for order %s", order.TradeNo))
		common.ApiErrorStatus(c, http.StatusBadGateway, common.NewMessage("Failed to start payment"))
		return
	}
	common.ApiSuccess(c, gin.H{"url": action, "params": params})
}

var domesticOnlineOrderNumber = regexp.MustCompile(`^CZ(?:[0-9a-f]{30}|[0-9a-f]{32})$`)

func ReturnDomesticRecharge(c *gin.Context) {
	accountID, ok := domesticKeyParam(c, "accountId")
	if !ok {
		return
	}
	orderNo := c.Param("orderNo")
	if !domesticOnlineOrderNumber.MatchString(orderNo) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Record not found"))
		return
	}
	query := url.Values{
		"account_id":     {strconv.Itoa(accountID)},
		"recharge_order": {strconv.Itoa(accountID) + ":" + orderNo},
	}
	c.Redirect(http.StatusSeeOther, "/portal/account/recharge?"+query.Encode())
}
