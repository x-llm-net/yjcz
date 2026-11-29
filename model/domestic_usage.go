package model

import (
	"errors"
	"math"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticUsageQuery struct {
	AccountID      int
	StartTimestamp int64
	EndTimestamp   int64
	TokenID        *int
	ModelName      string
	RequestID      string
	Page           int
	PageSize       int
	Daily          bool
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
	Page     int                  `json:"page"`
	PageSize int                  `json:"page_size"`
	NetQuota int64                `json:"net_quota"`
	Items    []DomesticUsageItem  `json:"items"`
	Filters  DomesticUsageFilters `json:"filters"`
	Daily    []DomesticUsageDay   `json:"daily,omitempty"`
}

type DomesticUsageKeyChoice struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

type DomesticUsageFilters struct {
	Keys   []DomesticUsageKeyChoice `json:"keys"`
	Models []string                 `json:"models"`
}

var ErrDomesticUsageQuery = errors.New("Invalid usage time range or pagination")

// Charge and refund quotas are both stored as positive magnitudes on the original logs.
const domesticUsageTotalsSQL = `COUNT(*) AS total,
		COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END),0) AS charged_quota,
		COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END),0) AS refunded_quota,
		COALESCE(SUM(prompt_tokens),0) AS input_tokens,
		COALESCE(SUM(completion_tokens),0) AS output_tokens`

// A log entry is a posted accounting event. An asynchronous task can generate an
// initial charge plus later debits or refunds, each with its own log request ID.
// The span totals can therefore include refunds for charges from a prior span.
func GetDomesticUsage(mainDB, logDB *gorm.DB, userID, projectID int, q DomesticUsageQuery) (DomesticUsagePage, error) {
	page := DomesticUsagePage{Page: q.Page, PageSize: q.PageSize, Items: []DomesticUsageItem{}, Filters: DomesticUsageFilters{Keys: []DomesticUsageKeyChoice{}, Models: []string{}}}
	if q.Page < 1 || q.PageSize < 1 || q.PageSize > 100 || q.Page-1 > math.MaxInt/q.PageSize {
		return page, ErrDomesticUsageQuery
	}
	scope, err := domesticUsageScopeFor(mainDB, logDB, userID, projectID, q)
	if err != nil {
		return page, err
	}
	firstDay, daily := domesticUsageDays(q)
	page.Daily = daily
	if scope.query == nil {
		return page, nil
	}
	// Keep choices within the same authorized date range even when a selected
	// combination has no rows. Historical names remain available for revoked keys.
	const maxChoices = 200
	if err := scope.query.Session(&gorm.Session{}).Select("token_id AS id, MAX(token_name) AS name").Group("token_id").Order("token_id DESC").Limit(maxChoices).Scan(&page.Filters.Keys).Error; err != nil {
		return page, err
	}
	column := domesticUsageModelColumn()
	if err := scope.query.Session(&gorm.Session{}).Select("DISTINCT " + column + " AS model_choice").Where("model_name <> ''").Order("model_choice").Limit(maxChoices).Scan(&page.Filters.Models).Error; err != nil {
		return page, err
	}
	scope.query = q.filterRows(scope.query)
	query := scope.query
	if len(page.Daily) > 0 {
		page.DomesticUsageTotals, err = aggregateDomesticUsageDays(query, firstDay, page.Daily)
	} else {
		err = query.Session(&gorm.Session{}).Select(domesticUsageTotalsSQL, LogTypeConsume, LogTypeRefund).Scan(&page.DomesticUsageTotals).Error
	}
	if err != nil {
		return page, err
	}
	page.NetQuota = page.ChargedQuota - page.RefundedQuota
	offset := (q.Page - 1) * q.PageSize
	if int64(offset) >= page.Total {
		return page, nil
	}
	var entries []Log
	if err := scope.rows().Offset(offset).Limit(q.PageSize).Find(&entries).Error; err != nil {
		return page, err
	}
	for i, row := range entries {
		page.Items = append(page.Items, scope.item(row, offset+i+1))
	}
	return page, nil
}

type domesticUsageScope struct {
	query    *gorm.DB
	names    map[int]string
	keyLinks map[int]DomesticProjectKey
}

func domesticUsageScopeFor(mainDB, logDB *gorm.DB, userID, projectID int, q DomesticUsageQuery) (domesticUsageScope, error) {
	var scope domesticUsageScope
	accountID, startTime, endTime := q.AccountID, q.StartTimestamp, q.EndTimestamp
	if startTime < 0 || endTime < 0 || (endTime != 0 && endTime <= startTime) || (q.TokenID != nil && *q.TokenID <= 0) {
		return scope, ErrDomesticUsageQuery
	}
	if len(q.RequestID) > 64 || !utf8.ValidString(q.RequestID) || strings.IndexByte(q.RequestID, 0) >= 0 {
		return scope, ErrDomesticUsageQuery
	}
	if userID <= 0 || projectID < 0 || accountID < 0 || accountID > 0 && projectID > 0 {
		return scope, gorm.ErrRecordNotFound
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
			return scope, err
		}
		payerID = access.PayerUserID
		var project DomesticProject
		if err := mainDB.Select("id", "name").First(&project, projectID).Error; err != nil {
			return scope, err
		}
		projects = append(projects, project)
		if access.Role == "member" {
			linksQuery = linksQuery.Where("creator_user_id = ? AND kind = ?", userID, "personal")
		}
	} else {
		accounts := mainDB.Model(&DomesticAccount{}).Select("id").Where("owner_user_id = ?", userID)
		if accountID > 0 {
			workspace, err := GetDomesticScopedWorkspace(mainDB, userID, accountID)
			if err != nil {
				return scope, err
			}
			if workspace.Account.OwnerUserID != userID && workspace.Membership.Role != "admin" {
				return scope, gorm.ErrRecordNotFound
			}
			payerID = workspace.Account.OwnerUserID
			accounts = mainDB.Model(&DomesticAccount{}).Select("id").Where("id = ?", accountID)
		}
		if err := mainDB.Select("id", "name").Where("account_id IN (?)", accounts).Find(&projects).Error; err != nil {
			return scope, err
		}
	}
	if len(projects) == 0 {
		return scope, nil
	}
	scope.names = make(map[int]string, len(projects))
	ids := make([]int, 0, len(projects))
	for _, project := range projects {
		ids = append(ids, project.ID)
		scope.names[project.ID] = project.Name
	}
	var links []DomesticProjectKey
	if err := linksQuery.Select("project_id", "token_id", "creator_user_id", "kind").Where("project_id IN ?", ids).Find(&links).Error; err != nil {
		return scope, err
	}
	keyIDs := make([]int, 0, len(links))
	scope.keyLinks = make(map[int]DomesticProjectKey, len(links))
	for _, link := range links {
		keyIDs = append(keyIDs, link.TokenID)
		scope.keyLinks[link.TokenID] = link
	}
	if len(keyIDs) == 0 {
		return scope, nil
	}
	query := logDB.Model(&Log{}).Where("user_id = ? AND token_id IN ? AND type IN ?", payerID, keyIDs, []int{LogTypeConsume, LogTypeRefund})
	if startTime > 0 {
		query = query.Where("created_at >= ?", startTime)
	}
	if endTime > 0 {
		query = query.Where("created_at < ?", endTime)
	}
	scope.query = query
	return scope, nil
}

