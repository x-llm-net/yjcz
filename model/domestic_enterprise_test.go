package model

import (
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticEnterpriseReviewPreservesAccountAndSettledResources(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, db.AutoMigrate(&Token{}, &Log{}))
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, MigrateDomesticDiscounts(db))
	reviewer := User{Username: "enterprise-root", AffCode: "entroot", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	ws, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	account, err := UpdateDomesticAccountProfile(db, 1, ws.Account.ID, new("  结算账户  "), nil)
	require.NoError(t, err)
	assert.Equal(t, "结算账户", account.Name)
	proj, err := CreateDomesticProject(db, 1, "客户应用", "")
	require.NoError(t, err)
	key, err := IssueDomesticKey(db, 1, proj.ID, "已上线服务")
	require.NoError(t, err)
	require.NoError(t, SetDomesticModelDiscount(db, ws.Account.ID, "deepseek-chat", 8000))
	require.NoError(t, db.Model(&User{}).Where("id = ?", 1).Updates(map[string]any{"quota": 321, "used_quota": 25}).Error)
	record := Log{UserId: 1, TokenId: key.ID, RequestId: "ent-request", Type: LogTypeConsume, Quota: 25}
	require.NoError(t, db.Omit("channel_name").Create(&record).Error)
	_, err = ApplyDomesticEnterprise(db, 1, "示例企业", "bad")
	assert.ErrorIs(t, err, ErrEnterpriseInput)
	app, err := ApplyDomesticEnterprise(db, 1, "示例企业", "91310000MA1G12345X")
	require.NoError(t, err)
	same, err := ApplyDomesticEnterprise(db, 1, "示例企业", "91310000ma1g12345x")
	require.NoError(t, err)
	assert.Equal(t, app.ID, same.ID)
	unreviewed, err := GetDomesticEnterprise(db, 1)
	require.NoError(t, err)
	assert.Equal(t, "personal", unreviewed.Kind)
	_, err = InviteDomesticMember(db, 1, "workspace-two")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	_, err = ReviewDomesticEnterprise(db, 2, app.ID, "approve", "")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "reject", "")
	assert.ErrorIs(t, err, ErrEnterpriseInput)
	rejected, err := ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "reject", "需补充核验")
	require.NoError(t, err)
	assert.Equal(t, "需补充核验", rejected.RejectReason)
	assert.Equal(t, reviewer.Id, rejected.ReviewedBy)
	assert.Positive(t, rejected.ReviewedAt)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "approve", "")
	assert.ErrorIs(t, err, ErrEnterpriseConflict)
	resubmitted, err := ApplyDomesticEnterprise(db, 1, "示例企业", "91310000MA1G12345X")
	require.NoError(t, err)
	assert.NotEqual(t, rejected.ID, resubmitted.ID)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, resubmitted.ID, "approve", "")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, resubmitted.ID, "approve", "")
	require.NoError(t, err)
	upgraded, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	assert.Equal(t, "enterprise", upgraded.Account.Kind)
	assert.Equal(t, ws.Account.ID, upgraded.Account.ID)
	assert.Equal(t, account.Name, upgraded.Account.Name)
	assert.Equal(t, ws.Projects[0].ID, upgraded.Projects[0].ID)
	assert.Equal(t, proj.ID, upgraded.Projects[1].ID)
	keys, err := ListDomesticKeys(db, 1, proj.ID)
	require.NoError(t, err)
	require.Len(t, keys, 1)
	assert.Equal(t, key.ID, keys[0].ID)
	assert.True(t, keys[0].Enabled)
	managed, err := ValidateDomesticKeyAccess(db, &Token{Id: key.ID, UserId: 1})
	require.NoError(t, err)
	assert.True(t, managed)
	discount, err := LookupDomesticModelDiscount(db, 1, "deepseek-chat")
	require.NoError(t, err)
	assert.Equal(t, 8000, discount)
	var owner User
	require.NoError(t, db.First(&owner, 1).Error)
	assert.Equal(t, 321, owner.Quota)
	assert.Equal(t, 25, owner.UsedQuota)
	var historic Log
	require.NoError(t, db.First(&historic, record.Id).Error)
	assert.Equal(t, 25, historic.Quota)
	assert.Equal(t, "ent-request", historic.RequestId)
	selfApp, err := ApplyDomesticEnterprise(db, reviewer.Id, "审核员企业", "91310000MA1G12345X")
	require.NoError(t, err)
	selfApproved, err := ReviewDomesticEnterprise(db, reviewer.Id, selfApp.ID, "approve", "")
	require.NoError(t, err)
	assert.Equal(t, "approved", selfApproved.Status)
	assert.Equal(t, reviewer.Id, selfApproved.ReviewedBy)
	assert.Positive(t, selfApproved.ReviewedAt)
	selfAccount, err := GetDomesticEnterprise(db, reviewer.Id)
	require.NoError(t, err)
	assert.Equal(t, "enterprise", selfAccount.Kind)
	assert.Equal(t, selfApp.AccountID, selfAccount.AccountID)
}

