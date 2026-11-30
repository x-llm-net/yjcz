package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticShippedMediaBilling(t *testing.T) {
	const initialQuota = 500000
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "async.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Channel{}, &model.Task{}, &model.Log{}, &model.Ability{}, &model.Model{}, &model.Vendor{}))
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

	const seedream, hailuo = "doubao-seedream-5-0-pro-260628", "MiniMax-H3"
	// Fixed test rates make each output-size tier and refunded second independently observable.
	withTieredBillingConfig(t, map[string]string{seedream: "tiered_expr", hailuo: "tiered_expr"}, map[string]string{
		seedream: `u("layer_decomposition") == true ? tier("layers",u("images_up_to_1_5k")*0.01+u("images_above_1_5k")*0.02) : tier("single",u("images_up_to_1_5k")*0.02+u("images_above_1_5k")*0.04)`,
		hailuo:   `u("resolution") == "768P" ? tier("vendor-private-768",u("seconds")*0.01) : tier("vendor-private-2k",u("seconds")*0.03)`,
	})
	service.InitHttpClient()
	t.Cleanup(model.InvalidatePricingCache)
	// A separately routed customer can also reach Seedream through an ordinary
	// chat channel. Its capabilities must stay within that customer's group.
	ordinary := model.Channel{Type: constant.ChannelTypeOpenAI, Group: "isolated-media", Models: seedream, Key: "fixture", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&ordinary).Error)
	require.NoError(t, db.Create(&model.Ability{Group: ordinary.Group, Model: seedream, ChannelId: ordinary.Id, Enabled: true}).Error)
	for _, tc := range []struct {
		name, model, plugin, path, vendorPath, request, submit, poll string
		channelType, reservation, charge                             int
	}{
		{
			name: "seedream-layers", model: seedream, plugin: "doubao", path: "/v1/images/generations", vendorPath: "/api/v3/images/generations",
			request: `{"model":"doubao-seedream-5-0-pro-260628","prompt":"scene","size":"2K","layer_decomposition":true,"image":"https://cdn.example/input.png"}`,
			submit:  `{"model":"doubao-seedream-5-0-pro-260628","data":[{"url":"https://cdn.example/one.png","size":"2048x2048"},{"url":"https://cdn.example/two.png","size":"1024x1024"}],"usage":{"generated_images":2}}`, channelType: constant.ChannelTypeDoubaoVideo, reservation: 170000, charge: 15000,
		},
		{
			name: "hailuo-success", model: hailuo, plugin: "hailuo", path: "/v1/videos", vendorPath: "/v2/video_generation",
			request: `{"model":"MiniMax-H3","prompt":"scene","seconds":10,"resolution":"768P"}`,
			submit:  `{"task_id":"vendor-h3"}`, poll: `{"task":{"id":"vendor-h3","status":"succeeded","resolution":"768P","usage":{"output_seconds":6.5}}}`, channelType: constant.ChannelTypeMiniMax, reservation: 50000, charge: 32500,
		},
		{
			name: "hailuo-failure", model: hailuo, plugin: "hailuo", path: "/v1/videos", vendorPath: "/v2/video_generation",
			request: `{"model":"MiniMax-H3","prompt":"scene","seconds":10,"resolution":"768P"}`,
			submit:  `{"task_id":"vendor-h3"}`, poll: `{"task":{"id":"vendor-h3","status":"failed","error":{"message":"render failed"}}}`, channelType: constant.ChannelTypeMiniMax, reservation: 50000, charge: 0,
		},
		{
			name: "hailuo-equal-charge", model: hailuo, plugin: "hailuo", path: "/v1/videos", vendorPath: "/v2/video_generation",
			request: `{"model":"MiniMax-H3","prompt":"scene","seconds":10,"resolution":"768P"}`,
			submit:  `{"task_id":"vendor-h3"}`, poll: `{"task":{"id":"vendor-h3","status":"succeeded","usage":{"output_seconds":10}}}`, channelType: constant.ChannelTypeMiniMax, reservation: 50000, charge: 50000,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				switch {
				case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, tc.vendorPath):
					var payload map[string]any
					if !assert.NoError(t, common.DecodeJson(r.Body, &payload)) {
						http.Error(w, "unreadable", 400)
						return
					}
					assert.Equal(t, tc.model, payload["model"])
					if tc.model == seedream {
						assert.Equal(t, "2K", payload["size"])
						assert.Equal(t, true, payload["layer_decomposition"])
					} else {
						assert.Equal(t, "768P", payload["resolution"])
						assert.Equal(t, float64(10), payload["duration"])
					}
					_, _ = io.WriteString(w, tc.submit)
				case tc.poll != "" && r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/v2/query/video_generation/vendor-h3"):
					_, _ = io.WriteString(w, tc.poll)
				default:
					t.Errorf("unexpected vendor request %s %s", r.Method, r.URL.Path)
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			user := model.User{Username: tc.name, AffCode: tc.name, Status: common.UserStatusEnabled, Group: "default", Quota: initialQuota}
			require.NoError(t, db.Create(&user).Error)
			workspace, err := model.GetDomesticWorkspace(db, user.Id)
			require.NoError(t, err)
			key, err := model.IssueDomesticKey(db, user.Id, workspace.Projects[0].ID, "renderer")
			require.NoError(t, err)
			channel := model.Channel{Name: tc.name, Type: tc.channelType, Models: tc.model, Group: "default", Key: "fixture", BaseURL: &server.URL, Status: common.ChannelStatusEnabled}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, db.Create(&model.Ability{Group: "default", Model: tc.model, ChannelId: channel.Id, Enabled: true}).Error)
			model.InvalidatePricingCache()
			priceRecorder := httptest.NewRecorder()
			priceContext, _ := gin.CreateTestContext(priceRecorder)
			priceContext.Request = httptest.NewRequest(http.MethodGet, "/api/domestic/catalog", nil)
			GetDomesticCatalog(priceContext)
			require.Equal(t, http.StatusOK, priceRecorder.Code)
			assert.NotContains(t, priceRecorder.Body.String(), "vendor-private")
			assert.NotContains(t, priceRecorder.Body.String(), "channel_id")
			var catalog struct {
				Success bool
				Data    []domesticCatalogModel
			}
			require.NoError(t, common.DecodeJson(priceRecorder.Body, &catalog))
			require.True(t, catalog.Success)
			index := slices.IndexFunc(catalog.Data, func(item domesticCatalogModel) bool { return item.ModelName == tc.model })
			require.NotEqual(t, -1, index, "%#v", catalog.Data)
			item := catalog.Data[index]
			require.True(t, item.PricingAvailable, "%#v", item)
			assert.NotContains(t, item.SupportedEndpointTypes, constant.EndpointTypeOpenAI)
			assert.Contains(t, item.SupportedEndpointTypes, constant.EndpointTypeOpenAIResponse)
			prices := item.MediaPrices
			require.NotEmpty(t, prices, "%#v", item)
			// Reprice the invoice using only the rows displayed to a public visitor.
			var reservationUSD, actualUSD float64
			if tc.model == seedream {
				assert.Contains(t, item.SupportedEndpointTypes, constant.EndpointTypeImageGeneration)
				privatePrices := filterPricingByUsableGroups(model.GetPricing(), map[string]string{ordinary.Group: ""})
				require.NoError(t, model.CompleteDomesticMediaEndpoints(priceContext.Request.Context(), privatePrices))
				require.Len(t, privatePrices, 1)
				assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, privatePrices[0].SupportedEndpointTypes)
				mixed := filterPricingByUsableGroups(model.GetPricing(), map[string]string{ordinary.Group: "", "default": ""})
				require.NoError(t, model.CompleteDomesticMediaEndpoints(priceContext.Request.Context(), mixed))
				require.Len(t, mixed, 1)
				assert.Contains(t, mixed[0].SupportedEndpointTypes, constant.EndpointTypeOpenAI)
				assert.Contains(t, mixed[0].SupportedEndpointTypes, constant.EndpointTypeImageGeneration)
				for _, rate := range prices {
					if rate.Kind != "output_image" || rate.GenerationMode != "layers" {
						continue
					}
					switch rate.Resolution {
					case "up_to_1_5k":
						actualUSD += rate.USDPerUnit
					case "above_1_5k":
						actualUSD += rate.USDPerUnit
						reservationUSD = 17 * rate.USDPerUnit
					}
				}
			} else {
				assert.Contains(t, item.SupportedEndpointTypes, constant.EndpointTypeOpenAIVideo)
				for _, rate := range prices {
					if rate.Kind == "output_video" && rate.Resolution == "768P" {
						reservationUSD = 10 * rate.USDPerUnit
						if tc.name == "hailuo-equal-charge" {
							actualUSD = 10 * rate.USDPerUnit
						} else if tc.charge > 0 {
							actualUSD = 6.5 * rate.USDPerUnit
						}
					}
				}
			}
			assert.Equal(t, tc.reservation, common.QuotaRound(reservationUSD*common.QuotaPerUnit))
			assert.Equal(t, tc.charge, common.QuotaRound(actualUSD*common.QuotaPerUnit))
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.request))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set("username", user.Username)
			c.Set(common.RequestIdKey, tc.name)
			common.SetContextKey(c, constant.ContextKeyUserId, user.Id)
			common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
			common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
			common.SetContextKey(c, constant.ContextKeyTokenGroup, "default")
			common.SetContextKey(c, constant.ContextKeyUserQuota, initialQuota)
			common.SetContextKey(c, constant.ContextKeyDomesticProjectKey, true)
			common.SetContextKey(c, constant.ContextKeyTokenId, key.ID)
			middleware.PinTaskPluginEndpoint()(c)
			require.False(t, c.IsAborted(), rec.Body.String())
			pinValue, pinned := c.Get(pluginruntime.ContextKeyPinnedEndpoint)
			require.True(t, pinned)
			require.Equal(t, tc.plugin, pinValue.(pluginruntime.PinnedEndpoint).Plugin.Meta.Key)
			middleware.PrepareTaskPluginEndpoint()(c)
			require.False(t, c.IsAborted(), rec.Body.String())
			require.Equal(t, tc.model, c.GetString("resolved_task_model"))
			require.Nil(t, middleware.SetupContextForSelectedChannel(c, &channel, tc.model))
			info := taskSubmissionRelayInfo(nil)
			info.UserId, info.TokenId, info.TokenKey, info.TokenUnlimited = user.Id, key.ID, strings.TrimPrefix(key.Key, "sk-"), true
			info.UserQuota, info.UserGroup, info.UsingGroup, info.TokenGroup = initialQuota, "default", "default", "default"
			info.Action, info.OriginModelName = c.GetString("task_action"), tc.model
			info.PublicTaskID, info.LockedChannel = model.GenerateTaskID(), &channel
			info.UserSetting.BillingPreference = "wallet_only"
			outcome, taskErr := executeTaskSubmission(c, info)
			require.Nil(t, taskErr)
			require.NotNil(t, outcome)
			require.NotNil(t, outcome.Task.PrivateData.BillingContext)
			snapshot := outcome.Task.PrivateData.BillingContext.TieredSnapshot
			require.NotNil(t, snapshot)
			assert.Equal(t, tc.reservation, snapshot.EstimatedQuotaAfterGroup)
			if tc.poll != "" {
				assert.Equal(t, tc.reservation, outcome.Task.Quota)
				require.NoError(t, db.First(&user, user.Id).Error)
				assert.Equal(t, initialQuota-tc.reservation, user.Quota)
				assert.Equal(t, 1, service.RunTaskPollingOnce(context.Background(), nil).UnfinishedTasks)
			}
			var task model.Task
			require.NoError(t, db.Where("task_id = ?", info.PublicTaskID).First(&task).Error)
			if tc.charge == 0 {
				assert.Equal(t, model.TaskStatus(model.TaskStatusFailure), task.Status)
			} else {
				assert.Equal(t, model.TaskStatus(model.TaskStatusSuccess), task.Status)
				assert.Equal(t, tc.charge, task.Quota)
			}
			assert.Equal(t, 0, service.RunTaskPollingOnce(context.Background(), nil).UnfinishedTasks)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, initialQuota-tc.charge, user.Quota)
			var logs []model.Log
			require.NoError(t, db.Where("user_id = ? AND type IN ?", user.Id, []int{model.LogTypeConsume, model.LogTypeRefund}).Order("id ASC").Find(&logs).Error)
			if tc.poll == "" || tc.charge == tc.reservation {
				require.Len(t, logs, 1)
				assert.Equal(t, model.LogTypeConsume, logs[0].Type)
				assert.Equal(t, tc.charge, logs[0].Quota)
			} else {
				require.Len(t, logs, 2)
				assert.Equal(t, model.LogTypeConsume, logs[0].Type)
				assert.Equal(t, tc.reservation, logs[0].Quota)
				assert.Equal(t, model.LogTypeRefund, logs[1].Type)
				assert.Equal(t, tc.reservation-tc.charge, logs[1].Quota)
			}
			ledger, err := model.GetDomesticUsage(db, db, user.Id, 0, model.DomesticUsageQuery{TaskID: info.PublicTaskID, Page: 1, PageSize: 20})
			require.NoError(t, err)
			require.Len(t, ledger.Items, len(logs))
			assert.EqualValues(t, tc.charge, ledger.NetQuota)
			for _, item := range ledger.Items {
				assert.Equal(t, info.PublicTaskID, item.TaskID)
				assert.NotEmpty(t, item.RequestID)
			}
			switch tc.name {
			case "seedream-layers":
				assert.False(t, task.ResultRetrievable())
				assert.Empty(t, task.PrivateData.ResultURL)
				assert.JSONEq(t, `{"data":[{"url":"https://cdn.example/one.png"},{"url":"https://cdn.example/two.png"}]}`, string(task.Data))
				assert.JSONEq(t, tc.submit, string(outcome.Task.Data))
				for _, role := range []int{common.RoleCommonUser, common.RoleRootUser} {
					meta := tasksToDto([]*model.Task{&task}, false, role)[0]
					assert.True(t, meta.ResultDiscarded)
					assert.Empty(t, meta.Data)
				}
				common.SetContextKey(c, constant.ContextKeyOriginTasks, []*model.Task{&task})
				require.Nil(t, relay.ApplyChannelPin(c, info))
				require.Len(t, info.OriginTasks, 1)
				assert.Empty(t, info.OriginTasks[0].Data)
				item := ledger.Items[0]
				require.NotNil(t, item.MediaUsage)
				require.NotNil(t, item.MediaUsage.ImagesUpTo1_5K)
				require.NotNil(t, item.MediaUsage.ImagesAbove1_5K)
				assert.Equal(t, "settled", item.MediaUsageStage)
				assert.Equal(t, 1, *item.MediaUsage.ImagesUpTo1_5K)
				assert.Equal(t, 1, *item.MediaUsage.ImagesAbove1_5K)
			case "hailuo-success":
				require.NotNil(t, ledger.Items[0].MediaUsage)
				require.NotNil(t, ledger.Items[1].MediaUsage)
				require.NotNil(t, ledger.Items[0].MediaUsage.Seconds)
				require.NotNil(t, ledger.Items[1].MediaUsage.Seconds)
				assert.Equal(t, "settled", ledger.Items[0].MediaUsageStage)
				assert.Equal(t, 6.5, *ledger.Items[0].MediaUsage.Seconds)
				assert.Equal(t, "estimated", ledger.Items[1].MediaUsageStage)
				assert.Equal(t, 10.0, *ledger.Items[1].MediaUsage.Seconds)
			case "hailuo-failure":
				assert.Nil(t, ledger.Items[0].MediaUsage)
				assert.Empty(t, ledger.Items[0].MediaUsageStage)
				assert.Equal(t, "estimated", ledger.Items[1].MediaUsageStage)
			case "hailuo-equal-charge":
				require.NotNil(t, ledger.Items[0].MediaUsage)
				require.NotNil(t, ledger.Items[0].MediaUsage.Seconds)
				assert.Equal(t, "settled", ledger.Items[0].MediaUsageStage)
				assert.Equal(t, 10.0, *ledger.Items[0].MediaUsage.Seconds)
				assert.Empty(t, ledger.Items[0].MediaUsage.Resolution)
				assert.Zero(t, ledger.RefundedQuota)
			}
			byRequest, err := model.GetDomesticUsage(db, db, user.Id, 0, model.DomesticUsageQuery{RequestID: ledger.Items[0].RequestID, Page: 1, PageSize: 20})
			require.NoError(t, err)
			require.Len(t, byRequest.Items, 1)
			assert.Equal(t, ledger.Items[0].MediaUsage, byRequest.Items[0].MediaUsage)
			unfiltered, err := model.GetDomesticUsage(db, db, user.Id, 0, model.DomesticUsageQuery{Page: 1, PageSize: 20})
			require.NoError(t, err)
			for _, item := range unfiltered.Items {
				assert.Nil(t, item.MediaUsage)
			}
		})
	}
}

