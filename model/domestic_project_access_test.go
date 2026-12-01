package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticAccountAdminManagesEnterpriseProjects(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	accountID := workspace.Account.ID
	require.NoError(t, db.Model(&workspace.Account).Update("kind", "enterprise").Error)
	projectAdmin := User{Username: "project-admin", AffCode: "projad"}
	outsider := User{Username: "outsider", AffCode: "out001"}
	require.NoError(t, db.Create(&projectAdmin).Error)
	require.NoError(t, db.Create(&outsider).Error)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: accountID, UserID: 2, Role: "admin"}).Error)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: accountID, UserID: projectAdmin.Id, Role: "member"}).Error)

	project, err := CreateDomesticScopedProject(db, 2, accountID, " Production ", " API project ")
	require.NoError(t, err)
	assert.Equal(t, accountID, project.AccountID)
	assert.Equal(t, "Production", project.Name)
	assert.Equal(t, "API project", project.Description)
	assert.Equal(t, "admin", project.ProjectRole)
	_, err = CreateDomesticProject(db, 1, "Production", "")
	assert.ErrorIs(t, err, ErrDomesticProjectDuplicate)
	list, err := ListDomesticWorkspaces(db, 2)
	require.NoError(t, err)
	assert.Contains(t, list, DomesticWorkspaceChoice{ID: accountID, Kind: "enterprise", Role: "admin"})
	scope, err := GetDomesticScopedWorkspace(db, 2, accountID)
	require.NoError(t, err)
	require.Len(t, scope.Projects, 2)
	for _, visible := range scope.Projects {
		assert.Equal(t, "admin", visible.ProjectRole)
	}
	access, err := GetDomesticProjectAccess(db, 2, project.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, access.PayerUserID)
	assert.Equal(t, "admin", access.AccountRole)

	require.NoError(t, SetDomesticProjectMemberRole(db, 2, project.ID, projectAdmin.Id, "admin"))
	_, err = CreateDomesticScopedProject(db, projectAdmin.Id, accountID, "outside-role", "")
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	_, err = CreateDomesticScopedProject(db, outsider.Id, accountID, "outsider", "")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = CreateDomesticScopedProject(db, 2, 0, "missing account", "")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	people, err := ListDomesticProjectMembers(db, projectAdmin.Id, project.ID)
	require.NoError(t, err)
	require.Len(t, people, 3)
	assert.Equal(t, "admin", people[1].Role)
	assert.Equal(t, "admin", people[1].AccountRole)
	assert.Equal(t, "admin", people[2].Role)
	assert.Equal(t, "member", people[2].AccountRole)
	for _, target := range []int{1, 2} {
		assert.ErrorIs(t, RemoveDomesticProjectMember(db, projectAdmin.Id, project.ID, target), ErrDomesticProjectPermission)
		assert.ErrorIs(t, SetDomesticProjectMemberRole(db, projectAdmin.Id, project.ID, target, "member"), ErrDomesticProjectPermission)
	}
	require.NoError(t, RemoveDomesticProjectMember(db, 2, project.ID, projectAdmin.Id))
	_, err = GetDomesticProjectAccess(db, projectAdmin.Id, project.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, db.Model(&DomesticAccountMember{}).Where("account_id = ? AND user_id = ?", accountID, 2).Update("role", "member").Error)
	_, err = GetDomesticProjectAccess(db, 2, project.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = GetDomesticProjectAccess(db, 2, workspace.Projects[0].ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
}

func TestDomesticProjectCreationWithMembersIsAtomic(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&DomesticProjectGrant{}))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	accountID := workspace.Account.ID
	_, err = CreateDomesticProject(db, 1, "Personal", "", 2)
	assert.ErrorIs(t, err, ErrDomesticProjectMembers)
	require.NoError(t, db.Model(&workspace.Account).Update("kind", "enterprise").Error)

	admin := User{Username: "team-admin", AffCode: "teamad"}
	unselected := User{Username: "unselected", AffCode: "notsel"}
	disabled := User{Username: "disabled", AffCode: "disabl", Status: common.UserStatusDisabled}
	outsider := User{Username: "outsider", AffCode: "outsel"}
	for _, user := range []*User{&admin, &unselected, &disabled, &outsider} {
		require.NoError(t, db.Create(user).Error)
	}
	require.NoError(t, db.Create(&[]DomesticAccountMember{
		{AccountID: accountID, UserID: 2, Role: "member"},
		{AccountID: accountID, UserID: admin.Id, Role: "admin"},
		{AccountID: accountID, UserID: unselected.Id, Role: "member"},
		{AccountID: accountID, UserID: disabled.Id, Role: "member"},
	}).Error)

	for _, ineligible := range []int{1, admin.Id, disabled.Id, outsider.Id} {
		_, err := CreateDomesticScopedProject(db, admin.Id, accountID, "Production", "", 2, ineligible)
		assert.ErrorIs(t, err, ErrDomesticProjectMembers)
	}
	account, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	require.Equal(t, workspace.Projects, account.Projects)

	project, err := CreateDomesticScopedProject(db, admin.Id, accountID, "Production", "", 2, 2)
	require.NoError(t, err)
	access, err := GetDomesticProjectAccess(db, 2, project.ID)
	require.NoError(t, err)
	assert.Equal(t, "member", access.Role)
	_, err = GetDomesticProjectAccess(db, unselected.Id, project.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
}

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
	noAccess, err := GetDomesticScopedWorkspace(db, 3, workspace.Account.ID)
	require.NoError(t, err)
	assert.Empty(t, noAccess.Projects)
	require.NoError(t, SetDomesticProjectMemberRole(db, 1, def, 3, "member"))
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
	app, err := IssueDomesticKey(db, 1, p.ID, "production")
	require.NoError(t, err)
	assert.Equal(t, "project", app.Kind)
	legacyApp := domesticLegacyKey(t, db, 2, 1, p.ID, "old app", "project")
	personal := domesticLegacyKey(t, db, 3, 1, p.ID, "dev", "personal")
	defaultKey := domesticLegacyKey(t, db, 3, 1, def, "default", "personal")
	_, err = IssueDomesticKey(db, 2, p.ID, "admin")
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	_, err = IssueDomesticKey(db, 1, p.ID, "personal", DomesticKeyOptions{Kind: "personal"})
	assert.ErrorIs(t, err, ErrDomesticKeyKind)
	_, err = IssueDomesticKey(db, 3, p.ID, "app", DomesticKeyOptions{Kind: "project"})
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	list, err := ListDomesticKeys(db, 3, p.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, personal.ID, list[0].ID)
	assert.Equal(t, "coworker", list[0].CreatorUsername)
	managerKeys, err := ListDomesticKeys(db, 2, p.ID)
	require.NoError(t, err)
	require.Len(t, managerKeys, 3)
	assert.Equal(t, personal.ID, managerKeys[0].ID)
	assert.Equal(t, "coworker", managerKeys[0].CreatorUsername)
	assert.Equal(t, legacyApp.ID, managerKeys[1].ID)
	assert.Empty(t, managerKeys[1].CreatorUsername)
	_, err = DisableDomesticKey(db, 3, p.ID, app.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = DisableDomesticKey(db, 2, p.ID, app.ID)
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	_, err = DeleteDomesticKey(db, 2, p.ID, app.ID)
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	check := func(key DomesticKeyIssued, expected error) {
		t.Helper()
		token := Token{Id: key.ID, UserId: 1, Status: common.TokenStatusEnabled}
		domestic, err := ValidateDomesticKeyAccess(db, &token)
		assert.True(t, domestic)
		assert.ErrorIs(t, err, expected)
	}
	check(app, nil)
	check(legacyApp, nil)
	check(personal, nil)
	check(defaultKey, nil)
	var token Token
	require.NoError(t, db.Take(&token, personal.ID).Error)
	assert.Equal(t, 1, token.UserId)
	assert.False(t, token.AllowUserQuotaQuery)
	require.NoError(t, RemoveDomesticProjectMember(db, 2, p.ID, 3))
	check(personal, ErrTokenInvalid)
	check(defaultKey, nil)
	require.NoError(t, RemoveDomesticProjectMember(db, 1, def, 3))
	check(defaultKey, ErrTokenInvalid)
	require.NoError(t, SetDomesticProjectMemberRole(db, 1, def, 3, "member"))
	check(defaultKey, ErrTokenInvalid)
	require.NoError(t, SetDomesticProjectMemberRole(db, 2, p.ID, 3, "member"))
	require.NoError(t, db.Model(&Token{}).Where("id = ?", personal.ID).Update("status", common.TokenStatusEnabled).Error)
	check(personal, ErrTokenInvalid)
	require.NoError(t, RemoveDomesticMember(db, 1, 2))
	_, err = GetDomesticProjectAccess(db, 2, p.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	check(app, nil)
	check(legacyApp, nil)
	require.NoError(t, RemoveDomesticMember(db, 1, 3))
	ownerKeys, err := ListDomesticKeys(db, 1, p.ID)
	require.NoError(t, err)
	require.Len(t, ownerKeys, 3)
	assert.Equal(t, personal.ID, ownerKeys[0].ID)
	assert.Empty(t, ownerKeys[0].CreatorUsername)
	check(defaultKey, ErrTokenInvalid)
	check(app, nil)
	// An absent creator must not affect a project-owned key, while a removed
	// or disabled payer must fail closed even if a cached token is enabled.
	require.NoError(t, db.Delete(&User{}, 2).Error)
	check(app, nil)
	check(legacyApp, nil)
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
	require.ErrorIs(t, err, ErrTokenInvalid)
	assert.False(t, ok)
}

func TestUnmappedKeyRequiresCurrentOperatorRole(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	token := Token{UserId: 2, Key: "unmapped-operator-key", Status: common.TokenStatusEnabled}
	require.NoError(t, db.Create(&token).Error)
	for _, test := range []struct {
		role, status int
		allowed      bool
	}{
		{common.RoleRootUser, common.UserStatusEnabled, true},
		{common.RoleAdminUser, common.UserStatusEnabled, true},
		{common.RoleCommonUser, common.UserStatusEnabled, false},
		{common.RoleAdminUser, common.UserStatusDisabled, false},
	} {
		require.NoError(t, db.Model(&User{}).Where("id = ?", token.UserId).
			Updates(map[string]any{"role": test.role, "status": test.status}).Error)
		isProject, err := ValidateDomesticKeyAccess(db, &token)
		assert.False(t, isProject)
		if test.allowed {
			require.NoError(t, err)
		} else {
			require.ErrorIs(t, err, ErrTokenInvalid)
		}
	}
}