func TestDomesticEnterpriseInvitationIsBoundToTargetAndCannotResurrectRemoval(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	require.NoError(t, MigrateDomesticEnterprise(db))
	reviewer := User{Username: "enterprise-root", AffCode: "entroot", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	app, err := ApplyDomesticEnterprise(db, 1, "示例企业", "91310000MA1G12345X")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "approve", "")
	require.NoError(t, err)
	_, err = InviteDomesticMember(db, 1, "workspace-tw")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = InviteDomesticMember(db, 1, "workspace-one")
	assert.ErrorIs(t, err, ErrEnterpriseConflict)
	type inviteResult struct {
		item DomesticEnterpriseInvitation
		err  error
	}
	var wg sync.WaitGroup
	ready := make(chan struct{})
	results := make(chan inviteResult, 3)
	for range 3 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-ready
			v, e := InviteDomesticMember(db, 1, "workspace-two")
			results <- inviteResult{v, e}
		}()
	}
	close(ready)
	wg.Wait()
	close(results)
	var pending DomesticEnterpriseInvitation
	for res := range results {
		require.NoError(t, res.err)
		if pending.ID != 0 {
			assert.Equal(t, pending.ID, res.item.ID)
		}
		pending = res.item
	}
	items, err := ListMyDomesticInvitations(db, 2)
	require.NoError(t, err)
	require.Len(t, items, 1)
	payload, err := common.Marshal(items)
	require.NoError(t, err)
	assert.NotContains(t, string(payload), app.CreditCode)
	assert.NotContains(t, string(payload), "credit_code")
	_, err = RespondDomesticInvitation(db, reviewer.Id, pending.ID, "accept")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	require.NoError(t, RevokeDomesticInvitation(db, 1, pending.ID))
	_, err = RespondDomesticInvitation(db, 2, pending.ID, "accept")
	assert.ErrorIs(t, err, ErrEnterpriseConflict)
	declined, err := InviteDomesticMember(db, 1, "workspace-two")
	require.NoError(t, err)
	reply, err := RespondDomesticInvitation(db, 2, declined.ID, "decline")
	require.NoError(t, err)
	assert.Equal(t, "declined", reply.Status)
	assert.Equal(t, 2, reply.RespondedBy)
	current, err := InviteDomesticMember(db, 1, "workspace-two")
	require.NoError(t, err)
	assert.NotEqual(t, declined.ID, current.ID)
	reply, err = RespondDomesticInvitation(db, 2, current.ID, "accept")
	require.NoError(t, err)
	assert.Equal(t, 2, reply.RespondedBy)
	assert.Positive(t, reply.RespondedAt)
	list, err := ListDomesticMembers(db, 1)
	require.NoError(t, err)
	require.Len(t, list.Members, 2)
	assert.Empty(t, list.Invitations)
	state, err := GetDomesticEnterprise(db, 2)
	require.NoError(t, err)
	assert.Equal(t, "personal", state.Kind)
	assert.Nil(t, state.Application)
	require.ErrorIs(t, RemoveDomesticMember(db, 1, 1), ErrEnterprisePermission)
	require.NoError(t, RemoveDomesticMember(db, 1, 2))
	_, err = RespondDomesticInvitation(db, 2, current.ID, "accept")
	require.NoError(t, err)
	list, err = ListDomesticMembers(db, 1)
	require.NoError(t, err)
	require.Len(t, list.Members, 1)
	assert.Equal(t, 1, list.Members[0].UserID)
}