func TestDomesticMediaPricesMatchImageSettlement(t *testing.T) {
	const expression = `tier("private-lane", (u("layer_decomposition") ? u("images_up_to_1_5k")*0.015+u("images_above_1_5k")*0.03 : u("images_up_to_1_5k")*0.03+u("images_above_1_5k")*0.06) + max(u("input_images")-1, 0)*0.002)`
	schema := map[string]pluginruntime.UsageFieldSchema{
		"images_up_to_1_5k":   {Type: "number", Unit: "count"},
		"images_above_1_5k":   {Type: "number", Unit: "count"},
		"input_images":        {Type: "number", Unit: "count"},
		"layer_decomposition": {Type: "boolean"},
	}
	item, visible := domesticPublicModel(model.Pricing{
		ModelName:              "doubao-seedream-5-0-pro-260628",
		SupportedEndpointTypes: []constant.EndpointType{constant.EndpointTypeImageGeneration},
		BillingMode:            billing_setting.BillingModeTieredExpr,
		BillingExpr:            expression,
		BillingUsageSchema:     schema,
	})
	require.True(t, visible)
	require.True(t, item.PricingAvailable)
	assert.Equal(t, []domesticMediaRate{
		{Kind: "output_image", Resolution: "up_to_1_5k", GenerationMode: "standard", USDPerUnit: 0.03},
		{Kind: "output_image", Resolution: "above_1_5k", GenerationMode: "standard", USDPerUnit: 0.06},
		{Kind: "reference_image", GenerationMode: "standard", IncludedUnits: 1, USDPerUnit: 0.002},
		{Kind: "output_image", Resolution: "up_to_1_5k", GenerationMode: "layers", USDPerUnit: 0.015},
		{Kind: "output_image", Resolution: "above_1_5k", GenerationMode: "layers", USDPerUnit: 0.03},
		{Kind: "reference_image", GenerationMode: "layers", IncludedUnits: 1, USDPerUnit: 0.002},
	}, item.MediaPrices)
	for _, tc := range []struct {
		layers bool
		inputs float64
		want   float64
	}{{false, 0, 0.09}, {true, 1, 0.045}, {true, 3, 0.049}} {
		cost, _, err := billingexpr.RunExprWithRequest(expression, billingexpr.TokenParams{}, billingexpr.RequestInput{Usage: map[string]any{
			"layer_decomposition": tc.layers, "images_up_to_1_5k": 1.0, "images_above_1_5k": 1.0, "input_images": tc.inputs,
		}})
		require.NoError(t, err)
		assert.InDelta(t, tc.want, cost, 1e-9)
	}
	body, err := common.Marshal(item)
	require.NoError(t, err)
	assert.NotContains(t, string(body), "private-lane")
	assert.NotContains(t, string(body), "billing_expr")
}

