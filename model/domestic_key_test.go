package model

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func domesticLegacyKey(t *testing.T, db *gorm.DB, creatorID, payerID, projectID int, name, kind string) DomesticKeyIssued {
	t.Helper()
	secret, err := common.GenerateKey()
	require.NoError(t, err)
	token := Token{UserId: payerID, Name: name, Key: secret, Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}
	require.NoError(t, db.Create(&token).Error)
	require.NoError(t, db.Create(&DomesticProjectKey{TokenID: token.Id, ProjectID: projectID, CreatorUserID: creatorID, Kind: kind}).Error)
	return DomesticKeyIssued{DomesticKeyView: DomesticKeyView{ID: token.Id, Name: name}, Key: "sk-" + secret}
}

func TestDomesticKeysLatestRecordedUsageUsesAuthorizedKeysAndSeparateLogs(t *testing.T) {
	mainDB := domesticWorkspaceFixture(t)
	require.NoError(t, mainDB.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(mainDB))
	workspace, err := GetDomesticWorkspace(mainDB, 1)
	require.NoError(t, err)
	projectID := workspace.Projects[0].ID
	used, err := IssueDomesticKey(mainDB, 1, projectID, "Used key")
	require.NoError(t, err)
	unused, err := IssueDomesticKey(mainDB, 1, projectID, "Unused key")
	require.NoError(t, err)
	otherProject, err := CreateDomesticProject(mainDB, 1, "other project", "")
	require.NoError(t, err)
	other, err := IssueDomesticKey(mainDB, 1, otherProject.ID, "Other project key")
	require.NoError(t, err)

	logDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "logs.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := logDB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, logDB.AutoMigrate(&Log{}))
	require.NoError(t, logDB.Omit("channel_name").Create(&[]Log{
		{UserId: 1, TokenId: used.ID, Type: LogTypeConsume, CreatedAt: 110},
		{UserId: 1, TokenId: used.ID, Type: LogTypeConsume, CreatedAt: 100},
		{UserId: 1, TokenId: used.ID, Type: LogTypeError, CreatedAt: 120},
		{UserId: 1, TokenId: used.ID, Type: LogTypeRefund, CreatedAt: 130},
		{UserId: 2, TokenId: used.ID, Type: LogTypeConsume, CreatedAt: 140},
		{UserId: 1, TokenId: other.ID, Type: LogTypeConsume, CreatedAt: 150},
	}).Error)
	require.NoError(t, mainDB.Model(&Token{}).Where("id = ?", unused.ID).Update("accessed_time", 160).Error)
	require.NoError(t, mainDB.Model(&Token{}).Where("id = ?", used.ID).Update("used_quota", 125).Error)

	projectRows, err := ListDomesticKeys(mainDB, 1, projectID)
	require.NoError(t, err)
	require.NoError(t, FillDomesticKeyRecordedUsage(logDB, projectRows))
	require.Len(t, projectRows, 2)
	assert.Equal(t, unused.ID, projectRows[0].ID)
	assert.Zero(t, projectRows[0].UsedQuota)
	assert.Equal(t, common.GetPointer(int64(0)), projectRows[0].LastRecordedUsageAt)
	assert.Equal(t, used.ID, projectRows[1].ID)
	assert.Equal(t, 125, projectRows[1].UsedQuota)
	assert.Equal(t, common.GetPointer(int64(110)), projectRows[1].LastRecordedUsageAt)

	accountRows, err := ListDomesticAccountKeys(mainDB, 1, workspace.Account.ID)
	require.NoError(t, err)
	require.NoError(t, FillDomesticKeyRecordedUsage(logDB, accountRows))
	require.Len(t, accountRows, 3)
	assert.Equal(t, other.ID, accountRows[0].ID)
	assert.Equal(t, common.GetPointer(int64(150)), accountRows[0].LastRecordedUsageAt)
	assert.Equal(t, projectRows, accountRows[1:])
}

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

