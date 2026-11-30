package model

import (
	"slices"
	"strings"

	"gorm.io/gorm"
)

type DomesticUsageMemberChoice struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

// filterRows starts with the already authorized key and date scope. A project
// service key belongs to the project even when a member issued it.
func (scope domesticUsageScope) filterRows(q DomesticUsageQuery, query *gorm.DB) *gorm.DB {
	if q.MemberID == nil {
		return q.filterRows(query)
	}
	keyIDs := []int{}
	for _, key := range scope.keyLinks {
		if key.Kind == "personal" && key.CreatorUserID == *q.MemberID {
			keyIDs = append(keyIDs, key.TokenID)
		}
	}
	if len(keyIDs) == 0 {
		return q.filterRows(query.Where("1 = 0"))
	}
	slices.Sort(keyIDs)
	return q.filterRows(query.Where("token_id IN ?", keyIDs))
}

// memberChoices uses the same dated charge and refund scope as the other
// facets. Membership and key revocation do not remove historical attribution.
func (scope domesticUsageScope) memberChoices(mainDB *gorm.DB, limit int) ([]DomesticUsageMemberChoice, error) {
	var account DomesticAccount
	if err := mainDB.Select("kind").Where("id = ?", scope.memberChoicesAccountID).Find(&account).Error; err != nil {
		return nil, err
	}
	if account.Kind != "enterprise" {
		return nil, nil
	}
	var usedKeys []int
	if err := scope.query.Session(&gorm.Session{}).Distinct().Pluck("token_id", &usedKeys).Error; err != nil {
		return nil, err
	}
	creators := make(map[int]struct{})
	for _, tokenID := range usedKeys {
		key := scope.keyLinks[tokenID]
		if key.Kind == "personal" && key.CreatorUserID > 0 {
			creators[key.CreatorUserID] = struct{}{}
		}
	}
	ids := make([]int, 0, len(creators))
	for id := range creators {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil, nil
	}
	slices.Sort(ids)
	slices.Reverse(ids)
	ids = ids[:min(limit, len(ids))]
	var users []User
	if err := mainDB.Select("id", "username", "display_name").Where("id IN ?", ids).Find(&users).Error; err != nil {
		return nil, err
	}
	names := make(map[int]string, len(users))
	for _, user := range users {
		name := strings.TrimSpace(user.DisplayName)
		if name == "" {
			name = user.Username
		}
		names[user.Id] = name
	}
	choices := make([]DomesticUsageMemberChoice, 0, len(ids))
	for _, id := range ids {
		choices = append(choices, DomesticUsageMemberChoice{ID: id, Name: names[id]})
	}
	return choices, nil
}
