package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticProjectAccessAndKeyLifecycle(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	require.NoError(t, db.Model(&DomesticAccount{}).Where("id = ?", workspace.Account.ID).Update("kind", "enterprise").Error)
	for _, user := range []User{{Username: "coworker", AffCode: "cowork"}, {Username: "outsider", AffCode: "outsi"}} {
		require.NoError(t, db.Create(&user).Error)
	}
	for _, id := range []int{2, 3} {
		require.NoError(t, db.Create(&DomesticAccountMember{AccountID: workspace.Account.ID, UserID: id, Role: "member"}).Error)
	}
	p, err := CreateDomesticProject(db, 1, "prod", "")
	require.NoError(t, err)
	def := workspace.Projects[0].ID
	assert.Equal(t, "owner", p.ProjectRole)
	_, err = GetDomesticProjectAccess(db, 2, p.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, SetDomesticProjectMemberRole(db, 1, p.ID, 2, "admin"))
	access, err := GetDomesticProjectAccess(db, 2, p.ID)
	require.NoError(t, err)
	assert.Equal(t, "admin", access.Role)
	assert.Equal(t, 1, access.PayerUserID)
	assert.ErrorIs(t, SetDomesticProjectMemberRole(db, 2, p.ID, 2, "member"), ErrDomesticProjectPermission)
	assert.ErrorIs(t, SetDomesticProjectMemberRole(db, 2, p.ID, 3, "admin"), ErrDomesticProjectPermission)
	assert.ErrorIs(t, SetDomesticProjectMemberRole(db, 2, p.ID, 4, "member"), gorm.ErrRecordNotFound)
	require.NoError(t, SetDomesticProjectMemberRole(db, 2, p.ID, 3, "member"))
	require.NoError(t, SetDomesticProjectMemberRole(db, 2, p.ID, 3, "member"))
	scope, err := GetDomesticScopedWorkspace(db, 3, workspace.Account.ID)
	require.NoError(t, err)
	require.Len(t, scope.Projects, 2)
	assert.Equal(t, "member", scope.Projects[1].ProjectRole)
	_, err = ListDomesticProjectMembers(db, 3, p.ID)
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	people, err := ListDomesticProjectMembers(db, 2, p.ID)
	require.NoError(t, err)
	require.Len(t, people, 3)
	assert.Equal(t, "owner", people[0].Role)
	assert.Equal(t, "admin", people[1].Role)
	assert.Equal(t, "member", people[2].Role)
	app, err := IssueDomesticKey(db, 2, p.ID, "production", "project")
	require.NoError(t, err)
	personal, err := IssueDomesticKey(db, 3, p.ID, "dev")
	require.NoError(t, err)
	defaultKey, err := IssueDomesticKey(db, 3, def, "default")
	require.NoError(t, err)
	_, err = IssueDomesticKey(db, 3, p.ID, "app", "project")
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	list, err := ListDomesticKeys(db, 3, p.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, personal.ID, list[0].ID)
	_, err = DisableDomesticKey(db, 3, p.ID, app.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	check := func(key DomesticKeyIssued, expected error) {
		t.Helper()
		token := Token{Id: key.ID, UserId: 1, Status: common.TokenStatusEnabled}
		domestic, err := ValidateDomesticKeyAccess(db, &token)
		assert.True(t, domestic)
		assert.ErrorIs(t, err, expected)
	}
	check(app, nil)
	check(personal, nil)
	check(defaultKey, nil)
	var token Token
	require.NoError(t, db.Take(&token, personal.ID).Error)
	assert.Equal(t, 1, token.UserId)
	assert.False(t, token.AllowUserQuotaQuery)
	require.NoError(t, RemoveDomesticProjectMember(db, 2, p.ID, 3))
	check(personal, ErrTokenInvalid)
	check(defaultKey, nil)
	require.NoError(t, SetDomesticProjectMemberRole(db, 2, p.ID, 3, "member"))
	require.NoError(t, db.Model(&Token{}).Where("id = ?", personal.ID).Update("status", common.TokenStatusEnabled).Error)
	check(personal, ErrTokenInvalid)
	require.NoError(t, RemoveDomesticMember(db, 1, 2))
	_, err = GetDomesticProjectAccess(db, 2, p.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	check(app, nil)
	require.NoError(t, RemoveDomesticMember(db, 1, 3))
	check(defaultKey, ErrTokenInvalid)
	check(app, nil)
	// An absent creator must not affect a project-owned key, while a removed
	// or disabled payer must fail closed even if a cached token is enabled.
	require.NoError(t, db.Delete(&User{}, 2).Error)
	check(app, nil)
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Update("status", common.UserStatusDisabled).Error)
	check(app, ErrTokenInvalid)
}

func TestDomesticProjectLegacyKeyMigration(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	type oldMapping struct {
		TokenID   int `gorm:"primaryKey;autoIncrement:false"`
		ProjectID int `gorm:"not null;index"`
	}
	require.NoError(t, db.Table("domestic_project_keys").AutoMigrate(&oldMapping{}))
	require.NoError(t, db.AutoMigrate(&Token{}))
	token := Token{UserId: 1, Name: "old", Key: "legacy-secret"}
	require.NoError(t, db.Create(&token).Error)
	require.NoError(t, db.Table("domestic_project_keys").Create(&oldMapping{token.Id, workspace.Projects[0].ID}).Error)
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, MigrateDomesticKeys(db))
	keys, err := ListDomesticKeys(db, 1, workspace.Projects[0].ID)
	require.NoError(t, err)
	require.Len(t, keys, 1)
	assert.Equal(t, "personal", keys[0].Kind)
	assert.Equal(t, 1, keys[0].CreatorUserID)
	ok, err := ValidateDomesticKeyAccess(db, &token)
	require.NoError(t, err)
	assert.True(t, ok)
	other := Token{UserId: 2, Name: "old official key", Key: "official-secret"}
	require.NoError(t, db.Create(&other).Error)
	ok, err = ValidateDomesticKeyAccess(db, &other)
	require.NoError(t, err)
	assert.False(t, ok)
}
