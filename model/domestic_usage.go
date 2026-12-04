package model

import (
	"errors"
	"math"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pluginkit"
	"gorm.io/gorm"
)

type DomesticUsageQuery struct {
	AccountID            int
	StartTimestamp       int64
	EndTimestamp         int64
	TokenID              *int
	MemberID             *int
	ModelName            string
	RequestID            string
	TaskID               string
	Page                 int
	PageSize             int
	Daily                bool
	ProjectSummary       bool
	ModelSummary         bool
	SkipFilterOptions    bool
	IncludeRecordedError bool
}

type DomesticUsageItem struct {
	ProjectID           int                 `json:"project_id"`
	ProjectName         string              `json:"project_name"`
	ID                  int                 `json:"id"`
	RequestID           string              `json:"request_id"`
	TaskID              string              `json:"task_id,omitempty"`
	CreatedAt           int64               `json:"created_at"`
	KeyID               int                 `json:"key_id"`
	KeyName             string              `json:"key_name"`
	KeyKind             string              `json:"key_kind"`
	DiscountBasisPoints int                 `json:"discount_basis_points,omitempty"`
	CreatorUserID       int                 `json:"creator_user_id"`
	ModelName           string              `json:"model_name"`
	EventType           string              `json:"event_type"`
	Quota               int                 `json:"quota"`
	InputTokens         int                 `json:"input_tokens"`
	OutputTokens        int                 `json:"output_tokens"`
	MatchedTier         string              `json:"matched_tier,omitempty"`
	MediaUsage          *DomesticMediaUsage `json:"media_usage,omitempty"`
	MediaUsageStage     string              `json:"media_usage_stage,omitempty"`
}

type DomesticMediaUsage struct {
	Seconds         *float64 `json:"seconds,omitempty"`
	Resolution      string   `json:"resolution,omitempty"`
	ImageCount      *int     `json:"image_count,omitempty"`
	ImagesUpTo1_5K  *int     `json:"images_up_to_1_5k,omitempty"`
	ImagesAbove1_5K *int     `json:"images_above_1_5k,omitempty"`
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
	Page           int                         `json:"page"`
	PageSize       int                         `json:"page_size"`
	NetQuota       int64                       `json:"net_quota"`
	Items          []DomesticUsageItem         `json:"items"`
	Filters        DomesticUsageFilters        `json:"filters"`
	Daily          []DomesticUsageDay          `json:"daily,omitempty"`
	ProjectSummary []DomesticUsageProjectTotal `json:"project_summary,omitempty"`

	ModelSummary []DomesticUsageModelTotal `json:"model_summary,omitempty"`

	HasRecordedError bool `json:"has_recorded_error,omitempty"`
}

type DomesticUsageKeyChoice struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

type DomesticUsageFilters struct {
	Keys    []DomesticUsageKeyChoice    `json:"keys"`
	Models  []string                    `json:"models"`
	Members []DomesticUsageMemberChoice `json:"members,omitempty"`
}

var ErrDomesticUsageQuery = errors.New("Invalid usage time range or pagination")
var domesticUsageSimpleTaskID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
var domesticUsageGeneratedTaskID = regexp.MustCompile(`^task_[A-Za-z0-9]{32}$`)
var domesticUsageMediaResolution = regexp.MustCompile(`^(?:480[Pp]|512[Pp]|720[Pp]|768[Pp]|1080[Pp]|[124]K)$`)