func TestDomesticEnterpriseAccountMemberRoles(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	reviewer := User{Username: "reviewer", AffCode: "reviewer", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	peer := User{Username: "account-peer", AffCode: "peer", Status: common.UserStatusEnabled}
	target := User{Username: "invite-target", AffCode: "invitee", Status: common.UserStatusEnabled}
	for _, user := range []*User{&reviewer, &peer, &target} {
		require.NoError(t, db.Create(user).Error)
	}
	app, err := ApplyDomesticEnterprise(db, 1, "Team", "91310000MA1G12345X")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "approve", "")
	require.NoError(t, err)
	account := app.AccountID
	for _, user := range []int{2, peer.Id} {
		require.NoError(t, db.Create(&DomesticAccountMember{AccountID: account, UserID: user, Role: "member"}).Error)
	}
	_, err = ListDomesticAccountMembers(db, 2, account)
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, 2, "admin"))
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, peer.Id, "admin"))
	rows, err := ListDomesticAccountMembers(db, 2, account)
	require.NoError(t, err)
	assert.Len(t, rows.Members, 3)
	personal, err := GetDomesticWorkspace(db, 2)
	require.NoError(t, err)
	assert.NotEqual(t, account, personal.Account.ID)
	own, err := ListDomesticMembers(db, 2)
	require.NoError(t, err)
	require.Len(t, own.Members, 1)
	assert.Equal(t, 2, own.Members[0].UserID)
	assert.ErrorIs(t, SetDomesticAccountMemberRole(db, 2, account, peer.Id, "member"), ErrEnterprisePermission)
	assert.ErrorIs(t, SetDomesticAccountMemberRole(db, 1, account, 1, "member"), ErrEnterprisePermission)
	assert.ErrorIs(t, SetDomesticAccountMemberRole(db, 1, account, peer.Id, "owner"), ErrEnterpriseInput)
	assert.ErrorIs(t, RemoveDomesticAccountMember(db, 2, account, 1), ErrEnterprisePermission)
	assert.ErrorIs(t, RemoveDomesticAccountMember(db, 2, account, peer.Id), ErrEnterprisePermission)
	assert.ErrorIs(t, RemoveDomesticAccountMember(db, 2, account, 2), ErrEnterprisePermission)
	_, err = ListDomesticAccountMembers(db, target.Id, account)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = InviteDomesticAccountMember(db, 2, account, target.Username, "admin")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	_, err = InviteDomesticMember(db, 1, target.Username, "owner")
	assert.ErrorIs(t, err, ErrEnterpriseInput)
	inv, err := InviteDomesticAccountMember(db, 2, account, target.Username)
	require.NoError(t, err)
	assert.Equal(t, 2, inv.CreatedBy)
	assert.Equal(t, "member", inv.Role)
	_, err = InviteDomesticMember(db, 1, target.Username, "admin")
	assert.ErrorIs(t, err, ErrEnterpriseConflict)
	assert.ErrorIs(t, RevokeDomesticAccountInvitation(db, 2, personal.Account.ID, inv.ID), ErrEnterprisePermission)
	require.NoError(t, RevokeDomesticAccountInvitation(db, peer.Id, account, inv.ID))
	inv, err = InviteDomesticAccountMember(db, 2, account, target.Username)
	require.NoError(t, err)
	_, err = RespondDomesticInvitation(db, target.Id, inv.ID, "accept")
	require.NoError(t, err)
	var invited DomesticAccountMember
	require.NoError(t, db.Where("account_id = ? AND user_id = ?", account, target.Id).Take(&invited).Error)
	assert.Equal(t, "member", invited.Role)
	require.NoError(t, RemoveDomesticAccountMember(db, 2, account, target.Id))
	adminInvite, err := InviteDomesticMember(db, 1, target.Username, "admin")
	require.NoError(t, err)
	assert.Equal(t, "admin", adminInvite.Role)
	repeated, err := InviteDomesticAccountMember(db, 1, account, target.Username, "admin")
	require.NoError(t, err)
	assert.Equal(t, adminInvite.ID, repeated.ID)
	assert.ErrorIs(t, RevokeDomesticAccountInvitation(db, peer.Id, account, adminInvite.ID), ErrEnterprisePermission)
	_, err = RespondDomesticInvitation(db, target.Id, adminInvite.ID, "accept")
	require.NoError(t, err)
	require.NoError(t, db.Where("account_id = ? AND user_id = ?", account, target.Id).Take(&invited).Error)
	assert.Equal(t, "admin", invited.Role)
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, target.Id, "member"))
	_, err = RespondDomesticInvitation(db, target.Id, adminInvite.ID, "accept")
	require.NoError(t, err)
	require.NoError(t, db.Where("account_id = ? AND user_id = ?", account, target.Id).Take(&invited).Error)
	assert.Equal(t, "member", invited.Role)
	require.NoError(t, RemoveDomesticAccountMember(db, 2, account, target.Id))
	pending, err := InviteDomesticAccountMember(db, peer.Id, account, target.Username)
	require.NoError(t, err)
	require.NoError(t, RemoveDomesticAccountMember(db, 1, account, peer.Id))
	_, err = RespondDomesticInvitation(db, target.Id, pending.ID, "accept")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	rows, err = ListDomesticAccountMembers(db, 1, account)
	require.NoError(t, err)
	assert.Len(t, rows.Members, 2)
}

