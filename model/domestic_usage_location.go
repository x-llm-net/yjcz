package model

import (
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticUsageLocation struct {
	AccountID int `json:"account_id"`
	ProjectID int `json:"project_id"`
}

func LocateDomesticUsage(mainDB, logDB *gorm.DB, userID int, requestID, taskID string) (*DomesticUsageLocation, error) {
	if (requestID == "") == (taskID == "") ||
		len(requestID) > 64 || !utf8.ValidString(requestID) || strings.ContainsRune(requestID, 0) ||
		(taskID != "" && (!strings.HasPrefix(taskID, "task_") || len(taskID) > 191 || !utf8.ValidString(taskID) || strings.ContainsRune(taskID, 0))) {
		return nil, ErrDomesticUsageQuery
	}

	var payerID, tokenID int
	receipt := DomesticUsageQuery{RequestID: requestID, TaskID: taskID}
	if requestID != "" {
		// A request can record consumption and errors for the same key.
		// Multiple distinct entries for the ID cannot identify a single key.
		var matches []struct {
			UserID  int
			TokenID int
		}
		err := receipt.filterRows(logDB.Model(&Log{})).
			Where("type IN ?", []int{LogTypeConsume, LogTypeRefund, LogTypeError}).
			Distinct("user_id", "token_id").Limit(2).Scan(&matches).Error
		if err != nil || len(matches) != 1 {
			return nil, err
		}
		payerID, tokenID = matches[0].UserID, matches[0].TokenID
	} else {
		// The task index identifies the paying account and key before
		// consulting the ledger. Older task IDs may not be globally unique.
		query := mainDB.Model(&Task{}).Where("task_id = ?", taskID)
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			query = query.Where("CAST(task_id AS BINARY) = ?", taskID)
		}
		var matches []Task
		err := query.Select("user_id", "private_data").Limit(2).Find(&matches).Error
		if err != nil || len(matches) != 1 {
			return nil, err
		}
		payerID, tokenID = matches[0].UserId, matches[0].PrivateData.TokenId
	}
	if payerID <= 0 || tokenID <= 0 {
		return nil, nil
	}

	var key DomesticProjectKey
	err := mainDB.Where("token_id = ?", tokenID).Take(&key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	access, err := GetDomesticProjectAccess(mainDB, userID, key.ProjectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if payerID != access.PayerUserID ||
		(access.Role == "member" && key.Kind != "project" && (key.Kind != "personal" || key.CreatorUserID != userID)) {
		return nil, nil
	}

	location := &DomesticUsageLocation{AccountID: access.AccountID, ProjectID: key.ProjectID}
	if taskID == "" {
		return location, nil
	}
	rows, err := receipt.filterRows(logDB.Model(&Log{})).
		Where("user_id = ? AND token_id = ? AND type IN ?", payerID, tokenID, []int{LogTypeConsume, LogTypeRefund}).
		Select("other").Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var other string
		if err := rows.Scan(&other); err != nil {
			return nil, err
		}
		if readDomesticUsageLogMetadata(other).TaskID == taskID {
			return location, nil
		}
	}
	return nil, rows.Err()
}