type DomesticUsageModelTotal struct {
	ModelName string `json:"model_name"`
	NetQuota  int64  `json:"net_quota"`
}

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
	if q.IncludeRecordedError && q.RequestID != "" && q.TaskID == "" {
		var match struct{ Found int }
		err := scope.filterRows(q, scope.query.Session(&gorm.Session{})).
			Where("type = ?", LogTypeError).Select("1 AS found").Limit(1).Scan(&match).Error
		if err != nil {
			return page, err
		}
		page.HasRecordedError = match.Found == 1
	}
	scope.query = scope.query.Where("type IN ?", []int{LogTypeConsume, LogTypeRefund})
	if !q.SkipFilterOptions {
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
		if scope.memberChoicesAccountID > 0 {
			page.Filters.Members, err = scope.memberChoices(mainDB, maxChoices)
			if err != nil {
				return page, err
			}
		}
	}
	scope.query = scope.filterRows(q, scope.query)
	offset := (q.Page - 1) * q.PageSize
	var projects domesticUsageProjectTotals
	if q.ProjectSummary && projectID == 0 {
		projects = make(domesticUsageProjectTotals)
	}
	if q.TaskID != "" {
		err := scope.eachRow(logDB, q.TaskID, func(row Log, metadata domesticUsageLogMetadata, index int) error {
			page.Total++
			var charge, refund int64
			if row.Type == LogTypeRefund {
				refund = int64(row.Quota)
			} else {
				charge = int64(row.Quota)
			}
			if !addDomesticUsageTotal(&page.InputTokens, int64(row.PromptTokens)) ||
				!addDomesticUsageTotal(&page.OutputTokens, int64(row.CompletionTokens)) ||
				!addDomesticUsageTotal(&page.ChargedQuota, charge) ||
				!addDomesticUsageTotal(&page.RefundedQuota, refund) {
				return errors.New("Task usage total exceeds integer bounds")
			}
			if projects != nil {
				if err := projects.add(scope.keyLinks[row.TokenId].ProjectID, charge, refund); err != nil {
					return err
				}
			}
			if len(page.Daily) > 0 {
				day := &page.Daily[(row.CreatedAt-firstDay)/domesticUsageDaySeconds]
				if !addDomesticUsageTotal(&day.ChargedQuota, charge) || !addDomesticUsageTotal(&day.RefundedQuota, refund) {
					return errors.New("Task usage daily total exceeds integer bounds")
				}
				day.NetQuota = day.ChargedQuota - day.RefundedQuota
			}
			if index > offset && len(page.Items) < q.PageSize {
				item := scope.item(row, metadata, index)
				item.MediaUsage, item.MediaUsageStage = readDomesticMediaUsage(row, metadata.TaskID)
				page.Items = append(page.Items, item)
			}
			return nil
		})
		page.ProjectSummary = projects.rows(scope.names)
		page.NetQuota = page.ChargedQuota - page.RefundedQuota
		if err != nil {
			return page, err
		}
		return page, completeDomesticMediaReceipts(mainDB, scope.payerID, page.Items)
	}
	query := scope.query
	if projects != nil {
		page.DomesticUsageTotals, err = scope.aggregateProjects(projects, firstDay, page.Daily)
		page.ProjectSummary = projects.rows(scope.names)
	} else if len(page.Daily) > 0 {
		page.DomesticUsageTotals, err = aggregateDomesticUsageDays(query, firstDay, page.Daily)
	} else {
		err = query.Session(&gorm.Session{}).Select(domesticUsageTotalsSQL, LogTypeConsume, LogTypeRefund).Scan(&page.DomesticUsageTotals).Error
	}
	if err != nil {
		return page, err
	}
	page.NetQuota = page.ChargedQuota - page.RefundedQuota
	if q.ModelSummary && projectID > 0 && page.Total > 0 {
		column := domesticUsageModelColumn()
		err := query.Session(&gorm.Session{}).
			Where("model_name <> ''").
			Select(column+" AS model_name, SUM(CASE WHEN type = ? THEN quota ELSE -quota END) AS net_quota", LogTypeConsume).
			Group(column).Order("net_quota DESC").Order("model_name ASC").
			Limit(5).Scan(&page.ModelSummary).Error
		if err != nil {
			return page, err
		}
	}
	if int64(offset) >= page.Total {
		return page, nil
	}
	var entries []Log
	if err := scope.rows().Offset(offset).Limit(q.PageSize).Find(&entries).Error; err != nil {
		return page, err
	}
	for i, row := range entries {
		metadata := readDomesticUsageLogMetadata(row.Other)
		item := scope.item(row, metadata, offset+i+1)
		if q.RequestID != "" {
			item.MediaUsage, item.MediaUsageStage = readDomesticMediaUsage(row, metadata.TaskID)
		}
		page.Items = append(page.Items, item)
	}
	if q.RequestID != "" {
		return page, completeDomesticMediaReceipts(mainDB, scope.payerID, page.Items)
	}
	return page, nil
}

func addDomesticUsageTotal(total *int64, delta int64) bool {
	if delta > 0 && *total > math.MaxInt64-delta || delta < 0 && *total < math.MinInt64-delta {
		return false
	}
	*total += delta
	return true
}

type domesticUsageScope struct {
	query                  *gorm.DB
	payerID                int
	names                  map[int]string
	keyLinks               map[int]DomesticProjectKey
	memberChoicesAccountID int
}

