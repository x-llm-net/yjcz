package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticAsyncTaskDiscountSurvivesPriceChangeBeforePolling(t *testing.T) {
	const modelName = "discount-video"
	const initialQuota = 100000
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "async.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Channel{}, &model.Task{}, &model.Log{}))
	require.NoError(t, model.MigrateDomesticWorkspace(db))
	require.NoError(t, model.MigrateDomesticKeys(db))
	require.NoError(t, model.MigrateDomesticDiscounts(db))
	oldDB, oldLogDB := model.DB, model.LOG_DB
	mainDialect, logDialect := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis, oldMemory, oldBatch, oldLogs, oldExport := common.RedisEnabled, common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled, common.DataExportEnabled
	oldUnit, oldFactory := common.QuotaPerUnit, service.GetTaskAdaptorFunc
	oldLimit := constant.TaskQueryLimit
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled, common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled, common.DataExportEnabled = false, false, false, true, false
	common.QuotaPerUnit = 500000
	constant.TaskQueryLimit = 10
	service.GetTaskAdaptorFunc = func(platform constant.TaskPlatform) service.TaskPollingAdaptor { return relay.GetTaskAdaptor(platform) }
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(mainDialect, logDialect)
		common.RedisEnabled, common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled, common.DataExportEnabled = oldRedis, oldMemory, oldBatch, oldLogs, oldExport
		common.QuotaPerUnit, service.GetTaskAdaptorFunc = oldUnit, oldFactory
		constant.TaskQueryLimit = oldLimit
	})

	// Keep the task's in-memory performance sample out of unrelated model
	// square tests in this process.
	const perfSetting = "perf_metrics_setting.enabled"
	previousPerfSetting := config.GlobalConfig.ExportAllConfigs()[perfSetting]
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{perfSetting: "false"}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{perfSetting: previousPerfSetting}))
	})

	withTieredBillingConfig(t, map[string]string{modelName: "tiered_expr"}, map[string]string{modelName: `tier("standard", u("units") * 0.01)`})
	plugin, err := pluginruntime.DefaultRegistry.Register(`export const meta={apiVersion:1,key:"domestic-async-discount",name:"Discount task",version:"1.0.0",author:{name:"Test"},models:["discount-video"],fetchMode:"per_task",usageSchema:{units:{type:"number",unit:"count"}}};
export function buildSubmitRequest(ctx){return {url:ctx.baseUrl+"/submit",body:ctx.requestBody};}
export function parseSubmitResponse(ctx,resp){return {taskId:resp.body.id};}
export function extractUsage(){return {units:4};}
export function buildQueryRequest(ctx){return {url:ctx.baseUrl+"/poll",method:"GET"};}
export function parseTaskResult(ctx,body){return {taskId:body.id,status:body.status,progress:"100%"};}
export function extractUsageOnComplete(ctx,result,body){return {units:body.units};}
`, pluginruntime.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { pluginruntime.DefaultRegistry.Unregister(plugin.Meta.Key) })
	service.InitHttpClient()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/submit":
			_, _ = io.WriteString(w, `{"id":"vendor-task"}`)
		case "/poll":
			_, _ = io.WriteString(w, `{"id":"vendor-task","status":"SUCCESS","units":2}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	user := model.User{Username: "discount-user", Status: common.UserStatusEnabled, Group: "default", Quota: initialQuota}
	require.NoError(t, db.Create(&user).Error)
	workspace, err := model.GetDomesticWorkspace(db, user.Id)
	require.NoError(t, err)
	key, err := model.IssueDomesticKey(db, user.Id, workspace.Projects[0].ID, "renderer")
	require.NoError(t, err)
	require.NoError(t, model.SetDomesticModelDiscount(db, workspace.Account.ID, modelName, 8000))
	channel := model.Channel{Name: "discount task fixture", Type: constant.ChannelTypeTaskPlugin, BaseURL: &server.URL, Key: "test", Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{TaskPluginKey: plugin.Meta.Key})
	require.NoError(t, db.Create(&channel).Error)

	c := taskSubmissionTestContext()
	c.Set("group", "default")
	c.Set("username", user.Username)
	c.Set("task_request", map[string]any{"model": modelName})
	c.Set(pluginruntime.ContextKeyPinnedPlugin, pluginruntime.PinnedPlugin{Plugin: plugin})
	common.SetContextKey(c, constant.ContextKeyOriginalModel, modelName)
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
	common.SetContextKey(c, constant.ContextKeyChannelId, channel.Id)
	common.SetContextKey(c, constant.ContextKeyChannelType, channel.Type)
	common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
	info := taskSubmissionRelayInfo(nil)
	info.UserId, info.TokenId, info.TokenKey, info.TokenUnlimited = user.Id, key.ID, strings.TrimPrefix(key.Key, "sk-"), true
	info.OriginModelName, info.UserGroup, info.UsingGroup = modelName, "default", "default"
	info.UserSetting.BillingPreference = "wallet_only"
	info.PublicTaskID, info.LockedChannel = model.GenerateTaskID(), &channel
	outcome, taskErr := executeTaskSubmission(c, info)
	require.Nil(t, taskErr)
	require.NotNil(t, outcome)
	require.Equal(t, 16000, outcome.Task.Quota)
	require.NotNil(t, outcome.Task.PrivateData.BillingContext)
	require.Equal(t, 8000, outcome.Task.PrivateData.BillingContext.DomesticDiscountBasisPoints)
	require.NoError(t, db.First(&user, user.Id).Error)
	require.Equal(t, initialQuota-16000, user.Quota)

	require.NoError(t, model.SetDomesticModelDiscount(db, workspace.Account.ID, modelName, 2500))
	summary := service.RunTaskPollingOnce(context.Background(), nil)
	require.Equal(t, 1, summary.UnfinishedTasks)
	var task model.Task
	require.NoError(t, db.Where("task_id = ?", info.PublicTaskID).First(&task).Error)
	require.Equal(t, model.TaskStatus(model.TaskStatusSuccess), task.Status)
	assert.Equal(t, 8000, task.Quota)
	assert.Equal(t, 8000, task.PrivateData.BillingContext.DomesticDiscountBasisPoints)
	assert.Equal(t, 0, service.RunTaskPollingOnce(context.Background(), nil).UnfinishedTasks)
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Equal(t, initialQuota-8000, user.Quota)
	var logs []model.Log
	require.NoError(t, db.Where("user_id = ? AND type IN ?", user.Id, []int{model.LogTypeConsume, model.LogTypeRefund}).Order("id ASC").Find(&logs).Error)
	require.Len(t, logs, 2)
	assert.Equal(t, model.LogTypeConsume, logs[0].Type)
	assert.Equal(t, 16000, logs[0].Quota)
	assert.Equal(t, model.LogTypeRefund, logs[1].Type)
	assert.Equal(t, 8000, logs[1].Quota)
}