func TestDomesticMediaPricesMatchVideoSettlement(t *testing.T) {
	const expression = `(u("resolution") == "768P" ? tier("private-768",u("seconds")*0.05+u("input_video_seconds")*0.05) : tier("private-2k",u("seconds")*0.08+0.08*u("input_video_seconds"))) + max(u("input_images")-5,0)*0.02`
	schema := map[string]pluginruntime.UsageFieldSchema{
		"seconds":             {Type: "number", Unit: "second"},
		"input_video_seconds": {Type: "number", Unit: "second"},
		"input_images":        {Type: "number", Unit: "count"},
		"resolution":          {Enum: []string{"768P", "2K"}},
	}
	item, visible := domesticPublicModel(model.Pricing{
		ModelName:              "MiniMax-H3",
		SupportedEndpointTypes: []constant.EndpointType{constant.EndpointTypeOpenAIVideo},
		BillingPluginVariants: []model.PricingPluginVariant{
			{PluginKey: "private first", BillingExpr: expression, BillingUsageSchema: schema},
			{PluginKey: "private second", BillingExpr: expression, BillingUsageSchema: schema},
		},
	})
	require.True(t, visible)
	require.True(t, item.PricingAvailable)
	assert.Equal(t, []domesticMediaRate{
		{Kind: "output_video", Resolution: "768P", USDPerUnit: 0.05},
		{Kind: "reference_video", Resolution: "768P", USDPerUnit: 0.05},
		{Kind: "reference_image", Resolution: "768P", USDPerUnit: 0.02, IncludedUnits: 5},
		{Kind: "output_video", Resolution: "2K", USDPerUnit: 0.08},
		{Kind: "reference_video", Resolution: "2K", USDPerUnit: 0.08},
		{Kind: "reference_image", Resolution: "2K", USDPerUnit: 0.02, IncludedUnits: 5},
	}, item.MediaPrices)
	for resolution, want := range map[string]float64{"768P": 0.465, "2K": 0.732} {
		cost, _, err := billingexpr.RunExprWithRequest(expression, billingexpr.TokenParams{}, billingexpr.RequestInput{Usage: map[string]any{
			"resolution": resolution, "seconds": 6.5, "input_video_seconds": 2.4, "input_images": 6.0,
		}})
		require.NoError(t, err)
		assert.InDelta(t, want, cost, 1e-9)
	}
	body, err := common.Marshal(item)
	require.NoError(t, err)
	assert.NotContains(t, string(body), "private")
	assert.Equal(t, []domesticMediaRate{
		{Kind: "request", Resolution: "768P"},
		{Kind: "request", Resolution: "2K", USDPerUnit: 0.08},
	}, domesticTaskRateRows(`u("resolution") == "768P" ? 0.0 : 0.08`, schema, false, true))
}