func TestDomesticInvitationRoleMigrationAndOwnerChange(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	reviewer := User{Username: "reviewer", AffCode: "reviewer", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	app, err := ApplyDomesticEnterprise(db, 1, "示例企业", "91310000MA1G12345X")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "approve", "")
	require.NoError(t, err)
	old, err := InviteDomesticMember(db, 1, "workspace-two")
	require.NoError(t, err)
	require.NoError(t, db.Migrator().DropColumn(&DomesticEnterpriseInvitation{}, "Role"))
	require.NoError(t, MigrateDomesticEnterprise(db))
	require.NoError(t, MigrateDomesticEnterprise(db))
	inbox, err := ListMyDomesticInvitations(db, 2)
	require.NoError(t, err)
	require.Len(t, inbox, 1)
	assert.Equal(t, "member", inbox[0].Role)
	assert.Equal(t, old.ID, inbox[0].ID)
	_, err = RespondDomesticInvitation(db, 2, old.ID, "accept")
	require.NoError(t, err)
	var member DomesticAccountMember
	require.NoError(t, db.Where("account_id = ? AND user_id = ?", app.AccountID, 2).Take(&member).Error)
	assert.Equal(t, "member", member.Role)

	pending, err := InviteDomesticMember(db, 1, reviewer.Username, "admin")
	require.NoError(t, err)
	require.NoError(t, db.Model(&DomesticAccount{}).Where("id = ?", app.AccountID).Update("owner_user_id", 2).Error)
	_, err = RespondDomesticInvitation(db, reviewer.Id, pending.ID, "accept")
	require.ErrorIs(t, err, ErrEnterprisePermission)
	var count int64
	require.NoError(t, db.Model(&DomesticAccountMember{}).Where("account_id = ? AND user_id = ?", app.AccountID, reviewer.Id).Count(&count).Error)
	assert.Zero(t, count)
}

