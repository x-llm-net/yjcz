package model

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func domesticWorkspaceFixture(t *testing.T) *gorm.DB {
	t.Helper()
	previous := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() { common.SetMainDatabaseType(previous) })
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "workspace.db")+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&User{}))
	require.NoError(t, MigrateDomesticWorkspace(db))
	require.NoError(t, db.Create(&User{Username: "workspace-one", AffCode: "ws0001", Password: "unused"}).Error)
	require.NoError(t, db.Create(&User{Username: "workspace-two", AffCode: "ws0002", Password: "unused"}).Error)
	return db
}

func TestDomesticWorkspaceConcurrentFirstAccess(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	const clients = 6
	start := make(chan struct{})
	type result struct {
		workspace DomesticWorkspace
		err       error
	}
	results := make(chan result, clients)
	for range clients {
		go func() {
			<-start
			workspace, err := GetDomesticWorkspace(db, 1)
			results <- result{workspace, err}
		}()
	}
	close(start)
	first := <-results
	require.NoError(t, first.err)
	require.Len(t, first.workspace.Projects, 1)
	assert.Equal(t, "owner", first.workspace.Membership.Role)
	assert.Equal(t, first.workspace.Account.ID, first.workspace.Membership.AccountID)
	assert.Equal(t, 1, first.workspace.Membership.UserID)
	assert.True(t, first.workspace.Projects[0].IsDefault)
	for i := 1; i < clients; i++ {
		res := <-results
		require.NoError(t, res.err)
		assert.Equal(t, first.workspace, res.workspace)
	}
	for _, table := range []any{&DomesticAccount{}, &DomesticAccountMember{}, &DomesticProject{}} {
		var count int64
		require.NoError(t, db.Model(table).Count(&count).Error)
		assert.EqualValues(t, 1, count)
	}
}

func TestDomesticWorkspaceProjectsAreScopedToTheirOwner(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	first, err := CreateDomesticProject(db, 1, "  客户应用  ", "  API  ")
	require.NoError(t, err)
	assert.Equal(t, "客户应用", first.Name)
	assert.Equal(t, "API", first.Description)
	_, err = CreateDomesticProject(db, 1, "客户应用", "")
	assert.ErrorIs(t, err, ErrDomesticProjectDuplicate)
	_, err = CreateDomesticProject(db, 1, "默认项目", "")
	assert.ErrorIs(t, err, ErrDomesticProjectDuplicate)
	second, err := CreateDomesticProject(db, 2, "客户应用", "")
	require.NoError(t, err)
	assert.NotEqual(t, first.ID, second.ID)
	assert.NotEqual(t, first.AccountID, second.AccountID)
	for userID, project := range map[int]DomesticProject{1: first, 2: second} {
		workspace, err := GetDomesticWorkspace(db, userID)
		require.NoError(t, err)
		require.Len(t, workspace.Projects, 2)
		assert.True(t, workspace.Projects[0].IsDefault)
		assert.Equal(t, project, workspace.Projects[1])
		assert.Equal(t, workspace.Account.ID, workspace.Projects[0].AccountID)
	}
	_, err = CreateDomesticProject(db, 1, strings.Repeat("中", 65), "")
	assert.ErrorIs(t, err, ErrDomesticProjectName)
	_, err = CreateDomesticProject(db, 1, "合规", strings.Repeat("中", 301))
	assert.ErrorIs(t, err, ErrDomesticProjectDescription)
}

func TestDomesticWorkspaceUnknownIdentityRollsBack(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.Delete(&User{}, 2).Error)
	for _, userID := range []int{0, 2, 999} {
		_, err := GetDomesticWorkspace(db, userID)
		assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	}
	var count int64
	require.NoError(t, db.Model(&DomesticAccount{}).Count(&count).Error)
	assert.Zero(t, count)
}

func TestDomesticProjectMetadataPreservesProjectIdentityAndAccess(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&DomesticProjectGrant{}))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	project, err := CreateDomesticProject(db, 1, "Original", "Retained description")
	require.NoError(t, err)
	_, err = UpdateDomesticProjectMetadata(db, 2, project.ID, "Other owner", nil)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = UpdateDomesticProjectMetadata(db, 1, workspace.Projects[0].ID, "Default rename", nil)
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
	_, err = UpdateDomesticProjectMetadata(db, 1, project.ID, workspace.Projects[0].Name, nil)
	assert.ErrorIs(t, err, ErrDomesticProjectDuplicate)
	_, err = UpdateDomesticProjectMetadata(db, 1, project.ID, strings.Repeat("中", 65), nil)
	assert.ErrorIs(t, err, ErrDomesticProjectName)
	tooLong := strings.Repeat("中", 301)
	_, err = UpdateDomesticProjectMetadata(db, 1, project.ID, "Original", &tooLong)
	assert.ErrorIs(t, err, ErrDomesticProjectDescription)

	renamed, err := UpdateDomesticProjectMetadata(db, 1, project.ID, "  新名称  ", nil)
	require.NoError(t, err)
	assert.Equal(t, DomesticProject{ProjectRole: "owner", ID: project.ID, AccountID: project.AccountID,
		Name: "新名称", Description: project.Description, CreatedAt: project.CreatedAt}, renamed)
	empty := ""
	cleared, err := UpdateDomesticProjectMetadata(db, 1, project.ID, renamed.Name, &empty)
	require.NoError(t, err)
	assert.Empty(t, cleared.Description)
	current, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	require.Len(t, current.Projects, 2)
	assert.Equal(t, cleared, current.Projects[1])
}