func TestDomesticMediaPricesDoNotPublishUnrepresentableVariants(t *testing.T) {
	schema := map[string]pluginruntime.UsageFieldSchema{
		"seconds":    {Type: "number", Unit: "second"},
		"resolution": {Enum: []string{"768P", "2K"}},
		"other":      {Type: "number", Unit: "count"},
	}
	for _, expression := range []string{
		`u("seconds")*0.01`,
		`u("other")*0.01`,
		`header("X-Private") == "a" ? u("seconds")*0.01 : u("seconds")*0.02`,
		`u("resolution") == "private-route" ? u("seconds")*0.03 : u("seconds")*0.02`,
		`u("seconds") * p`,
	} {
		t.Run(expression, func(t *testing.T) {
			item, visible := domesticPublicModel(model.Pricing{
				ModelName:              "MiniMax-H3-Max",
				SupportedEndpointTypes: []constant.EndpointType{constant.EndpointTypeOpenAIVideo},
				BillingPluginVariants: []model.PricingPluginVariant{
					{BillingExpr: `u("seconds")*0.02`, BillingUsageSchema: schema},
					{BillingExpr: expression, BillingUsageSchema: schema},
				},
			})
			require.True(t, visible)
			assert.False(t, item.PricingAvailable)
			assert.Empty(t, item.MediaPrices)
			assert.Empty(t, item.BillingExpr)
		})
	}
}
