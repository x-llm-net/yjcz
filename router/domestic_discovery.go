package router

import (
	"fmt"
	"html"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

type discoveryDocument struct {
	contentType string
	body        []byte
}

// Build all public discovery documents together. The SPA routes / to /portal.
// Only canonical public paths belong here, never request hosts or account data.
func domesticDiscovery(index []byte) map[string]discoveryDocument {
	const origin = "https://gnyn.cn"
	const home = origin + "/portal"
	const plain = "text/plain; charset=utf-8"
	// Specific rules first also work with crawlers that stop at the first match.
	const robots = `User-agent: *
Disallow: /portal/account
Disallow: /portal/auth
Disallow: /sign-in
Disallow: /sign-up
Disallow: /console
Disallow: /admin
Allow: /api/status
Allow: /api/domestic/homepage
Allow: /api/domestic/catalog
Disallow: /api/
Disallow: /v1/
Allow: /

Sitemap: ` + origin + "/sitemap.xml\n"

	pages := []struct{ path, name, kind, description string }{
		{"/portal", "光年以内 · 国产大模型服务平台", "WebPage", "光年以内面向企业和开发者，通过统一 API 接入国产大模型，支持按项目管理密钥、团队用量和费用。"},
		{"/portal/models", "模型广场", "CollectionPage", "浏览光年以内公开的国产大模型，查看模型能力、支持的接口和计费方式。可用模型及价格以页面实时信息为准。"},
		{"/portal/playground", "模型体验", "WebPage", "在光年以内切换模型、调整参数并查看请求示例。使用项目 API 密钥可向可用模型发起真实请求。"},
		{"/portal/docs", "API 接入指南", "WebPage", "了解如何选择项目、创建 API 密钥、发送首次请求及查看用量，查阅光年以内的接口示例和常见问题。"},
	}

	var sitemap, llms, nav strings.Builder
	sitemap.WriteString("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n")
	llms.WriteString("# 光年以内\n\n> 面向企业和开发者的国产大模型服务平台。官方网站为 https://gnyn.cn 。\n\n## 官方页面\n\n")
	for _, page := range pages {
		url := origin + page.path
		fmt.Fprintf(&sitemap, "  <url><loc>%s</loc></url>\n", html.EscapeString(url))
		fmt.Fprintf(&llms, "- [%s](%s): %s\n", page.name, url, page.description)
		fmt.Fprintf(&nav, `<li><a href="%s">%s</a></li>`, page.path, html.EscapeString(page.name))
	}
	sitemap.WriteString("</urlset>\n")
	docs := map[string]discoveryDocument{
		"/robots.txt":  {plain, []byte(robots)},
		"/llms.txt":    {plain, []byte(llms.String())},
		"/sitemap.xml": {"application/xml; charset=utf-8", []byte(sitemap.String())},
	}

	for _, page := range pages {
		url := origin + page.path
		webPage := map[string]any{
			"@type": page.kind, "@id": url + "#webpage",
			"name": page.name, "url": url, "description": page.description, "inLanguage": "zh-CN",
			"isPartOf": map[string]string{"@id": home + "#website"},
		}
		if url == home {
			webPage["mainEntity"] = map[string]any{
				"@type": "Service", "@id": home + "#service", "name": page.name,
				"serviceType": "国产大模型服务", "description": page.description,
				"provider": map[string]string{"@id": home + "#organization"},
			}
		}
		schema, err := common.Marshal(map[string]any{
			"@context": "https://schema.org",
			"@graph": []map[string]any{
				{
					"@type": "Organization", "@id": home + "#organization",
					"name": "光年以内", "url": home, "logo": origin + "/gnyn-folded-mark.png",
				},
				{
					"@type": "WebSite", "@id": home + "#website",
					"name": "光年以内", "url": home, "inLanguage": "zh-CN",
					"publisher": map[string]string{"@id": home + "#organization"},
				},
				webPage,
			},
		})
		if err != nil {
			common.SysError("Failed to build portal structured data: " + err.Error())
			continue
		}

		title := page.name
		if url != home {
			title += " · 光年以内"
		}
		head := fmt.Sprintf(`<link rel="canonical" href="%s"><script type="application/ld+json">%s</script></head>`, url, schema)
		// Keep the React root empty. The links also work without JavaScript.
		fallback := fmt.Sprintf(`<noscript><h1>%s</h1><p>%s</p><nav><ul>%s</ul></nav></noscript></body>`,
			html.EscapeString(page.name), html.EscapeString(page.description), nav.String())
		body := strings.NewReplacer(
			`<html lang="en">`, `<html lang="zh-CN">`,
			`<title>光年以内</title>`, "<title>"+html.EscapeString(title)+"</title>",
			`<meta name="title" content="光年以内"`, `<meta name="title" content="`+html.EscapeString(title)+`"`,
			`<meta name="description" content="光年之外的想象，今天就能实现。"`, `<meta name="description" content="`+html.EscapeString(page.description)+`"`,
			"</head>", head, "</body>", fallback,
		).Replace(string(index))
		doc := discoveryDocument{"text/html; charset=utf-8", []byte(body)}
		docs[page.path], docs[page.path+"/"] = doc, doc
	}
	if portal, ok := docs["/portal"]; ok {
		docs["/"] = portal
	}
	return docs
}
