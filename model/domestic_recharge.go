package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticRechargeOrder struct {
	OrderNo   string  `json:"order_no"`
	AmountFen int64   `json:"amount_fen"`
	Money     float64 `json:"money"`
	Method    string  `json:"method"`
	Provider  string  `json:"provider"`
	Status    string  `json:"status"`
	CreatedAt int64   `json:"created_at"`
	CanPay    bool    `json:"can_pay"`
}

func RequireDomesticRechargeOwner(db *gorm.DB, userID, accountID int) error {
	var account DomesticAccount
	return db.Select("domestic_accounts.id").
		Joins("JOIN users AS owner ON owner.id = domestic_accounts.owner_user_id AND owner.deleted_at IS NULL AND owner.status = ?", common.UserStatusEnabled).
		Where("domestic_accounts.id = ? AND domestic_accounts.owner_user_id = ?", accountID, userID).Take(&account).Error
}

func CreateDomesticOnlineTopUp(db *gorm.DB, accountID, userID int, amountFen int64) (TopUp, error) {
	quota, err := domesticCampaignQuota(amountFen)
	if err != nil {
		return TopUp{}, ErrInvalidTopUpQuota
	}
	if err := ValidateTopUpQuotaCapacity(userID, quota); err != nil {
		return TopUp{}, err
	}
	order := TopUp{
		AccountID: accountID, UserId: userID, AmountFen: amountFen, CreditQuota: quota,
		Money: float64(amountFen) / 100,
		// ZPAY limits the merchant order number to 32 characters.
		TradeNo:       "CZ" + common.GetUUID()[:30],
		PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay,
		CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending,
	}
	if err := db.Create(&order).Error; err != nil {
		return TopUp{}, err
	}
	return order, nil
}

func domesticTopUpCredit(tx *gorm.DB, order *TopUp) (int, error) {
	if err := RequireDomesticRechargeOwner(tx, order.UserId, order.AccountID); err != nil {
		return 0, err
	}
	return order.CreditQuota, nil
}

// Combine both existing ledgers before ordering and paginating. Legacy online
// orders belong to the owner's single settlement account, including upgrades.
func ListDomesticRechargeOrders(db *gorm.DB, accountID, userID, offset, limit int) ([]DomesticRechargeOrder, int64, error) {
	online := db.Model(&TopUp{}).
		Select("trade_no AS order_no, amount_fen, money, payment_method AS method, payment_provider AS provider, status, create_time AS created_at, CASE WHEN account_id > 0 AND status = 'pending' THEN 1 ELSE 0 END AS can_pay").
		Where("user_id = ? AND (account_id = ? OR account_id = 0)", userID, accountID)
	bank := db.Model(&DomesticBankTopup{}).
		Select("order_no, amount_fen, 0 AS money, 'bank' AS method, 'bank' AS provider, status, created_at, 0 AS can_pay").
		Where("account_id = ?", accountID)
	combined := db.Table("(?) AS recharge_orders", db.Raw("? UNION ALL ?", online, bank))
	var total int64
	if err := combined.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := []DomesticRechargeOrder{}
	err := combined.Order("created_at DESC, order_no DESC, provider ASC").Offset(offset).Limit(limit).Find(&items).Error
	return items, total, err
}

func GetDomesticOnlineTopUp(db *gorm.DB, accountID, userID int, orderNo string) (TopUp, error) {
	var order TopUp
	err := db.Where("trade_no = ? AND user_id = ? AND (account_id = ? OR account_id = 0)", orderNo, userID, accountID).Take(&order).Error
	return order, err
}
