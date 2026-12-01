package controller

import (
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticModelSpecsDatabaseMatrix(t *testing.T) {
	for _, database := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(database.kind, func(t *testing.T) {
			dsn := os.Getenv(database.env)
			if database.env != "" && dsn == "" {
				t.Skip(database.env + " is not configured")
			}
			db := modelManagementDB(t, database.kind, dsn)
			t.Cleanup(model.InvalidatePricingCache)
			require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
			// Recreate the previous table shape and migrate an existing row in place.
			const legacyName = "deepseek-chat-pre-display-name"
			require.NoError(t, db.Exec("ALTER TABLE models DROP COLUMN public_display_name").Error)
			legacy := model.Model{ModelName: legacyName, Status: 1, PublicDescription: common.GetPointer("Existing description")}
			require.NoError(t, db.Omit("PublicDisplayName").Create(&legacy).Error)
			require.NoError(t, db.AutoMigrate(&model.Model{}))
			var migrated model.Model
			require.NoError(t, db.First(&migrated, legacy.Id).Error)
			assert.Equal(t, legacyName, migrated.ModelName)
			assert.Equal(t, legacy.PublicDescription, migrated.PublicDescription)
			assert.Nil(t, migrated.PublicDisplayName)
			const exact, sibling = "deepseek-chat-specs", "deepseek-chat-specs-sibling"
			withTieredBillingConfig(t, map[string]string{exact: "tiered_expr", sibling: "tiered_expr"}, map[string]string{exact: "p + c", sibling: "p + c"})
			channel := model.Channel{Type: constant.ChannelTypeOpenAI, Group: "default",
				Models: exact + "," + sibling, Status: common.ChannelStatusEnabled}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, channel.AddAbilities(db))
			// An older database or import can have metadata row shapes that
			// have not passed the model editor validation.
			require.NoError(t, db.Create(&model.Model{ModelName: "deepseek-chat-specs-", NameRule: model.NameRulePrefix,
				PublicDisplayName: common.GetPointer("Wildcard display name"),
				ContextLength:     common.GetPointer(int32(500)), MaxOutputTokens: common.GetPointer(int32(25)),
				InputModalities: model.ModelInputModalities{"audio"}}).Error)

			write := func(handler gin.HandlerFunc, method, path string, input map[string]any, success bool) model.Model {
				t.Helper()
				var result struct {
					Success bool
					Data    model.Model
				}
				recorder := modelManagementRequest(t, handler, method, path, input, &result)
				require.Equal(t, success, result.Success, recorder.Body.String())
				return result.Data
			}
			catalog := func() map[string]domesticCatalogModel {
				t.Helper()
				var result struct {
					Success bool
					Data    []domesticCatalogModel
				}
				recorder := modelManagementRequest(t, GetDomesticCatalog, http.MethodGet, "/api/domestic/catalog", nil, &result)
				require.True(t, result.Success, recorder.Body.String())
				items := make(map[string]domesticCatalogModel, len(result.Data))
				for _, item := range result.Data {
					items[item.ModelName] = item
				}
				require.Contains(t, items, exact)
				require.Contains(t, items, sibling)
				assert.Empty(t, items[sibling].PublicDisplayName)
				require.Nil(t, items[sibling].ContextLength)
				require.Nil(t, items[sibling].MaxOutputTokens)
				require.Equal(t, []string{"text"}, items[sibling].InputModalities)
				return items
			}
			for _, invalid := range []map[string]any{
				{"public_display_name": strings.Repeat("模", 81)},
				{"public_display_name": "First\nSecond"},
				{"public_display_name": "First\u2028Second"},
				{"public_display_name": "First\u0000Second"},
				{"public_display_name": "Wildcard", "name_rule": model.NameRulePrefix},
				{"public_display_name": "Wildcard", "name_rule": model.NameRuleSuffix},
				{"public_display_name": "Wildcard", "name_rule": model.NameRuleContains},
				{"context_length": -1},
				{"context_length": 1.5},
				{"context_length": int64(2147483648)},
				{"max_output_tokens": -1},
				{"context_length": 100, "max_output_tokens": 101},
				{"input_modalities": []string{"binary"}},
				{"input_modalities": []string{"text", "text"}},
				{"input_modalities": []string{"image"}, "name_rule": model.NameRulePrefix},
			} {
				invalid["model_name"], invalid["status"] = exact, 1
				write(CreateModelMeta, http.MethodPost, "/api/models/", invalid, false)
			}

			displayName := strings.Repeat("模", 79) + "🦉"
			created := write(CreateModelMeta, http.MethodPost, "/api/models/", map[string]any{
				"model_name": exact, "status": 1, "sync_official": 1, "context_length": 200, "max_output_tokens": 100,
				"input_modalities":    []string{"text", "image", "audio", "video", "file"},
				"public_display_name": "  " + displayName + "  ",
			}, true)
			assert.Equal(t, common.GetPointer(displayName), created.PublicDisplayName)
			first := catalog()[exact]
			assert.Equal(t, displayName, first.PublicDisplayName)
			require.NotNil(t, first.ContextLength)
			require.NotNil(t, first.MaxOutputTokens)
			assert.EqualValues(t, 200, *first.ContextLength)
			assert.EqualValues(t, 100, *first.MaxOutputTokens)
			assert.Equal(t, []string{"text", "image", "audio", "video", "file"}, first.InputModalities)

			update := func(values map[string]any, success bool) {
				t.Helper()
				values["id"], values["model_name"], values["status"] = created.Id, exact, 1
				write(UpdateModelMeta, http.MethodPut, "/api/models/", values, success)
			}
			update(map[string]any{"public_display_name": "First\rSecond"}, false)
			update(map[string]any{"context_length": 50}, false)
			update(map[string]any{"max_output_tokens": 201}, false)
			update(map[string]any{"max_output_tokens": 180, "name_rule": model.NameRuleSuffix}, false)
			update(map[string]any{"description": "unrelated metadata update"}, true)
			assert.Equal(t, first, catalog()[exact])

			statusOnly := write(UpdateModelMeta, http.MethodPut, "/api/models/?status_only=true", map[string]any{
				"id": created.Id, "status": 1, "context_length": 1, "max_output_tokens": 2, "input_modalities": []string{"video"},
				"public_display_name": "Ignored display name",
			}, true)
			assert.Nil(t, statusOnly.PublicDisplayName)
			assert.Nil(t, statusOnly.ContextLength)
			assert.Nil(t, statusOnly.MaxOutputTokens)
			assert.Nil(t, statusOnly.InputModalities)
			assert.Equal(t, first, catalog()[exact])

			legacyPricing, err := common.Marshal(model.GetPricing())
			require.NoError(t, err)
			assert.NotContains(t, string(legacyPricing), "public_display_name")
			assert.NotContains(t, string(legacyPricing), "context_length")
			assert.NotContains(t, string(legacyPricing), "max_output_tokens")
			assert.NotContains(t, string(legacyPricing), "input_modalities")

			local := model.Model{}
			require.NoError(t, db.First(&local, created.Id).Error)
			official := model.MetadataSyncUpdate{
				MetadataSyncSelection: model.MetadataSyncSelection{
					ModelName: exact, RecordVersion: model.MetadataRecordVersion(&local, nil, nil),
				},
				Values: model.MetadataValues{Description: "Official metadata description", Status: 1},
			}
			for _, field := range []string{"public_display_name", "context_length", "max_output_tokens", "input_modalities"} {
				official.Fields = []string{field}
				_, err := model.ApplyMetadataSync([]model.MetadataSyncUpdate{official}, nil)
				assert.ErrorContains(t, err, "unsupported metadata field: "+field)
			}
			official.Fields = []string{"description"}
			// The edit path above intentionally sent the full existing API
			// metadata shape. Set its sync flag before an official write.
			update(map[string]any{"sync_official": 1}, true)
			require.NoError(t, db.First(&local, created.Id).Error)
			official.RecordVersion = model.MetadataRecordVersion(&local, nil, nil)
			_, err = model.ApplyMetadataSync([]model.MetadataSyncUpdate{official}, nil)
			require.NoError(t, err)
			model.RefreshPricing()
			assert.Equal(t, first, catalog()[exact])

			update(map[string]any{"public_display_name": " DeepSeek Chat "}, true)
			assert.Equal(t, "DeepSeek Chat", catalog()[exact].PublicDisplayName)
			update(map[string]any{"public_display_name": "", "context_length": 0, "max_output_tokens": 350, "input_modalities": []string{}}, true)
			cleared := catalog()[exact]
			assert.Empty(t, cleared.PublicDisplayName)
			clearedResponse := modelManagementRequest(t, GetDomesticCatalog, http.MethodGet, "/api/domestic/catalog", nil, nil)
			assert.NotContains(t, clearedResponse.Body.String(), "public_display_name")
			assert.Nil(t, cleared.ContextLength)
			require.NotNil(t, cleared.MaxOutputTokens)
			assert.EqualValues(t, 350, *cleared.MaxOutputTokens)
			assert.Equal(t, []string{"text"}, cleared.InputModalities)

			update(map[string]any{"max_output_tokens": 0}, true)
			assert.Nil(t, catalog()[exact].MaxOutputTokens)
		})
	}
}
