package router

import (
	"encoding/xml"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDomesticDiscovery(t *testing.T) {
	index, err := os.ReadFile("../web/index.html")
	require.NoError(t, err)
	webLimit, staticLimit := common.GlobalWebRateLimitEnable, common.GlobalStaticRateLimitEnable
	t.Cleanup(func() {
		common.GlobalWebRateLimitEnable, common.GlobalStaticRateLimitEnable = webLimit, staticLimit
	})
	common.GlobalWebRateLimitEnable, common.GlobalStaticRateLimitEnable = false, false
	router := gin.New()
	SetWebRouter(router, WebAssets{IndexPage: index}, func(*gin.Context) {})
	request := func(method, path string, status int, contentType string) *httptest.ResponseRecorder {
		t.Helper()
		res := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, nil)
		req.Host = "preview.example"
		router.ServeHTTP(res, req)
		require.Equal(t, status, res.Code, path)
		assert.Equal(t, contentType, res.Header().Get("Content-Type"), path)
		return res
	}

	const plain = "text/plain; charset=utf-8"
	const html = "text/html; charset=utf-8"
	const origin = "https://gnyn.cn"
	robots := request(http.MethodGet, "/robots.txt", http.StatusOK, plain).Body.String()
	assert.Contains(t, robots, "Sitemap: "+origin+"/sitemap.xml")
	assert.Contains(t, robots, "Disallow: /portal/account")
	assert.Empty(t, request(http.MethodHead, "/robots.txt", http.StatusOK, plain).Body.String())
	assert.Equal(t, "GET, HEAD", request(http.MethodPost, "/robots.txt", http.StatusMethodNotAllowed, "").Header().Get("Allow"))
	llms := request(http.MethodGet, "/llms.txt", http.StatusOK, plain).Body.String()
	assert.True(t, strings.HasPrefix(llms, "# 光年以内\n"))
	assert.NotContains(t, llms, "/portal/account")

	var sitemap struct {
		XMLName xml.Name `xml:"http://www.sitemaps.org/schemas/sitemap/0.9 urlset"`
		URLs    []string `xml:"url>loc"`
	}
	site := request(http.MethodGet, "/sitemap.xml", http.StatusOK, "application/xml; charset=utf-8")
	require.NoError(t, xml.Unmarshal(site.Body.Bytes(), &sitemap))
	assert.ElementsMatch(t, []string{origin + "/portal", origin + "/portal/models", origin + "/portal/docs", origin + "/portal/playground"}, sitemap.URLs)
	for _, url := range sitemap.URLs {
		assert.Contains(t, llms, "]("+url+")")
		path := strings.TrimPrefix(url, origin)
		page := request(http.MethodGet, path+"?source=private-marker", http.StatusOK, html).Body.String()
		assert.NotContains(t, page, "private-marker")
		assert.NotContains(t, page, "preview.example")
		assert.Contains(t, page, `<link rel="canonical" href="`+url+`">`)
		assert.Contains(t, page, `<html lang="zh-CN">`)
		assert.Contains(t, page, `<noscript>`)
		assert.Contains(t, page, `<div id="root" translate="no" class="notranslate"></div>`)
		assert.NotContains(t, page, `<meta name="description" content="光年之外的想象，今天就能实现。"`)
		_, rest, ok := strings.Cut(page, `<script type="application/ld+json">`)
		require.True(t, ok, path)
		data, _, ok := strings.Cut(rest, "</script>")
		require.True(t, ok)
		var schema struct {
			Context string           `json:"@context"`
			Graph   []map[string]any `json:"@graph"`
		}
		require.NoError(t, common.UnmarshalJsonStr(data, &schema))
		assert.Equal(t, "https://schema.org", schema.Context)
		nodes := make(map[string]map[string]any)
		for _, node := range schema.Graph {
			id, ok := node["@id"].(string)
			require.True(t, ok)
			nodes[id] = node
		}
		assert.Equal(t, "光年以内", nodes[origin+"/portal#organization"]["name"])
		assert.Equal(t, "WebSite", nodes[origin+"/portal#website"]["@type"])
		assert.Equal(t, url, nodes[url+"#webpage"]["url"])
		assert.NotEmpty(t, nodes[url+"#webpage"]["description"])
		if path == "/portal" {
			entity, ok := nodes[url+"#webpage"]["mainEntity"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, "Service", entity["@type"])
		}
	}
	assert.Equal(t, request(http.MethodGet, "/portal/", http.StatusOK, html).Body.String(), request(http.MethodGet, "/", http.StatusOK, html).Body.String())
	for _, path := range []string{"/portal/account/channels", "/portal/auth", "/sign-in"} {
		res := request(http.MethodGet, path, http.StatusOK, html)
		assert.Equal(t, "noindex", res.Header().Get("X-Robots-Tag"))
		assert.Equal(t, index, res.Body.Bytes())
	}
}
