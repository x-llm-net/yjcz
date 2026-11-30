package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetStatusEnablesOnlyPublishedLegalDocuments(t *testing.T) {
	settings := system_setting.GetLegalSettings()
	original := *settings
	t.Cleanup(func() { *settings = original })

	tests := []struct {
		name             string
		agreement        string
		privacy          string
		agreementEnabled bool
		privacyEnabled   bool
	}{
		{
			name:      "whitespace-only documents",
			agreement: " \r\n\t ",
			privacy:   "\u00a0\u3000 ",
		},
		{
			name:             "published agreement only",
			agreement:        " \n # User agreement \n ",
			privacy:          "\t ",
			agreementEnabled: true,
		},
		{
			name:           "published privacy policy only",
			agreement:      " ",
			privacy:        " https://example.test/privacy ",
			privacyEnabled: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			settings.UserAgreement = tt.agreement
			settings.PrivacyPolicy = tt.privacy

			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)
			GetStatus(c)

			var payload struct {
				Success bool `json:"success"`
				Data    struct {
					UserAgreementEnabled *bool `json:"user_agreement_enabled"`
					PrivacyPolicyEnabled *bool `json:"privacy_policy_enabled"`
				} `json:"data"`
			}
			require.Equal(t, http.StatusOK, recorder.Code)
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			require.True(t, payload.Success)
			require.NotNil(t, payload.Data.UserAgreementEnabled)
			require.NotNil(t, payload.Data.PrivacyPolicyEnabled)
			assert.Equal(t, tt.agreementEnabled, *payload.Data.UserAgreementEnabled)
			assert.Equal(t, tt.privacyEnabled, *payload.Data.PrivacyPolicyEnabled)
		})
	}
}
