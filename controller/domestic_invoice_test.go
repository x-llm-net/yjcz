package controller

import (
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDomesticInvoiceDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			require.NoError(t, model.MigrateDomesticWorkspace(db))
			require.NoError(t, model.MigrateDomesticEnterprise(db))
			require.NoError(t, model.MigrateDomesticBankTopups(db))
			users := []model.User{
				{Username: "owner", AffCode: "own1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 3200},
				{Username: "team-admin", AffCode: "adm1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled},
				{Username: "employee", AffCode: "emp1", Role: common.RoleCommonUser, Status: common.UserStatusEnabled},
				{Username: "finance", AffCode: "fin1", Role: common.RoleRootUser, Status: common.UserStatusEnabled},
			}
			require.NoError(t, db.Create(&users).Error)
			owner, admin, employee, finance := users[0].Id, users[1].Id, users[2].Id, users[3].Id
			workspace, err := model.GetDomesticWorkspace(db, owner)
			require.NoError(t, err)
			account := workspace.Account.ID
			personal, err := model.GetDomesticWorkspace(db, employee)
			require.NoError(t, err)
			require.NoError(t, db.Model(&workspace.Account).Update("kind", "enterprise").Error)
			require.NoError(t, db.Create(&[]model.DomesticAccountMember{
				{AccountID: account, UserID: admin, Role: "admin"},
				{AccountID: account, UserID: employee, Role: "member"},
			}).Error)

			// An existing installation already has account and finance data.
			require.False(t, db.Migrator().HasTable(&model.DomesticInvoice{}))
			require.NoError(t, model.MigrateDomesticInvoices(db))
			input := model.DomesticInvoiceInput{BillingMonth: "2025-01", Title: "研发企业", TaxID: "9123456789abcdef12", Email: "billing@example.com"}
			_, err = model.CreateDomesticInvoice(db, employee, personal.Account.ID, input)
			require.ErrorIs(t, err, model.ErrEnterprisePermission)
			_, err = model.CreateDomesticInvoice(db, employee, account, input)
			require.ErrorIs(t, err, model.ErrEnterprisePermission)
			_, _, err = model.ListDomesticInvoices(db, employee, account, 0, 10)
			require.ErrorIs(t, err, model.ErrEnterprisePermission)
			_, _, err = model.ListDomesticInvoices(db, finance, account, 0, 10)
			require.ErrorIs(t, err, gorm.ErrRecordNotFound)
			_, _, err = model.ListDomesticInvoices(db, admin, 0, 0, 10)
			require.ErrorIs(t, err, model.ErrEnterprisePermission)

			for _, invalid := range []model.DomesticInvoiceInput{
				{BillingMonth: "2025-1", Title: input.Title, TaxID: input.TaxID, Email: input.Email},
				{BillingMonth: time.Now().In(time.FixedZone("CST", 8*60*60)).Format("2006-01"), Title: input.Title, TaxID: input.TaxID, Email: input.Email},
				{BillingMonth: input.BillingMonth, Title: input.Title, TaxID: input.TaxID, Email: "Accounts <billing@example.com>"},
				{BillingMonth: input.BillingMonth, Title: input.Title, TaxID: "1234", Email: input.Email},
			} {
				_, err = model.CreateDomesticInvoice(db, owner, account, invalid)
				require.ErrorIs(t, err, model.ErrDomesticInvoiceInput)
			}

			first, err := model.CreateDomesticInvoice(db, admin, account, input)
			require.NoError(t, err)
			assert.Equal(t, "pending", first.Status)
			assert.Equal(t, "9123456789ABCDEF12", first.TaxID)
			retry, err := model.CreateDomesticInvoice(db, owner, account, input)
			require.NoError(t, err)
			assert.Equal(t, first.ID, retry.ID)
			changed := input
			changed.Email = "other@example.com"
			_, err = model.CreateDomesticInvoice(db, owner, account, changed)
			require.ErrorIs(t, err, model.ErrDomesticInvoiceConflict)

			reject := model.DomesticInvoiceReview{Status: "rejected", Reason: "请更正抬头"}
			_, err = model.ReviewDomesticInvoice(db, admin, first.ID, reject)
			require.ErrorIs(t, err, model.ErrEnterprisePermission)
			rejected, err := model.ReviewDomesticInvoice(db, finance, first.ID, reject)
			require.NoError(t, err)
			assert.Equal(t, reject.Reason, rejected.Reason)
			second, err := model.CreateDomesticInvoice(db, owner, account, changed)
			require.NoError(t, err)
			require.NotEqual(t, first.ID, second.ID)
			_, err = model.ReviewDomesticInvoice(db, finance, second.ID, model.DomesticInvoiceReview{Status: "issued", AmountFen: 0, InvoiceNumber: "test-invoice-01"})
			require.ErrorIs(t, err, model.ErrDomesticInvoiceInput)
			issue := model.DomesticInvoiceReview{Status: "issued", AmountFen: 12345, InvoiceNumber: "test-invoice-01"}
			final, err := model.ReviewDomesticInvoice(db, finance, second.ID, issue)
			require.NoError(t, err)
			assert.Equal(t, issue.AmountFen, final.AmountFen)
			assert.Equal(t, issue.InvoiceNumber, final.InvoiceNumber)
			assert.Positive(t, final.ReviewedAt)
			again, err := model.ReviewDomesticInvoice(db, finance, second.ID, issue)
			require.NoError(t, err)
			assert.Equal(t, final.ReviewedAt, again.ReviewedAt)
			_, err = model.ReviewDomesticInvoice(db, finance, second.ID, reject)
			require.ErrorIs(t, err, model.ErrDomesticInvoiceConflict)

			// The second migration preserves invoices, conflicts, and existing balances.
			require.NoError(t, model.MigrateDomesticInvoices(db))
			items, total, err := model.ListDomesticInvoices(db, owner, account, 0, 1)
			require.NoError(t, err)
			require.Len(t, items, 1)
			assert.EqualValues(t, 2, total)
			assert.Equal(t, "issued", items[0].Status)
			_, err = model.CreateDomesticInvoice(db, owner, account, input)
			require.ErrorIs(t, err, model.ErrDomesticInvoiceConflict)
			var current model.User
			require.NoError(t, db.First(&current, owner).Error)
			assert.Equal(t, 3200, current.Quota)

			// The review API serializes only the fields needed by the invoice workflow.
			response := modelManagementRequest(t, func(c *gin.Context) {
				c.Set("id", finance)
				ListDomesticInvoicesForReview(c)
			}, http.MethodGet, "/api/domestic/admin/invoices", nil, nil)
			assert.Equal(t, http.StatusOK, response.Code)
			assert.Contains(t, response.Body.String(), "test-invoice-01")
			assert.NotContains(t, response.Body.String(), "active_month")
			assert.NotContains(t, response.Body.String(), "reviewed_by")
		})
	}
}