func TestDomesticAccountAdminDowngradeRevokesOnlyLostPersonalKeys(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, db.AutoMigrate(&Token{}))
	require.NoError(t, MigrateDomesticKeys(db))
	workspace, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	account := workspace.Account.ID
	require.NoError(t, db.Model(&DomesticAccount{}).Where("id = ?", account).Update("kind", "enterprise").Error)
	require.NoError(t, db.Create(&DomesticAccountMember{AccountID: account, UserID: 2, Role: "member"}).Error)
	lost, err := CreateDomesticProject(db, 1, "admin-only private", "")
	require.NoError(t, err)
	granted, err := CreateDomesticProject(db, 1, "explicit member", "")
	require.NoError(t, err)
	require.NoError(t, SetDomesticProjectMemberRole(db, 1, granted.ID, 2, "member"))
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, 2, "admin"))
	app := domesticLegacyKey(t, db, 2, 1, lost.ID, "project-service", "project")
	var keys []DomesticKeyIssued
	for _, project := range []int{lost.ID, granted.ID, workspace.Projects[0].ID} {
		keys = append(keys, domesticLegacyKey(t, db, 2, 1, project, "operator", "personal"))
	}
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, 2, "member"))
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, 2, "member"))
	assert.ErrorIs(t, RemoveDomesticAccountMember(db, 2, account, 1), ErrEnterprisePermission)
	for _, key := range []DomesticKeyIssued{keys[0], keys[1], keys[2], app} {
		cached := Token{Id: key.ID, UserId: 1, Status: common.TokenStatusEnabled}
		managed, err := ValidateDomesticKeyAccess(db, &cached)
		require.True(t, managed)
		if key.ID == keys[0].ID || key.ID == keys[2].ID {
			assert.ErrorIs(t, err, ErrTokenInvalid)
		} else {
			assert.NoError(t, err)
		}
	}
	require.NoError(t, SetDomesticAccountMemberRole(db, 1, account, 2, "admin"))
	require.NoError(t, db.Model(&Token{}).Where("id = ?", keys[0].ID).Update("status", common.TokenStatusEnabled).Error)
	_, err = ValidateDomesticKeyAccess(db, &Token{Id: keys[0].ID, UserId: 1, Status: common.TokenStatusEnabled})
	assert.ErrorIs(t, err, ErrTokenInvalid)
	_, err = IssueDomesticKey(db, 2, lost.ID, "replacement")
	assert.ErrorIs(t, err, ErrDomesticProjectPermission)
}

func TestDomesticInviteUsernameSearchRespectsTeamAndEligibility(t *testing.T) {
	db := domesticWorkspaceFixture(t)
	require.NoError(t, MigrateDomesticEnterprise(db))
	reviewer := User{Username: "search-root", AffCode: "search-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	app, err := ApplyDomesticEnterprise(db, 1, "Search test company", "91310000MA1G12345X")
	require.NoError(t, err)
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, app.ID, "approve", "")
	require.NoError(t, err)
	accountID := app.AccountID

	targets := []User{
		{Username: "search%match", AffCode: "search-a", Status: common.UserStatusEnabled},
		{Username: "search-other", AffCode: "search-b", Status: common.UserStatusEnabled},
		{Username: "search-disabled", AffCode: "search-c", Status: common.UserStatusDisabled},
		{Username: "search-deleted", AffCode: "search-d", Status: common.UserStatusEnabled},
		{Username: "s", AffCode: "search-e", Status: common.UserStatusEnabled},
	}
	require.NoError(t, db.Create(&targets).Error)
	require.NoError(t, db.Delete(&targets[3]).Error)
	invite, err := InviteDomesticAccountMember(db, 1, accountID, "workspace-two")
	require.NoError(t, err)
	_, err = RespondDomesticInvitation(db, 2, invite.ID, "accept")
	require.NoError(t, err)
	_, err = InviteDomesticAccountMember(db, 1, accountID, targets[1].Username)
	require.NoError(t, err)

	results, err := SearchDomesticInviteUsernames(db, 1, accountID, "  SEARCH% ")
	require.NoError(t, err)
	assert.Equal(t, []string{"search%match"}, results)
	results, err = SearchDomesticInviteUsernames(db, 1, accountID, "search")
	require.NoError(t, err)
	assert.Equal(t, []string{"search%match", "search-root"}, results)
	results, err = SearchDomesticInviteUsernames(db, 1, accountID, "workspace")
	require.NoError(t, err)
	assert.Empty(t, results)
	results, err = SearchDomesticInviteUsernames(db, 1, accountID, "s")
	require.NoError(t, err)
	assert.Equal(t, []string{"s"}, results)
	_, err = SearchDomesticInviteUsernames(db, 2, accountID, "search")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
	_, err = SearchDomesticInviteUsernames(db, reviewer.Id, accountID, "search")
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = SearchDomesticInviteUsernames(db, 1, accountID, " ")
	assert.ErrorIs(t, err, ErrEnterpriseInput)
	require.NoError(t, db.Model(&DomesticAccountMember{}).
		Where("account_id = ? AND user_id = ?", accountID, 2).Update("role", "admin").Error)
	results, err = SearchDomesticInviteUsernames(db, 2, accountID, "search%")
	require.NoError(t, err)
	assert.Equal(t, []string{"search%match"}, results)
}
