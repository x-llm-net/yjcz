package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticProjectTokenAddsModelTargetConstraint(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.DB.AutoMigrate(&model.Token{}))
	require.NoError(t, model.MigrateDomesticWorkspace(model.DB))
	require.NoError(t, model.MigrateDomesticKeys(model.DB))
	t.Setenv("LOG_SQL_DSN", "")
	require.NoError(t, model.InitLogDB())
	user := createMiddlewarePATUser(t, "project-route-test", "project-route-test-pat")
	workspace, err := model.GetDomesticWorkspace(model.DB, user.Id)
	require.NoError(t, err)
	issued, err := model.IssueDomesticKey(model.DB, user.Id, workspace.Projects[0].ID, "project")
	require.NoError(t, err)
	admin := createMiddlewarePATUser(t, "operator-route-test", "operator-route-test-pat")
	require.NoError(t, model.DB.Model(admin).Update("role", common.RoleAdminUser).Error)
	const adminKey = "operatortestkeyfortargetfilter"
	require.NoError(t, model.DB.Create(&model.Token{
		UserId: admin.Id, Name: "legacy", Key: adminKey, Status: common.TokenStatusEnabled,
		ExpiredTime: -1, UnlimitedQuota: true,
	}).Error)

	for _, tc := range []struct {
		name, credential string
		middleware       gin.HandlerFunc
		wantFilter       bool
	}{
		{"domestic project", issued.Key, TokenAuth(), true},
		{"legacy operator", "sk-" + adminKey, TokenAuth(), false},
		{"read-only statistics", issued.Key, TokenAuthReadOnly(), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine := gin.New()
			engine.GET("/v1/test", tc.middleware, func(c *gin.Context) {
				filters := service.GetChannelConstraints(c).Filters
				if tc.wantFilter {
					assert.Equal(t, []dto.ChannelFilter{{Kind: dto.FilterDomesticModelTarget}}, filters)
				} else {
					assert.Empty(t, filters)
				}
				c.Status(http.StatusNoContent)
			})
			req := httptest.NewRequest(http.MethodGet, "/v1/test", nil)
			req.Header.Set("Authorization", "Bearer "+tc.credential)
			resp := httptest.NewRecorder()
			engine.ServeHTTP(resp, req)
			assert.Equal(t, http.StatusNoContent, resp.Code, resp.Body.String())
		})
	}
}
