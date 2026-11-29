package controller

import (
	"encoding/csv"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func ExportDomesticProjectUsage(c *gin.Context) {
	if projectID, ok := domesticKeyParam(c, "projectId"); ok {
		exportDomesticUsage(c, projectID, 0)
	}
}

func ExportDomesticAccountUsage(c *gin.Context) { exportDomesticUsage(c, 0, 0) }

func ExportDomesticScopedUsage(c *gin.Context) {
	if id, ok := domesticKeyParam(c, "accountId"); ok {
		exportDomesticUsage(c, 0, id)
	}
}

func exportDomesticUsage(c *gin.Context, projectID, accountID int) {
	var input struct {
		Start   int64  `form:"start_timestamp"`
		End     int64  `form:"end_timestamp"`
		TokenID *int   `form:"token_id" binding:"omitempty,gt=0"`
		Model   string `form:"model_name"`
	}
	if err := c.ShouldBindQuery(&input); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
		return
	}
	userID := c.GetInt("id")
	release, ok, err := service.AcquireLogExportLock(userID)
	if err != nil {
		domesticUsageExportError(c, err)
		return
	}
	if !ok {
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Another log export is running. Try again after it finishes."))
		return
	}
	defer release()

	// Finish the database read before advertising a downloadable CSV. A failed
	// read can then return a normal JSON error instead of a partial statement.
	file, err := os.CreateTemp("", "domestic-usage-*.csv")
	if err != nil {
		domesticUsageExportError(c, err)
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if _, err := file.WriteString("\ufeff"); err != nil {
		domesticUsageExportError(c, err)
		return
	}
	writer := csv.NewWriter(file)
	if err := writer.Write([]string{"time_beijing", "request_id", "project_id", "project", "key_id", "key_name", "model", "event", "quota", "input_tokens", "output_tokens", "discount_basis_points"}); err != nil {
		domesticUsageExportError(c, err)
		return
	}
	beijing := time.FixedZone("CST", 8*60*60)
	ctx := c.Request.Context()
	query := model.DomesticUsageQuery{AccountID: accountID, StartTimestamp: input.Start, EndTimestamp: input.End, TokenID: input.TokenID, ModelName: input.Model}
	err = model.StreamDomesticScopedUsage(model.DB.WithContext(ctx), model.LOG_DB.WithContext(ctx), userID, projectID, query, func(row model.DomesticUsageItem) error {
		discount := ""
		if row.DiscountBasisPoints > 0 {
			discount = strconv.Itoa(row.DiscountBasisPoints)
		}
		return writer.Write([]string{
			time.Unix(row.CreatedAt, 0).In(beijing).Format(time.RFC3339),
			domesticCSVText(row.RequestID), strconv.Itoa(row.ProjectID), domesticCSVText(row.ProjectName),
			strconv.Itoa(row.KeyID), domesticCSVText(row.KeyName), domesticCSVText(row.ModelName),
			row.EventType, strconv.Itoa(row.Quota), strconv.Itoa(row.InputTokens), strconv.Itoa(row.OutputTokens), discount,
		})
	})
	if err != nil {
		if accountID > 0 && errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Account not found"))
			return
		}
		domesticUsageExportError(c, err)
		return
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		domesticUsageExportError(c, err)
		return
	}
	size, err := file.Seek(0, io.SeekCurrent)
	if err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	if err != nil {
		domesticUsageExportError(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.DataFromReader(http.StatusOK, size, "text/csv; charset=utf-8", file, map[string]string{
		"Content-Disposition":    "attachment; filename=usage.csv",
		"X-Content-Type-Options": "nosniff",
	})
}

func domesticUsageExportError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrDomesticUsageQuery):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid request parameter format"))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Project not found"))
	default:
		if c.Request.Context().Err() == nil {
			common.SysError(common.LogText("domestic usage export failed: %v", err))
			common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to export logs"))
		}
	}
}

// Keep user-provided names and request identifiers as text in spreadsheets.
func domesticCSVText(value string) string {
	trimmed := strings.TrimLeftFunc(value, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) || unicode.In(r, unicode.Cf) })
	first, _ := utf8.DecodeRuneInString(trimmed)
	if len(trimmed) < len(value) || strings.ContainsRune("=+-@＝＋－＠", first) {
		return "'" + value
	}
	return value
}
