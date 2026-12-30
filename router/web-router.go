package router

import (
	"embed"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

// WebAssets holds the embedded dashboard frontend assets.
type WebAssets struct {
	BuildFS   embed.FS
	IndexPage []byte
}

func SetWebRouter(router *gin.Engine, assets WebAssets, pluginDispatcher gin.HandlerFunc) {
	frontendFS := common.EmbedFolder(assets.BuildFS, "web/dist")
	compress := gzip.Gzip(gzip.DefaultCompression)
	discovery := domesticDiscovery(assets.IndexPage)

	router.NoRoute(
		pluginDispatcher,
		middleware.RouteTag("web"),
		func(c *gin.Context) {
			// ServeFrontendFiles sends build files already compressed.
			if !frontendFS.Exists("/", c.Request.URL.Path) {
				compress(c)
			}
		},
		middleware.AccessTokenAudit(),
		middleware.GlobalWebRateLimit(frontendFS),
		middleware.Cache(),
		middleware.ServeFrontendFiles(frontendFS),
		func(c *gin.Context) {
			if strings.HasPrefix(c.Request.RequestURI, "/v1") || strings.HasPrefix(c.Request.RequestURI, "/api") || strings.HasPrefix(c.Request.RequestURI, "/assets") {
				controller.RelayNotFound(c)
				return
			}
			c.Header("Cache-Control", "no-cache")
			path := c.Request.URL.Path
			if doc, ok := discovery[path]; ok {
				if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
					c.Header("Allow", "GET, HEAD")
					c.Status(http.StatusMethodNotAllowed)
					return
				}
				c.Header("Content-Type", doc.contentType)
				if c.Request.Method == http.MethodHead {
					c.Status(http.StatusOK)
					return
				}
				c.Data(http.StatusOK, doc.contentType, doc.body)
				return
			}
			if strings.HasPrefix(path, "/portal/account") || strings.HasPrefix(path, "/portal/auth") ||
				strings.HasPrefix(path, "/sign-") || strings.HasPrefix(path, "/console") || strings.HasPrefix(path, "/admin") {
				c.Header("X-Robots-Tag", "noindex")
			}
			c.Data(http.StatusOK, "text/html; charset=utf-8", assets.IndexPage)
		},
	)
}
