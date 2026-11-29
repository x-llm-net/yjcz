package model_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestDomesticEnterpriseReviewEndpointsRequireRoot(t *testing.T) {
	for _, role := range []int{common.RoleCommonUser, common.RoleAdminUser} {
		for _, request := range []struct {
			method, path string
			handler      gin.HandlerFunc
		}{
			{http.MethodGet, "/applications", controller.ListDomesticEnterpriseApplications},
			{http.MethodPost, "/applications/3", controller.ReviewDomesticEnterprise},
		} {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(request.method, request.path, nil)
			c.Set("role", role)
			request.handler(c)
			assert.Equal(t, http.StatusForbidden, w.Code)
			assert.NotContains(t, w.Body.String(), "credit_code")
		}
	}
}
