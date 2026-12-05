package controller

import (
	"net/http"
	"net/url"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const domesticHomepageOption = "DomesticHomepageSlides"
const maxDomesticHomepageSlides = 6

var domesticHomepageSaveMu sync.Mutex

type domesticHomepageSlide struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Image       string `json:"image"`
	Button      string `json:"button"`
	Href        string `json:"href"`
	Model       string `json:"model"`
	Enabled     bool   `json:"enabled"`
}

func domesticHomepageSlides() []domesticHomepageSlide {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[domesticHomepageOption]
	common.OptionMapRWMutex.RUnlock()
	var slides []domesticHomepageSlide
	if raw == "" || common.UnmarshalJsonStr(raw, &slides) != nil || slides == nil {
		return nil
	}
	return slides
}

func GetDomesticHomepage(c *gin.Context) {
	slides := domesticHomepageSlides()
	if slides == nil {
		common.ApiSuccess(c, nil)
		return
	}
	active := make([]domesticHomepageSlide, 0, len(slides))
	for _, slide := range slides {
		if slide.Enabled && validDomesticHomepageSlide(slide) {
			active = append(active, slide)
		}
	}
	common.ApiSuccess(c, active)
}

func GetDomesticHomepageSettings(c *gin.Context) {
	common.ApiSuccess(c, domesticHomepageSlides())
}

func SaveDomesticHomepageSettings(c *gin.Context) {
	var slides []domesticHomepageSlide
	if common.DecodeJson(c.Request.Body, &slides) != nil || slides == nil || len(slides) > maxDomesticHomepageSlides {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	for i := range slides {
		slide := &slides[i]
		slide.Title = strings.TrimSpace(slide.Title)
		slide.Description = strings.TrimSpace(slide.Description)
		slide.Button = strings.TrimSpace(slide.Button)
		slide.Image = strings.TrimSpace(slide.Image)
		slide.Href = strings.TrimSpace(slide.Href)
		slide.Model = strings.TrimSpace(slide.Model)
		if !validDomesticHomepageSlide(*slide) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid homepage slide"))
			return
		}
	}
	data, err := common.Marshal(slides)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	domesticHomepageSaveMu.Lock()
	defer domesticHomepageSaveMu.Unlock()
	if err := model.UpdateOptionsBulk(map[string]string{domesticHomepageOption: string(data)}); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, slides)
}

func validDomesticHomepageSlide(slide domesticHomepageSlide) bool {
	if slide.Title == "" || utf8.RuneCountInString(slide.Title) > 90 ||
		utf8.RuneCountInString(slide.Description) > 200 ||
		utf8.RuneCountInString(slide.Button) > 35 ||
		utf8.RuneCountInString(slide.Model) > 160 {
		return false
	}
	if slide.Image != "" && !validDomesticHomepageURL(slide.Image) {
		return false
	}
	if slide.Button == "" {
		return slide.Href == "" && slide.Model == ""
	}
	if slide.Model != "" {
		return slide.Href == ""
	}
	return validDomesticHomepageURL(slide.Href)
}

func validDomesticHomepageURL(value string) bool {
	if len(value) > 2048 || strings.ContainsAny(value, "\\ \t\r\n") || strings.HasPrefix(value, "//") {
		return false
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.User != nil {
		return false
	}
	if strings.HasPrefix(value, "/") {
		return parsed.Host == "" && !strings.HasPrefix(parsed.Path, "//") && !strings.Contains(parsed.Path, "\\")
	}
	return parsed.Scheme == "https" && parsed.Hostname() != ""
}
