package model

import (
	"fmt"
	"time"

	"gorm.io/gorm"
)

const (
	domesticUsageDaySeconds = 86400
	domesticUsageUTCOffset  = 8 * 3600
	domesticUsageDailyLimit = 93
)

var (
	domesticUsageBeijing = time.FixedZone("UTC+8", domesticUsageUTCOffset)
	domesticUsageDateEnd = time.Date(10000, time.January, 1, 0, 0, 0, 0, domesticUsageBeijing).Unix()
)

type DomesticUsageDay struct {
	Date          string `json:"date"`
	ChargedQuota  int64  `json:"charged_quota"`
	RefundedQuota int64  `json:"refunded_quota"`
	NetQuota      int64  `json:"net_quota"`
}

func domesticUsageDays(q DomesticUsageQuery) (int64, []DomesticUsageDay) {
	// The timestamp range has already been validated. Limit the selected
	// calendar days, including partial and empty days.
	if !q.Daily || q.StartTimestamp == 0 || q.EndTimestamp == 0 || q.EndTimestamp > domesticUsageDateEnd ||
		q.EndTimestamp-q.StartTimestamp > domesticUsageDailyLimit*domesticUsageDaySeconds {
		return 0, nil
	}
	dayStart := func(timestamp int64) int64 {
		return timestamp - ((timestamp%domesticUsageDaySeconds + domesticUsageUTCOffset) % domesticUsageDaySeconds)
	}
	first, last := dayStart(q.StartTimestamp), dayStart(q.EndTimestamp-1)
	count := (last-first)/domesticUsageDaySeconds + 1
	if count > domesticUsageDailyLimit {
		return 0, nil
	}
	days := make([]DomesticUsageDay, count)
	for i := range days {
		days[i].Date = time.Unix(first+int64(i)*domesticUsageDaySeconds, 0).In(domesticUsageBeijing).Format(time.DateOnly)
	}
	return first, days
}

func aggregateDomesticUsageDays(query *gorm.DB, firstDay int64, days []DomesticUsageDay) (DomesticUsageTotals, error) {
	// Each supported log dialect provides integer modulo. The inner modulo
	// keeps the UTC+8 offset addition within one day even for large timestamps.
	const daySQL = "created_at - ((created_at % 86400 + 28800) % 86400) AS day_start"
	var buckets []struct {
		DayStart int64
		DomesticUsageTotals
	}
	var total DomesticUsageTotals
	err := query.Session(&gorm.Session{}).Select(daySQL+", "+domesticUsageTotalsSQL, LogTypeConsume, LogTypeRefund).
		Group("day_start").Scan(&buckets).Error
	if err != nil {
		return total, err
	}
	for _, bucket := range buckets {
		if bucket.DayStart < firstDay || bucket.DayStart >= firstDay+int64(len(days))*domesticUsageDaySeconds ||
			(bucket.DayStart-firstDay)%domesticUsageDaySeconds != 0 {
			return DomesticUsageTotals{}, fmt.Errorf("usage day bucket %d outside selected calendar range", bucket.DayStart)
		}
		day := &days[(bucket.DayStart-firstDay)/domesticUsageDaySeconds]
		day.ChargedQuota = bucket.ChargedQuota
		day.RefundedQuota = bucket.RefundedQuota
		day.NetQuota = bucket.ChargedQuota - bucket.RefundedQuota
		total.Total += bucket.Total
		total.ChargedQuota += bucket.ChargedQuota
		total.RefundedQuota += bucket.RefundedQuota
		total.InputTokens += bucket.InputTokens
		total.OutputTokens += bucket.OutputTokens
	}
	return total, nil
}
