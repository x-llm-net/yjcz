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
	reviewer := User{Username: "enterprise-root", AffCode: "entroot", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&reviewer).Error)
	ws, err := GetDomesticWorkspace(db, 1)
	require.NoError(t, err)
	proj, err := CreateDomesticProject(db, 1, "客户应用", "")
	require.NoError(t, err)
	key, err := IssueDomesticKey(db, 1, proj.ID, "已上线服务")
	require.NoError(t, err)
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
	assert.Equal(t, ws.Projects[0].ID, upgraded.Projects[0].ID)
	assert.Equal(t, proj.ID, upgraded.Projects[1].ID)
	keys, err := ListDomesticKeys(db, 1, proj.ID)
	require.NoError(t, err)
	require.Len(t, keys, 1)
	assert.Equal(t, key.ID, keys[0].ID)
	assert.True(t, keys[0].Enabled)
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
	_, err = ReviewDomesticEnterprise(db, reviewer.Id, selfApp.ID, "approve", "")
	assert.ErrorIs(t, err, ErrEnterprisePermission)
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