func domesticUsageModelColumn() string {
	// The default MySQL collation can fold distinct, case-sensitive model IDs.
	if common.UsingLogDatabase(common.DatabaseTypeMySQL) {
		return "CAST(model_name AS BINARY)"
	}
	return "model_name"
}

func (q DomesticUsageQuery) filterRows(query *gorm.DB) *gorm.DB {
	if q.TokenID != nil {
		query = query.Where("token_id = ?", *q.TokenID)
	}
	if q.ModelName != "" {
		query = query.Where(domesticUsageModelColumn()+" = ?", q.ModelName)
	}
	if q.RequestID != "" {
		query = query.Where("request_id = ?", q.RequestID)
		// The first comparison can use the index. MySQL's default collation can
		// ignore case and trailing spaces, so also compare the exact bytes.
		if common.UsingLogDatabase(common.DatabaseTypeMySQL) {
			query = query.Where("CAST(request_id AS BINARY) = ?", q.RequestID)
		}
	}
	return query
}

func (scope domesticUsageScope) rows() *gorm.DB {
	order := "created_at DESC, id DESC"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("")
	}
	return scope.query.Select("id", "request_id", "created_at", "token_id", "token_name", "model_name", "type", "quota", "prompt_tokens", "completion_tokens", "other").Order(order)
}

func (scope domesticUsageScope) item(row Log, displayIndex int) DomesticUsageItem {
	event := "charge"
	if row.Type == LogTypeRefund {
		event = "refund"
	}
	id := row.Id
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		id = displayIndex
	}
	var pricing struct {
		DiscountBasisPoints int `json:"domestic_discount_basis_points"`
	}
	if row.Other != "" {
		_ = common.UnmarshalJsonStr(row.Other, &pricing)
	}
	link := scope.keyLinks[row.TokenId]
	return DomesticUsageItem{
		ProjectID: link.ProjectID, ProjectName: scope.names[link.ProjectID], ID: id, RequestID: row.RequestId,
		CreatedAt: row.CreatedAt, KeyID: row.TokenId, KeyName: row.TokenName, KeyKind: link.Kind,
		CreatorUserID: link.CreatorUserID, DiscountBasisPoints: pricing.DiscountBasisPoints, ModelName: row.ModelName,
		EventType: event, Quota: row.Quota, InputTokens: row.PromptTokens, OutputTokens: row.CompletionTokens,
	}
}

func StreamDomesticUsage(mainDB, logDB *gorm.DB, userID, projectID int, startTime, endTime int64, write func(DomesticUsageItem) error) error {
	return StreamDomesticScopedUsage(mainDB, logDB, userID, projectID, DomesticUsageQuery{StartTimestamp: startTime, EndTimestamp: endTime}, write)
}

func StreamDomesticScopedUsage(mainDB, logDB *gorm.DB, userID, projectID int, q DomesticUsageQuery, write func(DomesticUsageItem) error) error {
	scope, err := domesticUsageScopeFor(mainDB, logDB, userID, projectID, q)
	if err != nil || scope.query == nil {
		return err
	}
	scope.query = q.filterRows(scope.query)
	rows, err := scope.rows().Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for index := 1; rows.Next(); index++ {
		var row Log
		if err := logDB.ScanRows(rows, &row); err != nil {
			return err
		}
		if err := write(scope.item(row, index)); err != nil {
			return err
		}
	}
	return rows.Err()
}
