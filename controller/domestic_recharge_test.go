package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticRechargeCheckoutAndCallback(t *testing.T) {
	for _, database := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(database.kind, func(t *testing.T) {
			dsn := os.Getenv(database.env)
			if database.env != "" && dsn == "" {
				t.Skip(database.env + " is not configured")
			}
			testDomesticRechargeCheckoutAndCallback(t, database.kind, dsn)
		})
	}
}

func testDomesticRechargeCheckoutAndCallback(t *testing.T, kind, dsn string) {
	setupEpayCallbackTest(t)
	db := modelManagementDB(t, kind, dsn)
	operation_setting.GetPaymentSetting().EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "domestic-test-key"
	oldRate, oldUnit, oldCallback := operation_setting.USDExchangeRate, common.QuotaPerUnit, operation_setting.CustomCallbackAddress
	oldOrigins := common.SessionCookieTrustedURLs
	t.Cleanup(func() {
		operation_setting.USDExchangeRate, common.QuotaPerUnit, operation_setting.CustomCallbackAddress = oldRate, oldUnit, oldCallback
		common.SessionCookieTrustedURLs = oldOrigins
	})
	operation_setting.USDExchangeRate, common.QuotaPerUnit = 10, 500000
	operation_setting.CustomCallbackAddress = ""
	common.SessionCookieTrustedURLs = nil
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.TopUp{}, &model.Log{}, &model.DomesticBankTopup{}))
	require.NoError(t, model.MigrateDomesticWorkspace(db))
	owner := model.User{Id: 1, Username: "owner", AffCode: "owner", Status: common.UserStatusEnabled}
	member := model.User{Id: 2, Username: "member", AffCode: "member", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&owner).Error)
	require.NoError(t, db.Create(&member).Error)
	account := model.DomesticAccount{OwnerUserID: owner.Id, Kind: "enterprise"}
	require.NoError(t, db.Create(&account).Error)
	require.NoError(t, db.Create(&model.DomesticAccountMember{AccountID: account.ID, UserID: member.Id, Role: "admin"}).Error)
	require.NoError(t, db.Create(&model.TopUp{UserId: owner.Id, TradeNo: "legacy", CreateTime: 1, Amount: 1, Money: 10, PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending}).Error)
	require.NoError(t, db.Create(&model.DomesticBankTopup{AccountID: account.ID, PayerUserID: owner.Id, OrderNo: "BT12345678901234567890123456789012", AmountFen: 200, Status: "pending", CreatedAt: 2}).Error)

	router := gin.New()
	workspace := router.Group("/test/:accountId", func(c *gin.Context) {
		userID := owner.Id
		if c.GetHeader("X-Test-Actor") == "member" {
			userID = member.Id
		}
		c.Set("id", userID)
	})
	workspace.GET("", ListDomesticRecharge)
	workspace.POST("", PayDomesticRecharge)
	workspace.GET("/:orderNo", GetDomesticRechargeOrder)
	workspace.POST("/:orderNo/pay", PayDomesticRecharge)
	router.GET("/notify", EpayNotify)
	router.GET("/api/domestic/recharge/return/:accountId/:orderNo", ReturnDomesticRecharge)
	request := func(method, path, body, actor string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("X-Test-Actor", actor)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	base := fmt.Sprintf("/test/%d", account.ID)
	assert.Equal(t, http.StatusNotFound, request(http.MethodPost, base, `{"amount_fen":1234}`, "member").Code)
	unconfigured := request(http.MethodGet, base, "", "")
	require.Equal(t, http.StatusOK, unconfigured.Code)
	assert.Contains(t, unconfigured.Body.String(), `"online_enabled":false`)
	assert.Contains(t, unconfigured.Body.String(), `"payment_origin_missing":true`)
	assert.Equal(t, http.StatusServiceUnavailable, request(http.MethodPost, base, `{"amount_fen":1234}`, "").Code)

	common.SessionCookieTrustedURLs = []string{"https://domestic.example.test"}
	configured := request(http.MethodGet, base, "", "")
	require.Equal(t, http.StatusOK, configured.Code)
	assert.Contains(t, configured.Body.String(), `"online_enabled":true`)
	assert.Contains(t, configured.Body.String(), `"payment_origin_missing":false`)
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPost, base, `{"amount_fen":12.345}`, "").Code)
	response := request(http.MethodPost, base, `{"amount_fen":1234}`, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var checkout struct {
		Data struct {
			Params map[string]string `json:"params"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &checkout))
	orderNo := checkout.Data.Params["out_trade_no"]
	require.Len(t, orderNo, 32)
	assert.Equal(t, "12.34", checkout.Data.Params["money"])
	returnURL, err := url.Parse(checkout.Data.Params["return_url"])
	require.NoError(t, err)
	assert.Equal(t, "domestic.example.test", returnURL.Host)
	assert.Equal(t, "https://domestic.example.test/api/user/epay/notify", checkout.Data.Params["notify_url"])
	assert.Equal(t, fmt.Sprintf("/api/domestic/recharge/return/%d/%s", account.ID, orderNo), returnURL.Path)
	returned := request(http.MethodGet, returnURL.Path, "", "")
	require.Equal(t, http.StatusSeeOther, returned.Code)
	location, err := url.Parse(returned.Header().Get("Location"))
	require.NoError(t, err)
	assert.Equal(t, "/portal/account/recharge", location.Path)
	assert.Equal(t, fmt.Sprintf("%d:%s", account.ID, orderNo), location.Query().Get("recharge_order"))
	legacyReturn := request(http.MethodGet, returnURL.Path+"ab", "", "")
	assert.Equal(t, http.StatusSeeOther, legacyReturn.Code)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, base+"/"+orderNo, "", "member").Code)
	common.OptionMap["ServerAddress"] = "https://portal.example.test/"
	operation_setting.CustomCallbackAddress = "https://notify.example.test/"
	resumed := request(http.MethodPost, base+"/"+orderNo+"/pay", "", "")
	require.Equal(t, http.StatusOK, resumed.Code, resumed.Body.String())
	require.NoError(t, common.Unmarshal(resumed.Body.Bytes(), &checkout))
	assert.Equal(t, orderNo, checkout.Data.Params["out_trade_no"])
	assert.Equal(t, "https://portal.example.test"+returnURL.Path, checkout.Data.Params["return_url"])
	assert.Equal(t, "https://notify.example.test/api/user/epay/notify", checkout.Data.Params["notify_url"])
	assert.Equal(t, http.StatusConflict, request(http.MethodPost, base+"/legacy/pay", "", "").Code)

	notify := func(amount, method string) string {
		sign := epay.MD5String(fmt.Sprintf("money=%s&out_trade_no=%s&pid=epay_id&trade_status=TRADE_SUCCESS&type=%s", amount, orderNo, method), operation_setting.EpayKey)
		params := url.Values{"pid": {"epay_id"}, "type": {method}, "money": {amount}, "out_trade_no": {orderNo}, "trade_status": {"TRADE_SUCCESS"}, "sign_type": {"MD5"}, "sign": {sign}}
		return request(http.MethodGet, "/notify?"+params.Encode(), "", "").Body.String()
	}
	operation_setting.USDExchangeRate = 5
	assert.Equal(t, "fail", notify("12.35", "alipay"))
	assert.Equal(t, "fail", notify("12.34", "wxpay"))
	assert.Equal(t, "success", notify("12.34", "alipay"))
	assert.Equal(t, "success", notify("12.34", "alipay"))
	require.NoError(t, db.First(&owner, owner.Id).Error)
	assert.Equal(t, 617000, owner.Quota)
	require.NoError(t, db.First(&member, member.Id).Error)
	assert.Zero(t, member.Quota)
	assert.Equal(t, http.StatusConflict, request(http.MethodPost, base+"/"+orderNo+"/pay", "", "").Code)

	list := request(http.MethodGet, base+"?page_size=2", "", "")
	require.Equal(t, http.StatusOK, list.Code, list.Body.String())
	var history struct {
		Data struct {
			Items []model.DomesticRechargeOrder `json:"items"`
			Total int                           `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(list.Body.Bytes(), &history))
	require.Len(t, history.Data.Items, 2)
	assert.Equal(t, 3, history.Data.Total)
	assert.Equal(t, orderNo, history.Data.Items[0].OrderNo)
	assert.Equal(t, common.TopUpStatusSuccess, history.Data.Items[0].Status)
	assert.Equal(t, "bank", history.Data.Items[1].Method)
}