func TestDeleteDomesticKeyRevokesAccessAndPreservesAccounting(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}, &Log{}))
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, MigrateDomesticEnterprise(db))
	oldDB, oldRedis, oldBatch := DB, common.RedisEnabled, common.BatchUpdateEnabled
	DB, common.RedisEnabled, common.BatchUpdateEnabled = db, false, false
	t.Cleanup(func() { DB, common.RedisEnabled, common.BatchUpdateEnabled = oldDB, oldRedis, oldBatch })

	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	accountID, projectID := workspace.Account.ID, workspace.Projects[0].ID
	require.NoError(t, db.Model(&workspace.Account).Update("kind", "enterprise").Error)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: accountID, UserID: 2, Role: "member"}).Error)
	require.NoError(t, SetDomesticProjectMemberRole(db, 1, projectID, 2, "member"))
	managerKey, err := IssueDomesticKey(db, 1, projectID, "project", DomesticKeyOptions{Kind: "project"})
	require.NoError(t, err)
	memberKey := domesticLegacyKey(t, db, 2, 1, projectID, "member", "personal")
	_, err = DeleteDomesticKey(db, 2, projectID, managerKey.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = DeleteDomesticKey(db, 3, projectID, memberKey.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	require.NoError(t, db.Omit("channel_name").Create(&Log{UserId: 1, TokenId: memberKey.ID, TokenName: memberKey.Name, Type: LogTypeConsume, Quota: 9}).Error)
	for range 2 {
		deleted, err := DeleteDomesticKey(db, 2, projectID, memberKey.ID)
		require.NoError(t, err)
		assert.False(t, deleted.Enabled)
		assert.Equal(t, memberKey.ID, deleted.ID)
	}
	_, err = DisableDomesticKey(db, 2, projectID, memberKey.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	_, err = ValidateUserToken(strings.TrimPrefix(memberKey.Key, "sk-"))
	assert.ErrorIs(t, err, ErrTokenInvalid)
	token, err := GetTokenById(memberKey.ID)
	require.NoError(t, err)
	isProjectKey, err := ValidateDomesticKeyAccess(db, token)
	assert.True(t, isProjectKey)
	assert.ErrorIs(t, err, ErrTokenInvalid)
	require.NoError(t, DecreaseTokenQuota(token.Id, token.Key, 5))
	settled, err := GetTokenById(token.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 5, settled.UsedQuota)
	assert.Equal(t, common.TokenStatusDisabled, settled.Status)

	projectRows, err := ListDomesticKeys(db, 1, projectID)
	require.NoError(t, err)
	require.Len(t, projectRows, 1)
	assert.Equal(t, managerKey.ID, projectRows[0].ID)
	accountRows, err := ListDomesticAccountKeys(db, 1, accountID)
	require.NoError(t, err)
	assert.Equal(t, projectRows, accountRows)
	usage, err := GetDomesticUsage(db, db, 2, projectID, DomesticUsageQuery{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, usage.Items, 1)
	assert.Equal(t, memberKey.ID, usage.Items[0].KeyID)
	assert.Equal(t, memberKey.Name, usage.Items[0].KeyName)
	assert.EqualValues(t, 9, usage.NetQuota)

	config := operation_setting.GetTokenSetting()
	previous := config.MaxUserTokens
	config.MaxUserTokens = 1
	t.Cleanup(func() { config.MaxUserTokens = previous })
	_, err = IssueDomesticKey(db, 1, projectID, "blocked")
	assert.ErrorIs(t, err, ErrDomesticKeyLimit)
	_, err = DisableDomesticKey(db, 1, projectID, managerKey.ID)
	require.NoError(t, err)
	accountRows, err = ListDomesticAccountKeys(db, 1, accountID)
	require.NoError(t, err)
	require.Len(t, accountRows, 1)
	assert.False(t, accountRows[0].Enabled)
	_, err = DeleteDomesticKey(db, 1, projectID, managerKey.ID)
	require.NoError(t, err)
	_, err = IssueDomesticKey(db, 1, projectID, "replacement")
	require.NoError(t, err)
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
	assert.Equal(t, 1, rows[1].CreatorUserID)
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
