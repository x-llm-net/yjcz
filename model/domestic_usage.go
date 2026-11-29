package model

import (
	"errors"
	"math"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticUsageQuery struct {
	StartTimestamp int64
	EndTimestamp   int64
	Page           int
	PageSize       int
}

type DomesticUsageItem struct {
	ProjectID           int    `json:"project_id"`
	ProjectName         string `json:"project_name"`
	ID                  int    `json:"id"`
	RequestID           string `json:"request_id"`
	CreatedAt           int64  `json:"created_at"`
	KeyID               int    `json:"key_id"`
	KeyName             string `json:"key_name"`
	KeyKind             string `json:"key_kind"`
	DiscountBasisPoints int    `json:"discount_basis_points,omitempty"`
	CreatorUserID       int    `json:"creator_user_id"`
	ModelName           string `json:"model_name"`
	EventType           string `json:"event_type"`
	Quota               int    `json:"quota"`
	InputTokens         int    `json:"input_tokens"`
	OutputTokens        int    `json:"output_tokens"`
}

type DomesticUsageTotals struct {
	Total         int64 `json:"total"`
	ChargedQuota  int64 `json:"charged_quota"`
	RefundedQuota int64 `json:"refunded_quota"`
	InputTokens   int64 `json:"input_tokens"`
	OutputTokens  int64 `json:"output_tokens"`
}

type DomesticUsagePage struct {
	DomesticUsageTotals
	Page     int                 `json:"page"`
	PageSize int                 `json:"page_size"`
	NetQuota int64               `json:"net_quota"`
	Items    []DomesticUsageItem `json:"items"`
}

var ErrDomesticUsageQuery = errors.New("Invalid usage time range or pagination")

// A log entry is a posted accounting event. An asynchronous task can generate an
// initial charge plus later debits or refunds, each with its own log request ID.
// The span totals can therefore include refunds for charges from a prior span.
func GetDomesticUsage(mainDB, logDB *gorm.DB, userID, projectID int, q DomesticUsageQuery) (DomesticUsagePage, error) {
	page := DomesticUsagePage{Page: q.Page, PageSize: q.PageSize, Items: []DomesticUsageItem{}}
	if q.Page < 1 || q.PageSize < 1 || q.PageSize > 100 || q.Page-1 > math.MaxInt/q.PageSize || q.StartTimestamp < 0 || q.EndTimestamp < 0 || (q.EndTimestamp != 0 && q.EndTimestamp <= q.StartTimestamp) {
		return page, ErrDomesticUsageQuery
	}
	if userID <= 0 || projectID < 0 {
		return page, gorm.ErrRecordNotFound
	}
	// Resolve ownership and key attribution exclusively on the primary database.
	// Mappings outlive key revocation and soft deletion. Historical log rows keep
	// their original token name and remain in their original project.
	payerID := userID
	var projects []DomesticProject
	linksQuery := mainDB.Model(&DomesticProjectKey{})
	if projectID > 0 {
		access, err := GetDomesticProjectAccess(mainDB, userID, projectID)
		if err != nil {
			return page, err
		}
		payerID = access.PayerUserID
		var project DomesticProject
		if err := mainDB.Select("id", "name").First(&project, projectID).Error; err != nil {
			return page, err
		}
		projects = append(projects, project)
		if access.Role == "member" {
			linksQuery = linksQuery.Where("creator_user_id = ? AND kind = ?", userID, "personal")
		}
	} else {
		accounts := mainDB.Model(&DomesticAccount{}).Select("id").Where("owner_user_id = ?", userID)
		if err := mainDB.Select("id", "name").Where("account_id IN (?)", accounts).Find(&projects).Error; err != nil {
			return page, err
		}
	}
	if len(projects) == 0 {
		return page, nil
	}
	names := make(map[int]string, len(projects))
	ids := make([]int, 0, len(projects))
	for _, project := range projects {
		ids = append(ids, project.ID)
		names[project.ID] = project.Name
	}
	var links []DomesticProjectKey
	if err := linksQuery.Select("project_id", "token_id", "creator_user_id", "kind").Where("project_id IN ?", ids).Find(&links).Error; err != nil {
		return page, err
	}
	keyIDs := make([]int, 0, len(links))
	keyLinks := make(map[int]DomesticProjectKey, len(links))
	for _, link := range links {
		keyIDs = append(keyIDs, link.TokenID)
		keyLinks[link.TokenID] = link
	}
	if len(keyIDs) == 0 {
		return page, nil
	}
	query := logDB.Model(&Log{}).Where("user_id = ? AND token_id IN ? AND type IN ?", payerID, keyIDs, []int{LogTypeConsume, LogTypeRefund})
	if q.StartTimestamp > 0 {
		query = query.Where("created_at >= ?", q.StartTimestamp)
	}
	if q.EndTimestamp > 0 {
		query = query.Where("created_at < ?", q.EndTimestamp)
	}
	// Charge and refund quotas are both stored as positive magnitudes on the original logs.
	if err := query.Session(&gorm.Session{}).Select(`COUNT(*) AS total,
		COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END),0) AS charged_quota,
		COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END),0) AS refunded_quota,
		COALESCE(SUM(prompt_tokens),0) AS input_tokens,
		COALESCE(SUM(completion_tokens),0) AS output_tokens`, LogTypeConsume, LogTypeRefund).Scan(&page.DomesticUsageTotals).Error; err != nil {
		return page, err
	}
	page.NetQuota = page.ChargedQuota - page.RefundedQuota
	offset := (q.Page - 1) * q.PageSize
	if int64(offset) >= page.Total {
		return page, nil
	}
	order := "created_at DESC, id DESC"
	clickhouse := common.UsingLogDatabase(common.DatabaseTypeClickHouse)
	if clickhouse {
		order = clickHouseLogOrder("")
	}
	var entries []Log
	if err := query.Select("id", "request_id", "created_at", "token_id", "token_name", "model_name", "type", "quota", "prompt_tokens", "completion_tokens", "other").Order(order).Offset(offset).Limit(q.PageSize).Find(&entries).Error; err != nil {
		return page, err
	}
	for i, row := range entries {
		event := "charge"
		if row.Type == LogTypeRefund {
			event = "refund"
		}
		id := row.Id
		if clickhouse {
			id = offset + i + 1
		}
		var pricing struct {
			DiscountBasisPoints int `json:"domestic_discount_basis_points"`
		}
		if row.Other != "" {
			_ = common.UnmarshalJsonStr(row.Other, &pricing)
		}
		link := keyLinks[row.TokenId]
		page.Items = append(page.Items, DomesticUsageItem{
			ProjectID: link.ProjectID, ProjectName: names[link.ProjectID], ID: id, RequestID: row.RequestId,
			CreatedAt: row.CreatedAt, KeyID: row.TokenId, KeyName: row.TokenName, KeyKind: link.Kind,
			CreatorUserID: link.CreatorUserID, DiscountBasisPoints: pricing.DiscountBasisPoints, ModelName: row.ModelName, EventType: event, Quota: row.Quota,
			InputTokens: row.PromptTokens, OutputTokens: row.CompletionTokens,
		})
	}
	return page, nil
}