func domesticUsageScopeFor(mainDB, logDB *gorm.DB, userID, projectID int, q DomesticUsageQuery) (domesticUsageScope, error) {
	var scope domesticUsageScope
	accountID, startTime, endTime := q.AccountID, q.StartTimestamp, q.EndTimestamp
	if startTime < 0 || endTime < 0 || (endTime != 0 && endTime <= startTime) || (q.TokenID != nil && *q.TokenID <= 0) || (q.MemberID != nil && *q.MemberID <= 0) {
		return scope, ErrDomesticUsageQuery
	}
	if len(q.RequestID) > 64 || !utf8.ValidString(q.RequestID) || strings.IndexByte(q.RequestID, 0) >= 0 {
		return scope, ErrDomesticUsageQuery
	}
	if len(q.TaskID) > 191 || !utf8.ValidString(q.TaskID) || strings.IndexByte(q.TaskID, 0) >= 0 {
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
			linksQuery = linksQuery.Where("(kind = ? OR (kind = ? AND creator_user_id = ?))", "project", "personal", userID)
		} else {
			scope.memberChoicesAccountID = access.AccountID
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
			scope.memberChoicesAccountID = workspace.Account.ID
			accounts = mainDB.Model(&DomesticAccount{}).Select("id").Where("id = ?", accountID)
		}
		if err := mainDB.Select("id", "name", "account_id").Where("account_id IN (?)", accounts).Find(&projects).Error; err != nil {
			return scope, err
		}
		if accountID == 0 && len(projects) > 0 {
			scope.memberChoicesAccountID = projects[0].AccountID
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
	query := logDB.Model(&Log{}).Where("user_id = ? AND token_id IN ?", payerID, keyIDs)
	if startTime > 0 {
		query = query.Where("created_at >= ?", startTime)
	}
	if endTime > 0 {
		query = query.Where("created_at < ?", endTime)
	}
	scope.query = query
	scope.payerID = payerID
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
	if q.TaskID != "" {
		if !strings.HasPrefix(q.TaskID, "task_") {
			return query.Where("1 = 0")
		}
		// A literal or Unicode-escaped JSON key might decode to task_id.
		// Exact matching happens while decoding candidate rows in Go.
		position := "instr(other, ?)"
		switch common.LogDatabaseType() {
		case common.DatabaseTypeMySQL:
			position = "instr(CAST(other AS BINARY), ?)"
		case common.DatabaseTypePostgreSQL:
			position = "strpos(other, ?)"
		case common.DatabaseTypeClickHouse:
			position = "position(other, ?)"
		}
		keyMatches := position + " > 0"
		if domesticUsageSimpleTaskID.MatchString(q.TaskID) {
			// An alphanumeric ID with underscores/hyphens needs no JSON escaping.
			query = query.Where("("+position+" > 0 OR ("+keyMatches+" AND "+position+" > 0))", `\u`, `"task_id"`, `"`+q.TaskID+`"`)
		} else {
			query = query.Where("("+keyMatches+" OR "+position+" > 0)", `"task_id"`, `\u`)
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

type domesticUsageLogMetadata struct {
	DiscountBasisPoints int
	TaskID              string
	MatchedTier         string
}

func readDomesticUsageLogMetadata(data string) domesticUsageLogMetadata {
	var metadata domesticUsageLogMetadata
	if data == "" {
		return metadata
	}
	var fields map[string]common.RawMessage
	if common.UnmarshalJsonStr(data, &fields) != nil {
		return metadata
	}
	if value := fields["domestic_discount_basis_points"]; len(value) > 0 {
		_ = common.Unmarshal(value, &metadata.DiscountBasisPoints)
	}
	if value := fields["matched_tier"]; len(value) > 0 {
		var label string
		if common.Unmarshal(value, &label) == nil && len(label) <= 128 {
			metadata.MatchedTier = strings.TrimSpace(label)
		}
	}
	if value := fields["task_id"]; len(value) > 0 {
		var taskID string
		if common.Unmarshal(value, &taskID) == nil && strings.HasPrefix(taskID, "task_") {
			var markedTask bool
			if flag := fields["is_task"]; len(flag) > 0 {
				_ = common.Unmarshal(flag, &markedTask)
			}
			// Dedicated legacy integrations can store a supplier task ID in
			// the same field. Only project gateway IDs in the customer ledger.
			if markedTask || domesticUsageGeneratedTaskID.MatchString(taskID) {
				metadata.TaskID = taskID
			}
		}
	}
	return metadata
}

// Read only public meters from rows that are already visible to the caller.
// Historical inline charges have no marker distinguishing measured quantities
// from reservations. Ordinary refunds can carry the original reservation.
func readDomesticMediaUsage(row Log, taskID string) (*DomesticMediaUsage, string) {
	if taskID == "" {
		return nil, ""
	}
	var log struct {
		Facts   DomesticMediaUsage `json:"usage_facts"`
		Actual  *int               `json:"actual_quota"`
		Inline  bool               `json:"task_sync"`
		Settled bool               `json:"task_usage_settled"`
	}
	if err := common.UnmarshalJsonStr(row.Other, &log); err != nil {
		return nil, ""
	}
	stage := "estimated"
	switch {
	case log.Settled || log.Actual != nil && *log.Actual >= 0:
		stage = "settled"
	case row.Type != LogTypeConsume || log.Inline:
		return nil, ""
	}
	if usage := log.Facts.validated(); usage != nil {
		return usage, stage
	}
	return nil, ""
}

// DomesticMediaUsageFromFacts keeps the customer-visible meters from measured
// completion facts. Any dimensions carried over from estimates stay private.
func DomesticMediaUsageFromFacts(facts map[string]any) *DomesticMediaUsage {
	if len(facts) == 0 {
		return nil
	}
	data, err := common.Marshal(facts)
	if err != nil {
		return nil
	}
	var usage DomesticMediaUsage
	if common.Unmarshal(data, &usage) != nil {
		return nil
	}
	return usage.validated()
}

func (facts DomesticMediaUsage) validated() *DomesticMediaUsage {
	if facts.Seconds != nil && (*facts.Seconds <= 0 || *facts.Seconds > pluginkit.MaxUsageSeconds) {
		facts.Seconds = nil
	}
	if !domesticUsageMediaResolution.MatchString(facts.Resolution) {
		facts.Resolution = ""
	}
	for _, count := range []**int{&facts.ImageCount, &facts.ImagesUpTo1_5K, &facts.ImagesAbove1_5K} {
		if *count != nil && (**count <= 0 || **count > pluginkit.MaxUsageCount) {
			*count = nil
		}
	}
	if facts == (DomesticMediaUsage{}) {
		return nil
	}
	return &facts
}

func completeDomesticMediaReceipts(mainDB *gorm.DB, payerID int, items []DomesticUsageItem) error {
	var ids []string
	for _, item := range items {
		if item.EventType == "charge" && item.MediaUsageStage != "settled" && domesticUsageGeneratedTaskID.MatchString(item.TaskID) {
			ids = append(ids, item.TaskID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var tasks []Task
	if err := mainDB.Select("task_id", "quota", "private_data").
		Where("user_id = ? AND status = ? AND task_id IN ?", payerID, TaskStatusSuccess, ids).Find(&tasks).Error; err != nil {
		return err
	}
	byID := make(map[string]*Task, len(tasks))
	for i := range tasks {
		task := &tasks[i]
		if _, duplicate := byID[task.TaskID]; duplicate {
			byID[task.TaskID] = nil
		} else {
			byID[task.TaskID] = task
		}
	}
	for i := range items {
		item := &items[i]
		task := byID[item.TaskID]
		if task == nil || item.EventType != "charge" || item.MediaUsageStage == "settled" ||
			task.PrivateData.TokenId != item.KeyID || task.Quota != item.Quota {
			continue
		}
		billing, execution := task.PrivateData.BillingContext, task.PrivateData.Execution
		if billing == nil || execution == nil || execution.RequestID != item.RequestID || billing.OriginModelName != item.ModelName || billing.EqualChargeMediaUsage == nil {
			continue
		}
		if usage := billing.EqualChargeMediaUsage.validated(); usage != nil {
			item.MediaUsage, item.MediaUsageStage = usage, "settled"
		}
	}
	return nil
}

func (scope domesticUsageScope) item(row Log, metadata domesticUsageLogMetadata, displayIndex int) DomesticUsageItem {
	event := "charge"
	if row.Type == LogTypeRefund {
		event = "refund"
	}
	id := row.Id
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		id = displayIndex
	}
	link := scope.keyLinks[row.TokenId]
	matchedTier := ""
	if row.Type == LogTypeConsume && metadata.TaskID == "" {
		matchedTier = metadata.MatchedTier
	}
	return DomesticUsageItem{
		ProjectID: link.ProjectID, ProjectName: scope.names[link.ProjectID], ID: id, RequestID: row.RequestId, TaskID: metadata.TaskID,
		CreatedAt: row.CreatedAt, KeyID: row.TokenId, KeyName: row.TokenName, KeyKind: link.Kind,
		CreatorUserID: link.CreatorUserID, DiscountBasisPoints: metadata.DiscountBasisPoints, ModelName: row.ModelName,
		EventType: event, Quota: row.Quota, InputTokens: row.PromptTokens, OutputTokens: row.CompletionTokens,
		MatchedTier: matchedTier,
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
	scope.query = scope.filterRows(q, scope.query.Where("type IN ?", []int{LogTypeConsume, LogTypeRefund}))
	return scope.eachRow(logDB, q.TaskID, func(row Log, metadata domesticUsageLogMetadata, index int) error {
		return write(scope.item(row, metadata, index))
	})
}

func (scope domesticUsageScope) eachRow(logDB *gorm.DB, taskID string, visit func(Log, domesticUsageLogMetadata, int) error) error {
	rows, err := scope.rows().Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	index := 0
	for rows.Next() {
		var row Log
		if err := logDB.ScanRows(rows, &row); err != nil {
			return err
		}
		metadata := readDomesticUsageLogMetadata(row.Other)
		if taskID != "" && metadata.TaskID != taskID {
			continue
		}
		index++
		if err := visit(row, metadata, index); err != nil {
			return err
		}
	}
	return rows.Err()
}
