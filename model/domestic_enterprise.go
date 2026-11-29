package model

import (
	"errors"
	"regexp"
	"strings"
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
	Status      string `json:"status" gorm:"size:12;not null"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
	CreatedBy   int    `json:"created_by"`
	RespondedAt int64  `json:"responded_at"`
	RespondedBy int    `json:"responded_by"`
}

type DomesticEnterpriseMemberView struct {
	UserID    int    `json:"user_id"`
	Username  string `json:"username"`
	Role      string `json:"role"`
	CreatedAt int64  `json:"created_at"`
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
		if account.OwnerUserID == reviewerID {
			return ErrEnterprisePermission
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

func ListDomesticMembers(db *gorm.DB, ownerID int) (DomesticMemberList, error) {
	result := DomesticMemberList{Members: []DomesticEnterpriseMemberView{}, Invitations: []DomesticEnterpriseInvitation{}}
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, ownerID)
		if err != nil {
			return err
		}
		if err := tx.Model(&DomesticAccountMember{}).Select("domestic_account_members.user_id, users.username, domestic_account_members.role, domestic_account_members.created_at").Joins("JOIN users ON users.id = domestic_account_members.user_id").Where("account_id = ? AND users.deleted_at IS NULL", account.ID).Order("domestic_account_members.created_at ASC, domestic_account_members.user_id ASC").Scan(&result.Members).Error; err != nil {
			return err
		}
		return tx.Where("account_id = ? AND status = ?", account.ID, "pending").Order("id DESC").Find(&result.Invitations).Error
	})
	return result, err
}

func InviteDomesticMember(db *gorm.DB, ownerID int, username string) (DomesticEnterpriseInvitation, error) {
	var invitation DomesticEnterpriseInvitation
	username = strings.TrimSpace(username)
	if username == "" || utf8.RuneCountInString(username) > UserNameMaxLength {
		return invitation, ErrEnterpriseInput
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, ownerID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" {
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
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var enterprise DomesticEnterpriseApplication
		if err := tx.Select("company_name").Where("account_id = ? AND status = ?", account.ID, "approved").First(&enterprise).Error; err != nil {
			return err
		}
		invitation = DomesticEnterpriseInvitation{AccountID: account.ID, UserID: target.Id, Username: target.Username, CompanyName: enterprise.CompanyName, Status: "pending", CreatedBy: ownerID}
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
			var target User
			if err := tx.Select("id").Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&target).Error; err != nil {
				return err
			}
			member := DomesticAccountMember{AccountID: account.ID, UserID: userID}
			if err := tx.Where("account_id = ? AND user_id = ?", account.ID, userID).Attrs(DomesticAccountMember{Role: "member"}).FirstOrCreate(&member).Error; err != nil {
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
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, ownerID)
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
	return db.Transaction(func(tx *gorm.DB) error {
		account, _, err := ensureDomesticOwner(tx, ownerID)
		if err != nil {
			return err
		}
		if account.Kind != "enterprise" || targetID == ownerID {
			return ErrEnterprisePermission
		}
		if err := revokeDomesticPersonalKeys(tx, account.ID, 0, targetID); err != nil {
			return err
		}
		projects := tx.Model(&DomesticProject{}).Select("id").Where("account_id = ?", account.ID)
		if err := tx.Where("project_id IN (?) AND user_id = ?", projects, targetID).Delete(&DomesticProjectGrant{}).Error; err != nil {
			return err
		}
		return tx.Where("account_id = ? AND user_id = ? AND role = ?", account.ID, targetID, "member").Delete(&DomesticAccountMember{}).Error
	})
}
