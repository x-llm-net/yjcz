package model

import (
	"cmp"
	"errors"
	"fmt"
	"slices"

	"gorm.io/gorm"
)

type DomesticUsageProjectTotal struct {
	ProjectID     int    `json:"project_id"`
	ProjectName   string `json:"project_name"`
	ChargedQuota  int64  `json:"charged_quota"`
	RefundedQuota int64  `json:"refunded_quota"`
	NetQuota      int64  `json:"net_quota"`
}

type domesticUsageProjectTotals map[int]DomesticUsageProjectTotal

func (totals domesticUsageProjectTotals) add(projectID int, charge, refund int64) error {
	total := totals[projectID]
	if !addDomesticUsageTotal(&total.ChargedQuota, charge) ||
		!addDomesticUsageTotal(&total.RefundedQuota, refund) {
		return errors.New("Project usage total exceeds integer bounds")
	}
	totals[projectID] = total
	return nil
}

func (totals domesticUsageProjectTotals) rows(names map[int]string) []DomesticUsageProjectTotal {
	if len(totals) == 0 {
		return nil
	}
	rows := make([]DomesticUsageProjectTotal, 0, len(totals))
	for id, total := range totals {
		total.ProjectID = id
		total.ProjectName = names[id]
		total.NetQuota = total.ChargedQuota - total.RefundedQuota
		rows = append(rows, total)
	}
	slices.SortFunc(rows, func(a, b DomesticUsageProjectTotal) int {
		return cmp.Compare(a.ProjectID, b.ProjectID)
	})
	return rows
}

func (scope domesticUsageScope) aggregateProjects(projects domesticUsageProjectTotals, firstDay int64, days []DomesticUsageDay) (DomesticUsageTotals, error) {
	var byKey []struct {
		TokenID  int
		DayStart int64
		DomesticUsageTotals
	}
	// Use a single log query for the account, its projects and the daily chart.
	// The token-to-project mapping was resolved on the separate primary database.
	group := scope.query.Session(&gorm.Session{}).Group("token_id")
	columns := "token_id, " + domesticUsageTotalsSQL
	if len(days) > 0 {
		group = group.Group("day_start")
		columns += ", " + domesticUsageDaySQL
	}
	err := group.Select(columns, LogTypeConsume, LogTypeRefund).Scan(&byKey).Error
	if err != nil {
		return DomesticUsageTotals{}, err
	}
	var total DomesticUsageTotals
	for _, key := range byKey {
		if err := projects.add(scope.keyLinks[key.TokenID].ProjectID, key.ChargedQuota, key.RefundedQuota); err != nil {
			return DomesticUsageTotals{}, err
		}
		if len(days) > 0 {
			dayOffset := key.DayStart - firstDay
			if dayOffset < 0 || dayOffset >= int64(len(days))*domesticUsageDaySeconds || dayOffset%domesticUsageDaySeconds != 0 {
				return DomesticUsageTotals{}, fmt.Errorf("usage day bucket %d outside selected calendar range", key.DayStart)
			}
			day := &days[dayOffset/domesticUsageDaySeconds]
			if !addDomesticUsageTotal(&day.ChargedQuota, key.ChargedQuota) || !addDomesticUsageTotal(&day.RefundedQuota, key.RefundedQuota) {
				return DomesticUsageTotals{}, errors.New("Daily usage total exceeds integer bounds")
			}
			day.NetQuota = day.ChargedQuota - day.RefundedQuota
		}
		if !addDomesticUsageTotal(&total.Total, key.Total) ||
			!addDomesticUsageTotal(&total.ChargedQuota, key.ChargedQuota) ||
			!addDomesticUsageTotal(&total.RefundedQuota, key.RefundedQuota) ||
			!addDomesticUsageTotal(&total.InputTokens, key.InputTokens) ||
			!addDomesticUsageTotal(&total.OutputTokens, key.OutputTokens) {
			return DomesticUsageTotals{}, errors.New("Account usage total exceeds integer bounds")
		}
	}
	return total, nil
}
