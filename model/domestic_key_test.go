package model

import (
	"errors"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticKeysAuthenticateMaskAndRevoke(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	oldDB, oldRedis := DB, common.RedisEnabled
	DB, common.RedisEnabled = db, false
	t.Cleanup(func() { DB, common.RedisEnabled = oldDB, oldRedis })
	w, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	projectID := w.Projects[0].ID
	second, err := CreateDomesticProject(db, 1, "production", "")
	require.NoError(t, err)
	issued, err := IssueDomesticKey(db, 1, projectID, "mobile")
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(issued.Key, "sk-"))
	raw := strings.TrimPrefix(issued.Key, "sk-")
	validated, err := ValidateUserToken(raw)
	require.NoError(t, err)
	assert.Equal(t, 1, validated.UserId)
	assert.Equal(t, issued.ID, validated.Id)
	assert.Equal(t, "", validated.Group)
	assert.EqualValues(t, -1, validated.ExpiredTime)

	keys, err := ListDomesticKeys(db, 1, projectID)
	require.NoError(t, err)
	require.Len(t, keys, 1)
	rendered, err := common.Marshal(keys)
	require.NoError(t, err)
	assert.NotContains(t, string(rendered), raw)
	assert.Equal(t, "sk-"+MaskTokenKey(raw), keys[0].MaskedKey)
	none, err := ListDomesticKeys(db, 1, second.ID)
	require.NoError(t, err)
	assert.Empty(t, none)
	_, err = IssueDomesticKey(db, 2, projectID, "foreign")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = ListDomesticKeys(db, 2, projectID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = DisableDomesticKey(db, 2, projectID, issued.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = DisableDomesticKey(db, 1, second.ID, issued.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	protected, err := DomesticProjectKeyIDs(db, 1, []int{issued.ID})
	require.NoError(t, err)
	assert.Equal(t, []int{issued.ID}, protected)
	other, err := DomesticProjectKeyIDs(db, 2, []int{issued.ID})
	require.NoError(t, err)
	assert.Empty(t, other)
	for range 2 {
		view, err := DisableDomesticKey(db, 1, projectID, issued.ID)
		require.NoError(t, err)
		assert.False(t, view.Enabled)
	}
	_, err = ValidateUserToken(raw)
	assert.ErrorIs(t, err, ErrTokenInvalid)
}

func TestDomesticKeyExpiryAppliesToListingAndAuthorization(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	projectID := workspace.Projects[0].ID
	now := common.GetTimestamp()
	past := now - 1
	_, err = IssueDomesticKey(db, 1, projectID, "already expired", DomesticKeyOptions{ExpiredTime: &past})
	require.ErrorIs(t, err, ErrDomesticKeyExpiry)

	future := now + 300
	issued, err := IssueDomesticKey(db, 1, projectID, "temporary", DomesticKeyOptions{ExpiredTime: &future})
	require.NoError(t, err)
	assert.Equal(t, future, issued.ExpiredTime)
	assert.True(t, issued.Enabled)
	assert.False(t, issued.Expired)

	cached := Token{Id: issued.ID, UserId: 1, Status: common.TokenStatusEnabled, ExpiredTime: future}
	domestic, err := ValidateDomesticKeyAccess(db, &cached)
	require.NoError(t, err)
	assert.True(t, domestic)
	require.NoError(t, db.Model(&Token{}).Where("id = ?", issued.ID).Update("expired_time", past).Error)

	keys, err := ListDomesticKeys(db, 1, projectID)
	require.NoError(t, err)
	require.Len(t, keys, 1)
	assert.Equal(t, past, keys[0].ExpiredTime)
	assert.False(t, keys[0].Enabled)
	assert.True(t, keys[0].Expired)
	domestic, err = ValidateDomesticKeyAccess(db, &cached)
	require.ErrorIs(t, err, ErrTokenInvalid)
	assert.True(t, domestic)
}

func TestDomesticAccountKeysRequireAccountManagementAndKeepProjectScope(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	owner, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	other, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	project, err := CreateDomesticProject(db, 1, "Production", "")
	require.NoError(t, err)
	first, err := IssueDomesticKey(db, 1, owner.Projects[0].ID, "Default integration")
	require.NoError(t, err)
	second, err := IssueDomesticKey(db, 1, project.ID, "Production job", DomesticKeyOptions{Kind: "project"})
	require.NoError(t, err)
	foreign, err := IssueDomesticKey(db, 2, other.Projects[0].ID, "Private integration")
	require.NoError(t, err)
	require.NoError(t, db.Create(&Token{UserId: 1, Name: "Unmapped key", Key: "outside-projects"}).Error)

	accountID := owner.Account.ID
	rows, err := ListDomesticAccountKeys(db, 1, accountID)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	assert.Equal(t, second.ID, rows[0].ID)
	assert.Equal(t, project.ID, rows[0].ProjectID)
	assert.Equal(t, first.ID, rows[1].ID)
	assert.Equal(t, owner.Projects[0].ID, rows[1].ProjectID)
	assert.Equal(t, "workspace-one", rows[1].CreatorUsername)
	rendered, err := common.Marshal(rows)
	require.NoError(t, err)
	assert.NotContains(t, string(rendered), first.Key)
	assert.NotContains(t, string(rendered), second.Key)

	_, err = ListDomesticAccountKeys(db, 2, accountID)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, db.Model(&owner.Account).Update("kind", "enterprise").Error)
	member := DomesticAccountMember{AccountID: accountID, UserID: 2, Role: "admin"}
	require.NoError(t, db.Create(&member).Error)
	adminRows, err := ListDomesticAccountKeys(db, 2, accountID)
	require.NoError(t, err)
	assert.Equal(t, rows, adminRows)
	ownRows, err := ListDomesticAccountKeys(db, 2, other.Account.ID)
	require.NoError(t, err)
	require.Len(t, ownRows, 1)
	assert.Equal(t, foreign.ID, ownRows[0].ID)

	require.NoError(t, db.Model(&member).Update("role", "member").Error)
	require.NoError(t, db.Create(&DomesticProjectGrant{ProjectID: project.ID, UserID: 2, Role: "admin"}).Error)
	_, err = ListDomesticAccountKeys(db, 2, accountID)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
	projectRows, err := ListDomesticKeys(db, 2, project.ID)
	require.NoError(t, err)
	assert.Equal(t, []DomesticKeyView{rows[0]}, projectRows)
}

func TestDomesticKeyIssuanceCountsAllTokensAndRollsBack(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	w, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	projectID := w.Projects[0].ID
	require.NoError(t, db.Create(&Token{UserId: 1, Name: "legacy", Key: "legacy-test-token"}).Error)
	config := operation_setting.GetTokenSetting()
	previous := config.MaxUserTokens
	config.MaxUserTokens = 2
	t.Cleanup(func() { config.MaxUserTokens = previous })
	start := make(chan struct{})
	results := make(chan error, 2)
	for range 2 {
		go func() { <-start; _, err := IssueDomesticKey(db, 1, projectID, "parallel"); results <- err }()
	}
	close(start)
	success, denied := 0, 0
	for range 2 {
		err := <-results
		switch {
		case err == nil:
			success++
		case errors.Is(err, ErrDomesticKeyLimit):
			denied++
		default:
			t.Fatal(err)
		}
	}
	assert.Equal(t, 1, success)
	assert.Equal(t, 1, denied)
	config.MaxUserTokens = 3
	_, err = IssueDomesticKey(db, 1, projectID, strings.Repeat("中", 17))
	assert.ErrorIs(t, err, ErrDomesticKeyName)
	// An unavailable mapping table must abort issuance of the gateway token, too.
	require.NoError(t, db.Migrator().DropTable(&DomesticProjectKey{}))
	_, err = IssueDomesticKey(db, 1, projectID, "never-visible")
	require.Error(t, err)
	var count int64
	require.NoError(t, db.Model(&Token{}).Where("user_id = ?", 1).Count(&count).Error)
	assert.EqualValues(t, 2, count)
}
