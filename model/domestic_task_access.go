package model

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
)

// Domestic API credentials can observe and reference only their own tasks,
// even when other credentials share the same settlement user.
func DomesticTokenCanAccessTask(c *gin.Context, task *Task) bool {
	return task != nil && (!common.GetContextKeyBool(c, constant.ContextKeyDomesticProjectKey) ||
		task.PrivateData.TokenId == common.GetContextKeyInt(c, constant.ContextKeyTokenId))
}

func GetTaskForRelayToken(c *gin.Context, userID int, taskID string) (*Task, bool, error) {
	task, exists, err := GetByTaskId(userID, taskID)
	if err != nil || !exists {
		return task, exists, err
	}
	if !DomesticTokenCanAccessTask(c, task) {
		return nil, false, nil
	}
	return task, true, nil
}
