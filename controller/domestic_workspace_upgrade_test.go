package controller

import (
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticWorkspaceUpgradeDatabaseMatrix(t *testing.T) {
	for _, database := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(database.kind, func(t *testing.T) {
			dsn := os.Getenv(database.env)
			if database.env != "" && dsn == "" {
				t.Skip(database.env + " is not configured")
			}
			db := modelManagementDB(t, database.kind, dsn)
			require.NoError(t, db.AutoMigrate(&model.Token{}))
			require.NoError(t, model.MigrateDomesticWorkspace(db))
			require.NoError(t, model.MigrateDomesticEnterprise(db))
			require.NoError(t, model.MigrateDomesticKeys(db))

			owner := model.User{Username: "upgrade-owner", AffCode: "upownr", Status: common.UserStatusEnabled}
			member := model.User{Username: "upgrade-member", AffCode: "upmem1", Status: common.UserStatusEnabled}
			granted := model.User{Username: "upgrade-granted", AffCode: "upmem2", Status: common.UserStatusEnabled}
			disabled := model.User{Username: "upgrade-disabled", AffCode: "upmem3", Status: common.UserStatusDisabled}
			for _, user := range []*model.User{&owner, &member, &granted, &disabled} {
				require.NoError(t, db.Create(user).Error)
			}
			workspace, err := model.GetDomesticWorkspace(db, owner.Id)
			require.NoError(t, err)
			require.NoError(t, db.Model(&workspace.Account).Update("kind", "enterprise").Error)
			accountID, projectID := workspace.Account.ID, workspace.Projects[0].ID
			for _, userID := range []int{member.Id, granted.Id, disabled.Id} {
				require.NoError(t, db.Create(&model.DomesticAccountMember{AccountID: accountID, UserID: userID, Role: "member"}).Error)
			}
			members, err := model.ListDomesticAccountMembers(db, owner.Id, accountID)
			require.NoError(t, err)
			statuses := make(map[int]int)
			for _, entry := range members.Members {
				statuses[entry.UserID] = entry.Status
			}
			assert.Equal(t, common.UserStatusEnabled, statuses[member.Id])
			assert.Equal(t, common.UserStatusDisabled, statuses[disabled.Id])
			require.NoError(t, model.SetDomesticProjectMemberRole(db, owner.Id, projectID, granted.Id, "member"))

			makeKey := func(name string, creator int, kind string) model.Token {
				secret, err := common.GenerateKey()
				require.NoError(t, err)
				token := model.Token{UserId: owner.Id, Key: secret, Name: name, Status: common.TokenStatusEnabled, ExpiredTime: -1}
				require.NoError(t, db.Create(&token).Error)
				require.NoError(t, db.Create(&model.DomesticProjectKey{TokenID: token.Id, ProjectID: projectID, CreatorUserID: creator, Kind: kind}).Error)
				return token
			}
			legacy := makeKey("Implicit default access", member.Id, "personal")
			retained := makeKey("Explicit default access", granted.Id, "personal")
			project := makeKey("Project integration", member.Id, "project")
			require.NoError(t, model.MigrateDomesticKeys(db))
			var revoked model.DomesticProjectKey
			require.NoError(t, db.First(&revoked, "token_id = ?", legacy.Id).Error)
			require.Positive(t, revoked.RevokedAt)

			require.NoError(t, model.SetDomesticProjectMemberRole(db, owner.Id, projectID, member.Id, "member"))
			require.NoError(t, model.MigrateDomesticKeys(db))
			var after model.DomesticProjectKey
			require.NoError(t, db.First(&after, "token_id = ?", legacy.Id).Error)
			assert.Equal(t, revoked, after)
			_, err = model.ValidateDomesticKeyAccess(db, &legacy)
			assert.ErrorIs(t, err, model.ErrTokenInvalid)
			for _, token := range []*model.Token{&retained, &project} {
				_, err := model.ValidateDomesticKeyAccess(db, token)
				assert.NoError(t, err)
			}
		})
	}
}
