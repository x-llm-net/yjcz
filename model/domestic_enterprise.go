package model

import (
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DomesticEnterpriseApplication struct {
	ID              int    `json:"id" gorm:"primaryKey"`
	AccountID       int    `json:"account_id" gorm:"index;not null"`
	ApplicantUserID int    `json:"applicant_user_id" gorm:"not null"`
	CompanyName     string `json:"company_name" gorm:"size:128;not null"`
	CreditCode      string `json:"credit_code" gorm:"size:18;not null"`
	Status          string `json:"status" gorm:"size:12;not null;index"`
	PublishedAt     int64  `json:"published_at" gorm:"autoCreateTime"`
	ReviewedAt      int64  `json:"reviewed_at"`
	ReviewedBy      int    `json:"reviewed_by"`
	RejectReason    string `json:"reject_reason" gorm:"size:300"`
}

type DomesticEnterpriseState struct {
	AccountID   int                            `json:"account_id"`
	Kind        string                         `json:"kind"`
	Application *DomesticEnterpriseApplication `json:"application"`
}

type DomesticEnterpriseInvitation struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	AccountID   int    `json:"account_id" gorm:"index;not null"`
	UserID      int    `json:"user_id" gorm:"index;not null"`
	Username    string `json:"username" gorm:"size:64;not null"`
	CompanyName string `json:"company_name" gorm:"size:128;not null"`
	Role        string `json:"role" gorm:"size:16;not null;default:member"`
	Status      string `json:"status" gorm:"size:12;not null"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
	CreatedBy   int    `json:"created_by"`
	RespondedAt int64  `json:"responded_at"`
	RespondedBy int    `json:"responded_by"`
}

type DomesticEnterpriseMemberView struct {
	UserID           int    `json:"user_id"`
	Username         string `json:"username"`
	DisplayName      string `json:"display_name,omitempty"`
	Role             string `json:"role"`
	Status           int    `json:"status"`
	CreatedAt        int64  `json:"created_at"`
	MonthlyQuota     *int   `json:"monthly_quota"`
	MonthlyQuotaUsed int    `json:"monthly_quota_used"`
}

type DomesticMemberList struct {
	Members     []DomesticEnterpriseMemberView `json:"members"`
	Invitations []DomesticEnterpriseInvitation `json:"invitations"`
}

var (
	ErrEnterpriseInput       = errors.New("Invalid enterprise application or invitation details")
	ErrEnterpriseConflict    = errors.New("The enterprise record has already changed")
	ErrEnterprisePermission  = errors.New("Enterprise operation is not permitted")
	domesticCreditCodeFormat = regexp.MustCompile("^[0-9A-HJ-NPQRTUWXY]{18}$")
)

func MigrateDomesticEnterprise(db *gorm.DB) error {
	return db.AutoMigrate(&DomesticEnterpriseApplication{}, &DomesticEnterpriseInvitation{})
}

func GetDomesticEnterprise(db *gorm.DB, userID int) (DomesticEnterpriseState, error) {
	var result DomesticEnterpriseState
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, userID)
		if err != nil {
			return err
		}
		result.AccountID = account.ID
		result.Kind = account.Kind
		var app DomesticEnterpriseApplication
		err = tx.Where("account_id = ?", account.ID).Order("id DESC").First(&app).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err == nil {
			result.Application = &app
		}
		return err
	})
	return result, err
}

func ApplyDomesticEnterprise(db *gorm.DB, userID int, name, credit string) (DomesticEnterpriseApplication, error) {
	name = strings.TrimSpace(name)
	credit = strings.ToUpper(strings.TrimSpace(credit))
	if name == "" || utf8.RuneCountInString(name) > 128 || !domesticCreditCodeFormat.MatchString(credit) {
		return DomesticEnterpriseApplication{}, ErrEnterpriseInput
	}
	var app DomesticEnterpriseApplication
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, userID)
		if err != nil {
			return err
		}
		if account.Kind != "personal" {
			return ErrEnterpriseConflict
		}
		err = tx.Where("account_id = ? AND status = ?", account.ID, "pending").First(&app).Error
		if err == nil {
			if app.CompanyName == name && app.CreditCode == credit {
				return nil
			}
			return ErrEnterpriseConflict
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		app = DomesticEnterpriseApplication{AccountID: account.ID, ApplicantUserID: userID, CompanyName: name, CreditCode: credit, Status: "pending"}
		return tx.Create(&app).Error
	})
	return app, err
}

func ListDomesticEnterpriseApplications(db *gorm.DB, beforeID int) ([]DomesticEnterpriseApplication, error) {
	list := []DomesticEnterpriseApplication{}
	q := db.Where("status = ?", "pending")
	if beforeID > 0 {
		q = q.Where("id < ?", beforeID)
	}
	err := q.Order("id DESC").Limit(100).Find(&list).Error
	return list, err
}

func ReviewDomesticEnterprise(db *gorm.DB, reviewerID, applicationID int, decision, reason string) (DomesticEnterpriseApplication, error) {
	var app DomesticEnterpriseApplication
	reason = strings.TrimSpace(reason)
	if decision != "approve" && decision != "reject" || decision == "reject" && (reason == "" || utf8.RuneCountInString(reason) > 300) {
		return app, ErrEnterpriseInput
	}
	status := "approved"
	if decision == "reject" {
		status = "rejected"
	} else {
		reason = ""
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		var reviewer User
		if err := tx.Select("id", "role", "status").First(&reviewer, reviewerID).Error; err != nil {
			return err
		}
		if reviewer.Role != common.RoleRootUser || reviewer.Status != common.UserStatusEnabled {
			return ErrEnterprisePermission
		}
		// Always acquire the account lock before locking its application or invitations.
		var pointer DomesticEnterpriseApplication
		if err := tx.Select("account_id").First(&pointer, applicationID).Error; err != nil {
			return err
		}
		var account DomesticAccount
		if err := lockForUpdate(tx).First(&account, pointer.AccountID).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).First(&app, applicationID).Error; err != nil {
			return err
		}
		if app.Status == status {
			return nil
		}
		if app.Status != "pending" || account.Kind != "personal" {
			return ErrEnterpriseConflict
		}
		if decision == "approve" {
			if err := tx.Model(&account).Update("kind", "enterprise").Error; err != nil {
				return err
			}
		}
		app.Status = status
		app.ReviewedBy = reviewerID
		app.ReviewedAt = common.GetTimestamp()
		app.RejectReason = reason
		return tx.Model(&app).Select("status", "reviewed_by", "reviewed_at", "reject_reason").Updates(&app).Error
	})
	return app, err
}

// The unscoped member routes manage the actor's own settlement account. Scoped
// mutations take the same first-write account lock used for project grants and
// keys, before resolving which management privileges the actor currently holds.
func domesticTeamManager(tx *gorm.DB, actorID, accountID int) (DomesticAccount, DomesticAccountMember, error) {
	if accountID == 0 {
		return ensureDomesticOwner(tx, actorID)
	}
	// Limit the locking write itself to current owners/administrators. It must
	// precede all consistent reads to avoid stale snapshots during demotions.
	adminAccounts := tx.Model(&DomesticAccountMember{}).Select("account_id").Where("user_id = ? AND role = ?", actorID, "admin")
	locked := tx.Model(&DomesticAccount{}).Where("id = ?", accountID).
		Where("owner_user_id = ? OR (kind = ? AND id IN (?))", actorID, "enterprise", adminAccounts).
		UpdateColumn("kind", gorm.Expr("kind"))
	if locked.Error != nil {
		return DomesticAccount{}, DomesticAccountMember{}, locked.Error
	}
	return readDomesticTeamManager(tx, actorID, accountID)
}

func readDomesticTeamManager(db *gorm.DB, actorID, accountID int) (DomesticAccount, DomesticAccountMember, error) {
	var row struct {
		DomesticAccount
		Role     string
		JoinedAt int64
	}
	err := db.Model(&DomesticAccount{}).Select("domestic_accounts.*, m.role, m.created_at AS joined_at").
		Joins("JOIN users AS payer ON payer.id = domestic_accounts.owner_user_id AND payer.deleted_at IS NULL AND payer.status = ?", common.UserStatusEnabled).
		Joins("JOIN domestic_account_members AS m ON m.account_id = domestic_accounts.id AND m.user_id = ?", actorID).
		Joins("JOIN users AS actor ON actor.id = m.user_id AND actor.deleted_at IS NULL AND actor.status = ?", common.UserStatusEnabled).
		Where("domestic_accounts.id = ?", accountID).Take(&row).Error
	member := DomesticAccountMember{AccountID: accountID, UserID: actorID, Role: row.Role, CreatedAt: row.JoinedAt}
	if err == nil && row.OwnerUserID != actorID && (row.Kind != "enterprise" || row.Role != "admin") {
		err = ErrEnterprisePermission
	}
	return row.DomesticAccount, member, err
}

func ListDomesticMembers(db *gorm.DB, ownerID int) (DomesticMemberList, error) {
	return ListDomesticAccountMembers(db, ownerID, 0)
}

func ListDomesticAccountMembers(db *gorm.DB, actorID, accountID int) (DomesticMemberList, error) {
	result := DomesticMemberList{Members: []DomesticEnterpriseMemberView{}, Invitations: []DomesticEnterpriseInvitation{}}
	err := db.Transaction(func(tx *gorm.DB) error {
		var account DomesticAccount
		var err error
		if accountID == 0 {
			account, _, err = ensureDomesticOwner(tx, actorID)
		} else {
			account, _, err = readDomesticTeamManager(tx, actorID, accountID)
		}
		if err != nil {
			return err
		}
		if err := tx.Table("domestic_account_members AS m").
			Select("m.user_id, users.username, users.display_name, users.status, m.role, m.created_at, m.monthly_quota, COALESCE(monthly.used_quota, 0) AS monthly_quota_used").
			Joins("JOIN users ON users.id = m.user_id").
			Joins("LEFT JOIN domestic_member_months AS monthly ON monthly.account_id = m.account_id AND monthly.user_id = m.user_id AND monthly.month = ?", domesticMonth(time.Now())).
			Where("m.account_id = ? AND users.deleted_at IS NULL", account.ID).
			Order("m.created_at ASC, m.user_id ASC").Scan(&result.Members).Error; err != nil {
			return err
		}
		return tx.Where("account_id = ? AND status = ?", account.ID, "pending").Order("id DESC").Find(&result.Invitations).Error
	})
	return result, err
}

// SearchDomesticInviteUsernames lists eligible usernames for an enterprise's invitation picker.
func SearchDomesticInviteUsernames(db *gorm.DB, actorID, accountID int, prefix string) ([]string, error) {
	account, _, err := readDomesticTeamManager(db, actorID, accountID)
	if err != nil {
		return nil, err
	}
	if account.Kind != "enterprise" {
		return nil, ErrEnterprisePermission
	}
	prefix = strings.TrimSpace(prefix)
	length := utf8.RuneCountInString(prefix)
	if length == 0 || length > UserNameMaxLength {
		return nil, ErrEnterpriseInput
	}
	members := db.Model(&DomesticAccountMember{}).Select("user_id").Where("account_id = ?", account.ID)
	pending := db.Model(&DomesticEnterpriseInvitation{}).Select("user_id").Where("account_id = ? AND status = ?", account.ID, "pending")
	users := db.Model(&User{}).
		Where("status = ? AND id NOT IN (?) AND id NOT IN (?)", common.UserStatusEnabled, members, pending)
	if length == 1 {
		// Preserve invitations to single-character usernames without listing a whole initial.
		users = users.Where("LOWER(username) = LOWER(?)", prefix)
	} else {
		pattern := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(prefix) + "%"
		users = users.Where("LOWER(username) LIKE LOWER(?) ESCAPE '!'", pattern)
	}
	usernames := []string{}
	err = users.Order("username ASC").Limit(10).Pluck("username", &usernames).Error
	return usernames, err
}

func InviteDomesticMember(db *gorm.DB, ownerID int, username string, roles ...string) (DomesticEnterpriseInvitation, error) {
	return InviteDomesticAccountMember(db, ownerID, 0, username, roles...)
}

func InviteDomesticAccountMember(db *gorm.DB, actorID, accountID int, username string, roles ...string) (DomesticEnterpriseInvitation, error) {
	var invitation DomesticEnterpriseInvitation
	role := "member"
	if len(roles) == 1 && roles[0] != "" {
		role = roles[0]
	}
	if len(roles) > 1 || (role != "member" && role != "admin") {
		return invitation, ErrEnterpriseInput
	}
	username = strings.TrimSpace(username)
	if username == "" || utf8.RuneCountInString(username) > UserNameMaxLength {
		return invitation, ErrEnterpriseInput
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" || (role == "admin" && actorID != account.OwnerUserID) {
			return ErrEnterprisePermission
		}
		var target User
		if err := tx.Select("id", "username").Where("username = ? AND status = ?", username, common.UserStatusEnabled).First(&target).Error; err != nil {
			return err
		}
		if target.Username != username {
			return gorm.ErrRecordNotFound
		}
		var count int64
		if err := tx.Model(&DomesticAccountMember{}).Where("account_id = ? AND user_id = ?", account.ID, target.Id).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrEnterpriseConflict
		}
		err = tx.Where("account_id = ? AND user_id = ? AND status = ?", account.ID, target.Id, "pending").First(&invitation).Error
		if err == nil {
			if invitation.Role != role {
				return ErrEnterpriseConflict
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var enterprise DomesticEnterpriseApplication
		if err := tx.Select("company_name").Where("account_id = ? AND status = ?", account.ID, "approved").First(&enterprise).Error; err != nil {
			return err
		}
		invitation = DomesticEnterpriseInvitation{AccountID: account.ID, UserID: target.Id, Username: target.Username, CompanyName: enterprise.CompanyName, Role: role, Status: "pending", CreatedBy: actorID}
		return tx.Create(&invitation).Error
	})
	return invitation, err
}

func ListMyDomesticInvitations(db *gorm.DB, userID int) ([]DomesticEnterpriseInvitation, error) {
	list := []DomesticEnterpriseInvitation{}
	err := db.Where("user_id = ? AND status = ?", userID, "pending").Order("id DESC").Find(&list).Error
	return list, err
}

func RespondDomesticInvitation(db *gorm.DB, userID, invitationID int, decision string) (DomesticEnterpriseInvitation, error) {
	var invitation DomesticEnterpriseInvitation
	if decision != "accept" && decision != "decline" {
		return invitation, ErrEnterpriseInput
	}
	status := "accepted"
	if decision == "decline" {
		status = "declined"
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		var pointer DomesticEnterpriseInvitation
		if err := tx.Select("account_id").Where("id = ? AND user_id = ?", invitationID, userID).First(&pointer).Error; err != nil {
			return err
		}
		var account DomesticAccount
		if err := lockForUpdate(tx).First(&account, pointer.AccountID).Error; err != nil {
			return err
		}
		if account.Kind != "enterprise" {
			return ErrEnterprisePermission
		}
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ?", invitationID, userID).First(&invitation).Error; err != nil {
			return err
		}
		if invitation.Status == status {
			return nil
		}
		if invitation.Status != "pending" {
			return ErrEnterpriseConflict
		}
		if decision == "accept" {
			if invitation.Role != "member" && invitation.Role != "admin" {
				return ErrEnterpriseInput
			}
			if invitation.Role == "admin" && invitation.CreatedBy != account.OwnerUserID {
				return ErrEnterprisePermission
			}
			if _, _, err := readDomesticTeamManager(lockForUpdate(tx), invitation.CreatedBy, account.ID); err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrEnterprisePermission
				}
				return err
			}
			var target User
			if err := lockForUpdate(tx).Select("id").Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&target).Error; err != nil {
				return err
			}
			member := DomesticAccountMember{AccountID: account.ID, UserID: userID}
			if err := tx.Where("account_id = ? AND user_id = ?", account.ID, userID).Attrs(DomesticAccountMember{Role: invitation.Role}).FirstOrCreate(&member).Error; err != nil {
				return err
			}
		}
		invitation.RespondedBy = userID
		invitation.RespondedAt = common.GetTimestamp()
		invitation.Status = status
		return tx.Model(&invitation).Select("responded_by", "responded_at", "status").Updates(&invitation).Error
	})
	return invitation, err
}

func RevokeDomesticInvitation(db *gorm.DB, ownerID, invitationID int) error {
	return RevokeDomesticAccountInvitation(db, ownerID, 0, invitationID)
}

func RevokeDomesticAccountInvitation(db *gorm.DB, actorID, accountID, invitationID int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" {
			return ErrEnterprisePermission
		}
		var invitation DomesticEnterpriseInvitation
		if err := lockForUpdate(tx).Where("id = ? AND account_id = ?", invitationID, account.ID).First(&invitation).Error; err != nil {
			return err
		}
		if invitation.Role == "admin" && actorID != account.OwnerUserID {
			return ErrEnterprisePermission
		}
		if invitation.Status == "revoked" {
			return nil
		}
		if invitation.Status != "pending" {
			return ErrEnterpriseConflict
		}
		return tx.Model(&invitation).Update("status", "revoked").Error
	})
}

func RemoveDomesticMember(db *gorm.DB, ownerID, targetID int) error {
	return RemoveDomesticAccountMember(db, ownerID, 0, targetID)
}

func RemoveDomesticAccountMember(db *gorm.DB, actorID, accountID, targetID int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" || targetID == account.OwnerUserID || targetID == actorID {
			return ErrEnterprisePermission
		}
		var target DomesticAccountMember
		err = tx.Where("account_id = ? AND user_id = ?", account.ID, targetID).Take(&target).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if target.Role != "member" && !(account.OwnerUserID == actorID && target.Role == "admin") {
			return ErrEnterprisePermission
		}
		if err := revokeDomesticPersonalKeys(tx, account.ID, 0, targetID); err != nil {
			return err
		}
		projects := tx.Model(&DomesticProject{}).Select("id").Where("account_id = ?", account.ID)
		if err := tx.Where("project_id IN (?) AND user_id = ?", projects, targetID).Delete(&DomesticProjectGrant{}).Error; err != nil {
			return err
		}
		return tx.Delete(&target).Error
	})
}

func SetDomesticAccountMemberRole(db *gorm.DB, actorID, accountID, targetID int, role string) error {
	if role != "member" && role != "admin" {
		return ErrEnterpriseInput
	}
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := domesticTeamManager(tx, actorID, accountID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" || account.OwnerUserID != actorID || account.OwnerUserID == targetID {
			return ErrEnterprisePermission
		}
		var member DomesticAccountMember
		if err := tx.Where("account_id = ? AND user_id = ?", account.ID, targetID).Take(&member).Error; err != nil {
			return err
		}
		if member.Role != "member" && member.Role != "admin" {
			return ErrEnterprisePermission
		}
		if member.Role == role {
			return nil
		}
		if role == "member" {
			// An administrator may have issued personal credentials in private
			// projects where there is no independent project grant. Revocation
			// is durable even if the user later becomes an administrator again.
			grants := tx.Model(&DomesticProjectGrant{}).Select("project_id").Where("user_id = ? AND role IN ?", targetID, []string{"admin", "member"})
			var lost []int
			err := tx.Table("domestic_projects AS p").
				Joins("JOIN domestic_project_keys AS k ON k.project_id = p.id AND k.creator_user_id = ? AND k.kind = ? AND COALESCE(k.revoked_at,0) = 0", targetID, "personal").
				Where("p.account_id = ? AND p.id NOT IN (?)", account.ID, grants).
				Distinct("p.id").Pluck("p.id", &lost).Error
			if err != nil {
				return err
			}
			for _, projectID := range lost {
				if err := revokeDomesticPersonalKeys(tx, account.ID, projectID, targetID); err != nil {
					return err
				}
			}
		}
		return tx.Model(&member).Update("role", role).Error
	})
}
