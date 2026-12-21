package service

import (
	"fmt"
	"html"
	"strings"
	"time"
)

// ordoroLabelDoc carries everything needed to render Ordoro configured packing
// lists (Full Page / 4x6 Thermal) and smart shipping + product label PDFs.
type ordoroLabelDoc struct {
	Shipping, Discount, Tax float64
	OrderNo                 string
	OrdoroOrderNumber       string
	CartOrderID             string
	CustomerName            string
	OwnerName               string
	Country                 string
	OrderDate               string
	ShipToName              string
	ShipToCompany           string
	ShipToPhone             string
	ShippingAddress         string
	BillingAddress          string
	ShipFromName            string
	ShipFromAddress         string
	Carrier                 string
	ShippingMethod          string
	TrackingNumber          string
	ShipDate                string
	Barcode                 string
	CustomerNotes           string
	Notes                   string
	Profile                 *ordoroPackingList
	LogoDataURL             string
	Lines                   []ordoroLabelLine
}

type ordoroLabelLine struct {
	Price, LineTotal float64
	SKU              string
	ProductName      string
	Specification    string
	Details          string
	UPC              string
	Quantity         float64
	Unit             string
}

// Code 128B patterns (values 0..106) for crisp vector SVG barcodes in PDFs.
var code128Patterns = []string{
	"212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
	"221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
	"221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
	"212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
	"231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
	"231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
	"314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
	"112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
	"111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
	"214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
	"114131", "311141", "411131", "211412", "211214", "211232", "2331112",
}

func encodeCode128BSVG(value string, heightPx int) string {
	clean := strings.TrimSpace(value)
	if clean == "" {
		return ""
	}
	codes := make([]int, 0, len(clean)+3)
	codes = append(codes, 104) // Start Code B
	checksum := 104
	pos := 1
	for i := 0; i < len(clean); i++ {
		ch := clean[i]
		if ch < 32 || ch > 126 {
			continue
		}
		code := int(ch - 32)
		codes = append(codes, code)
		checksum += code * pos
		pos++
	}
	if len(codes) == 1 {
		return ""
	}
	codes = append(codes, checksum%103, 106) // Check digit + Stop

	x := 10 // quiet zone
	var rects strings.Builder
	for _, code := range codes {
		pattern := code128Patterns[code]
		for i := 0; i < len(pattern); i++ {
			w := int(pattern[i] - '0')
			if i%2 == 0 {
				rects.WriteString(fmt.Sprintf(`<rect x="%d" y="0" width="%d" height="%d" fill="#000"/>`, x, w, heightPx))
			}
			x += w
		}
	}
	totalW := x + 10
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" preserveAspectRatio="none" style="width:100%%;height:%dpx;display:block">%s</svg>`, totalW, heightPx, heightPx, rects.String())
}

func formatLabelQty(q float64, unit string) string {
	val := fmt.Sprintf("%.2f", q)
	val = strings.TrimRight(strings.TrimRight(val, "0"), ".")
	if val == "" {
		val = "0"
	}
	if strings.TrimSpace(unit) != "" {
		return val + " " + strings.TrimSpace(unit)
	}
	return val
}

// ordoroPDFFontFaceCSS embeds YaERP's bundled NotoSansSC font so headless
// Chromium renders Chinese characters and fullwidth punctuation (e.g. ！ ：)
// cleanly even in minimal Linux containers without system CJK fonts.
func ordoroPDFFontFaceCSS() string {
	return fmt.Sprintf(
		`@font-face{font-family:'%s';src:%s format('truetype');font-weight:100 900;font-style:normal;}`,
		sheetPDFBaseFontFamily,
		getSheetPDFFontSourceCSS(),
	)
}

func renderSmartOrdoroLabelsPDF(docs []*ordoroLabelDoc, pdfType string) ([]byte, error) {
	if len(docs) == 0 {
		return nil, fmt.Errorf("没有可生成的面单或装箱单数据")
	}
	var htmlDoc string
	var layout sheetPDFLayout
	switch pdfType {
	case "ordoro_packing_list":
		htmlDoc = buildOrdoroConfiguredPackingListHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "letter landscape", PageWidthMM: 279.4, MarginMM: 0, Scale: 1}
	case "ordoro_packing_list_thermal":
		htmlDoc = buildOrdoroConfiguredThermalPackingListHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "100mm 150mm", PageWidthMM: 100, MarginMM: 0, Scale: 1}
	case "single_page":
		htmlDoc = buildThermalOrdoroLabelsHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "100mm 150mm", PageWidthMM: 100, MarginMM: 0, Scale: 1}
	default:
		htmlDoc = buildA4CombinedOrdoroLabelsHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "A4 portrait", PageWidthMM: 210, MarginMM: 0, Scale: 1}
	}
	return renderSheetPDFWithChromium(htmlDoc, layout)
}

func escapeMultiline(text string) string {
	return strings.ReplaceAll(html.EscapeString(strings.TrimSpace(text)), "\n", "<br/>")
}

func isPLCDirectBranding(d *ordoroLabelDoc, p *ordoroPackingList) bool {
	parts := []string{}
	if p != nil {
		parts = append(parts, p.Name, p.ShipFromAliasName, p.Email, p.Website, p.Footer, p.CustomText)
	}
	if d != nil {
		parts = append(parts, d.ShipFromName, d.CustomerName)
	}
	joined := strings.ToLower(strings.Join(parts, " "))
	if strings.Contains(joined, "plc-direct") || strings.Contains(joined, "plc direct") || strings.Contains(joined, "plcdirect") {
		return true
	}
	// When no custom third-party profile branding is supplied, default to the
	// standard PLC Direct packing slip identity used by the warehouse.
	if p == nil || (strings.TrimSpace(p.Name) == "" && strings.TrimSpace(p.Website) == "" && strings.TrimSpace(p.Email) == "" && strings.TrimSpace(p.CustomText) == "") {
		return true
	}
	return false
}

// plcDirectLogoSVG renders a razor-sharp vector replica of the official
// PLC DIRECT logo (bold red "PLC" over charcoal gray bar with white tracked
// "DIRECT"), identical to Ordoro's printed PLC Direct packing slips.
func plcDirectLogoSVG(widthPt string) string {
	return fmt.Sprintf(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 78" role="img" aria-label="PLC-DIRECT" style="width:%s;height:auto;display:block"><title>PLC-DIRECT</title>`+
			`<text x="90" y="51" text-anchor="middle" textLength="166" lengthAdjust="spacingAndGlyphs" font-family="Arial,'Liberation Sans','DejaVu Sans',sans-serif" font-weight="900" font-size="58" fill="#C82027">PLC</text>`+
			`<rect x="5" y="55" width="170" height="20" rx="1" fill="#595959"/>`+
			`<text x="90" y="70" text-anchor="middle" textLength="152" lengthAdjust="spacing" font-family="Arial,'Liberation Sans','DejaVu Sans',sans-serif" font-weight="700" font-size="14" fill="#FFFFFF">DIRECT</text>`+
			`</svg>`,
		widthPt,
	)
}

func resolvePackingListProfile(d *ordoroLabelDoc) *ordoroPackingList {
	if d != nil && d.Profile != nil {
		p := *d.Profile
		if isPLCDirectBranding(d, &p) {
			if strings.TrimSpace(p.Name) == "" {
				p.Name = "PLC-DIRECT"
			}
			if strings.TrimSpace(p.CustomText) == "" {
				p.CustomText = "2395 Delta Ln, Elk Grove Village, IL 60007"
			}
			if strings.TrimSpace(p.Email) == "" {
				p.Email = "support@plc-direct.com"
			}
			if strings.TrimSpace(p.Phone) == "" {
				p.Phone = "(847) 242-1595"
			}
			if strings.TrimSpace(p.Website) == "" {
				p.Website = "www.plc-direct.com"
			}
			if strings.TrimSpace(p.Footer) == "" {
				p.Footer = "Thank you for choosing PLC Direct ! For customer service please call\n(847) 242-1595 or email support@plc-direct.com."
			}
		}
		return &p
	}
	return &ordoroPackingList{
		Name:       "PLC-DIRECT",
		CustomText: "2395 Delta Ln, Elk Grove Village, IL 60007",
		Email:      "support@plc-direct.com",
		Phone:      "(847) 242-1595",
		Website:    "www.plc-direct.com",
		Footer:     "Thank you for choosing PLC Direct ! For customer service please call\n(847) 242-1595 or email support@plc-direct.com.",
	}
}

// Letter landscape, two orders per sheet. CSS columns allow long lists to
// continue on the right or the next page without scaling down the text.
func buildOrdoroConfiguredPackingListHTML(docs []*ordoroLabelDoc) string {
	var body strings.Builder
	for i, d := range docs {
		p := resolvePackingListProfile(d)
		esc := html.EscapeString
		no := firstNonEmptyTrade(d.OrdoroOrderNumber, d.OrderNo)
		code := firstNonEmptyTrade(d.Barcode, no)
		date := d.OrderDate
		if t, err := time.Parse("2006-01-02", date); err == nil {
			date = t.Format("Jan 2, 2006")
		}
		logo := esc(firstNonEmptyTrade(p.ShipFromAliasName, p.Name, d.ShipFromName))
		if strings.HasPrefix(d.LogoDataURL, "data:image/") {
			logo = `<img class="brand-logo" src="` + esc(d.LogoDataURL) + `" alt="` + esc(firstNonEmptyTrade(p.Name, "Logo")) + `">`
		} else if isPLCDirectBranding(d, p) {
			logo = plcDirectLogoSVG("58pt")
		}
		addr := strings.TrimSuffix(strings.TrimSpace(d.ShippingAddress), "\nUS")
		recipient := strings.Join(nonEmptyOrdoroParts(d.ShipToName, d.ShipToCompany), " - ")
		contact := strings.Join(nonEmptyOrdoroParts(firstNonEmptyTrade(p.CustomText, d.ShipFromAddress), p.Email, p.Phone), "\n")
		shippingMethod := firstNonEmptyTrade(strings.TrimSpace(d.ShippingMethod), "Free Shipping (typically UPS, FedEx, or DHL)")
		fmt.Fprintf(&body, `<article><header><div class="code">%s%s</div>
    <div class="brand"><div class="logo-wrap">%s</div><div class="contact-wrap">%s<br><b>%s</b></div></div>
    <div class="no">%s</div><b class="date">Order Date:</b> <span class="date">%s</span>
    <div><b class="tray">TRAY #%d</b></div><div class="ship"><b>SHIP TO:</b><div>%s`,
			encodeCode128BSVG(code, 43), esc(code), logo, escapeMultiline(contact), esc(p.Website), esc(no), esc(date), i+1, escapeMultiline(strings.Join(nonEmptyOrdoroParts(recipient, addr), "\n")))
		if d.ShipToPhone != "" {
			fmt.Fprintf(&body, "<br><b>P:</b> %s", esc(d.ShipToPhone))
		}
		fmt.Fprintf(&body, `</div></div><div class="method"><b>Requested Shipping:</b> %s</div></header>
  <table><colgroup><col style="width:29.4%%"><col style="width:43%%"><col style="width:11.6%%"><col></colgroup>
  <thead><tr><th>SKU</th><th>Desc</th><th>Price</th><th>Qty</th></tr></thead><tbody>`, esc(shippingMethod))
		subtotal := 0.0
		for _, line := range d.Lines {
			if line.Quantity <= 0 {
				continue
			}
			price, total := line.Price, line.LineTotal
			if total == 0 {
				total = price * line.Quantity
			} else if price == 0 {
				price = total / line.Quantity
			}
			subtotal += total
			desc := strings.Join(nonEmptyOrdoroParts(line.ProductName, line.Specification, line.Details), "\n")
			fmt.Fprintf(&body, `<tr><td><b>%s</b></td><td>%s</td><td>$%.2f</td><td><b>%s</b></td></tr>`, esc(line.SKU), escapeMultiline(desc), price, formatLabelQty(line.Quantity, ""))
		}
		body.WriteString("</tbody></table><aside>")
		for _, v := range []struct {
			key string
			n   float64
		}{{"Subtotal", subtotal}, {"Discount", d.Discount}, {"Shipping", d.Shipping}, {"Tax", d.Tax}, {"TOTAL", subtotal - d.Discount + d.Shipping + d.Tax}} {
			fmt.Fprintf(&body, `<div><b>%s:</b><span>$%.2f</span></div>`, v.key, v.n)
		}
		body.WriteString("</aside>")
		if d.CustomerNotes != "" {
			fmt.Fprintf(&body, "<p><b>%s:</b> %s</p>", esc(firstNonEmptyTrade(p.CustomerNotesLabel, "Customer Notes")), escapeMultiline(d.CustomerNotes))
		}
		fmt.Fprintf(&body, "<footer>%s</footer></article>", escapeMultiline(p.Footer))
	}
	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>` + ordoroPDFFontFaceCSS() + `
 @page{size:letter landscape;margin:12pt}
 *{box-sizing:border-box}
 body{margin:0;color:#000;font:9pt/1.28 Arial,"Liberation Sans","` + sheetPDFBaseFontFamily + `",sans-serif;column-count:2;column-gap:24pt;column-fill:auto;overflow-wrap:anywhere}
 article+article{break-before:column}
 header,aside,footer,tr{break-inside:avoid}
 .code{width:230pt;margin:2pt auto 0;text-align:center;font:7.5pt/12pt "Courier New",monospace}
 .brand{display:flex;align-items:center;justify-content:space-between;text-align:right;margin-top:10pt;border-bottom:.7pt solid #999;padding-bottom:10pt}
 .logo-wrap{max-width:34%;text-align:left;font-size:12pt;font-weight:bold;padding-left:6pt}
 .contact-wrap{line-height:1.35}
 .brand-logo{width:58pt;max-height:42pt;object-fit:contain;vertical-align:middle}
 .no{font-size:12.5pt;font-weight:bold;margin-top:8pt}
 .date,.tray{font-size:10pt}
 .tray{display:inline-block;border:.7pt solid #999;margin-top:4pt;padding:2pt 10pt;letter-spacing:.3pt}
 .ship{display:grid;grid-template-columns:66pt 1fr;padding:12pt 0 8pt;border-bottom:.9pt dashed #888}
 .ship>div{padding-left:10pt;border-left:.7pt dashed #999;line-height:1.35}
 .method{margin:7pt 0 24pt}
 table{width:100%;table-layout:fixed;border-collapse:collapse;border-bottom:1.1pt solid #000}
 th{text-align:left;border-bottom:2pt solid #000;padding:0 0 4pt;font-weight:bold}
 td{padding:8pt 6pt 9pt 0;vertical-align:top;line-height:1.35}
 td:nth-child(n+3),th:nth-child(n+3){text-align:right;padding-right:0}
 aside{text-align:right;padding-top:5pt;padding-bottom:3pt}
 aside div{line-height:18pt}
 aside div:last-child{margin-top:4pt;line-height:14pt}
 aside span{display:inline-block;width:62pt;text-align:left;padding-left:7pt}
 footer{border-top:1.1pt solid #000;text-align:center;padding:9pt 32pt;line-height:1.4}
 </style></head><body>` + body.String() + `</body></html>`
}

// buildOrdoroConfiguredThermalPackingListHTML renders a 4x6 (100x150mm) thermal
// packing list driven by the account's Ordoro Packing List Profile.
func buildOrdoroConfiguredThermalPackingListHTML(docs []*ordoroLabelDoc) string {
	var body strings.Builder
	for idx, doc := range docs {
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		profile := resolvePackingListProfile(doc)
		companyTitle := firstNonEmptyTrade(strings.TrimSpace(profile.ShipFromAliasName), strings.TrimSpace(profile.Name), doc.ShipFromName, "PACKING LIST")
		customText := firstNonEmptyTrade(strings.TrimSpace(profile.CustomText), doc.ShipFromAddress)
		contactLine := strings.Join(nonEmptyOrdoroParts(profile.Phone, profile.Email, profile.Website), " · ")
		footer := strings.TrimSpace(profile.Footer)
		brandHTML := fmt.Sprintf(`<div class="tpl-company">%s</div>`, html.EscapeString(companyTitle))
		if strings.HasPrefix(doc.LogoDataURL, "data:image/") {
			brandHTML = `<img src="` + html.EscapeString(doc.LogoDataURL) + `" alt="` + html.EscapeString(companyTitle) + `" style="max-width:48pt;max-height:28pt;object-fit:contain;display:block;margin-bottom:2pt">`
		} else if isPLCDirectBranding(doc, profile) {
			brandHTML = `<div style="margin-bottom:2pt">` + plcDirectLogoSVG("44pt") + `</div>`
		}
		refNo := firstNonEmptyTrade(doc.OrdoroOrderNumber, doc.OrderNo)
		barcodeVal := firstNonEmptyTrade(doc.Barcode, refNo)

		var rows strings.Builder
		totalQty := 0.0
		for i, line := range doc.Lines {
			totalQty += line.Quantity
			sku := firstNonEmptyTrade(line.SKU, fmt.Sprintf("ITEM-%d", i+1))
			desc := firstNonEmptyTrade(line.ProductName, line.SKU, "-")
			rows.WriteString(fmt.Sprintf(
				`<tr><td class="t-qty">%s</td><td class="t-sku"><div class="t-sku-code">%s</div><div class="t-sku-desc">%s</div></td></tr>`,
				html.EscapeString(formatLabelQty(line.Quantity, "")),
				html.EscapeString(sku),
				html.EscapeString(desc),
			))
		}

		body.WriteString(fmt.Sprintf(`<section class="tpl-page" style="%s">
  <div class="tpl-head">
    <div class="tpl-brand">
      %s
      %s
      %s
    </div>
    <div class="tpl-badge">PACKING LIST</div>
  </div>`,
			pageBreak,
			brandHTML,
			func() string {
				if customText == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="tpl-sub">%s</div>`, escapeMultiline(customText))
			}(),
			func() string {
				if contactLine == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="tpl-sub">%s</div>`, html.EscapeString(contactLine))
			}(),
		))
		body.WriteString(fmt.Sprintf(`
  <div class="tpl-order-bar">
    <div><strong>Order:</strong> <span class="mono">%s</span></div>
    <div>%s</div>
  </div>
  <div class="tpl-ship">
    <div class="tpl-tag">SHIP TO</div>
    <div class="tpl-ship-name">%s</div>
    <div class="tpl-ship-addr">%s</div>
    %s
  </div>
  <div class="tpl-bc">
    %s
    <div class="tpl-bc-text">%s</div>
  </div>
  <div class="tpl-items">
    <table>
      <thead><tr><th class="t-qty">QTY</th><th>SKU / DESCRIPTION</th></tr></thead>
      <tbody>%s</tbody>
    </table>
  </div>
  <div class="tpl-total">Total: %d line(s) · Qty %s</div>
  %s
</section>`,
			html.EscapeString(refNo),
			html.EscapeString(firstNonEmptyTrade(doc.ShipDate, doc.OrderDate)),
			html.EscapeString(firstNonEmptyTrade(doc.ShipToCompany, doc.ShipToName, doc.CustomerName, "-")),
			escapeMultiline(firstNonEmptyTrade(doc.ShippingAddress, doc.Country)),
			func() string {
				if doc.TrackingNumber == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="tpl-track">%s %s</div>`, html.EscapeString(doc.Carrier), html.EscapeString(doc.TrackingNumber))
			}(),
			encodeCode128BSVG(barcodeVal, 30),
			html.EscapeString(barcodeVal),
			rows.String(),
			len(doc.Lines),
			html.EscapeString(formatLabelQty(totalQty, "")),
			func() string {
				if footer == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="tpl-foot">%s</div>`, escapeMultiline(footer))
			}(),
		))
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>
` + ordoroPDFFontFaceCSS() + `
@page { size: 100mm 150mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #0f172a; font-family: "Helvetica Neue", Arial, "` + sheetPDFBaseFontFamily + `", "Noto Sans CJK SC", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.tpl-page { width: 100mm; height: 150mm; padding: 3.5mm; display: flex; flex-direction: column; overflow: hidden; }
.tpl-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 2mm; border-bottom: 1.5pt solid #000; padding-bottom: 1.8mm; }
.tpl-brand { min-width: 0; flex: 1; }
.tpl-company { font-size: 11pt; font-weight: 900; line-height: 1.15; }
.tpl-sub { font-size: 6.5pt; color: #334155; line-height: 1.28; margin-top: 0.5mm; }
.tpl-badge { background: #000; color: #fff; font-size: 7.2pt; font-weight: 800; padding: 1mm 2mm; white-space: nowrap; letter-spacing: 0.4px; }
.tpl-order-bar { display: flex; justify-content: space-between; font-size: 7.5pt; padding: 1.4mm 0; border-bottom: 0.8pt solid #94a3b8; }
.mono { font-family: "Courier New", Courier, monospace; }
.tpl-ship { padding: 1.8mm 0; border-bottom: 0.8pt solid #94a3b8; }
.tpl-tag { font-size: 6.2pt; font-weight: 800; color: #475569; letter-spacing: 0.6px; }
.tpl-ship-name { font-size: 9pt; font-weight: 800; margin-top: 0.4mm; }
.tpl-ship-addr { font-size: 7.5pt; line-height: 1.3; margin-top: 0.5mm; }
.tpl-track { margin-top: 0.8mm; font-family: "Courier New", Courier, monospace; font-size: 7.2pt; font-weight: 700; }
.tpl-bc { padding: 1.6mm 3mm; text-align: center; border-bottom: 0.8pt solid #94a3b8; }
.tpl-bc-text { font-family: "Courier New", Courier, monospace; font-size: 7.2pt; margin-top: 0.5mm; }
.tpl-items { flex: 1; min-height: 0; overflow: hidden; margin-top: 1.4mm; }
.tpl-items table { width: 100%; border-collapse: collapse; }
.tpl-items th { background: #0f172a; color: #fff; font-size: 6.8pt; padding: 1mm 1.5mm; text-align: left; }
.tpl-items td { border-bottom: 0.5pt solid #cbd5e1; padding: 1.2mm 1.5mm; vertical-align: top; }
.t-qty { width: 11mm; text-align: center !important; font-size: 9pt; font-weight: 900; }
.t-sku-code { font-family: "Courier New", Courier, monospace; font-size: 8pt; font-weight: 800; word-break: break-all; }
.t-sku-desc { font-size: 6.8pt; color: #334155; line-height: 1.22; margin-top: 0.3mm; }
.tpl-total { border-top: 1pt solid #000; padding-top: 1mm; font-size: 7.4pt; font-weight: 800; text-align: right; }
.tpl-foot { margin-top: 1mm; padding-top: 1mm; border-top: 0.5pt dashed #94a3b8; font-size: 6.4pt; line-height: 1.3; text-align: center; color: #334155; }
</style></head><body>` + body.String() + `</body></html>`
}

func buildThermalOrdoroLabelsHTML(docs []*ordoroLabelDoc) string {
	var body strings.Builder
	for idx, doc := range docs {
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		carrier := firstNonEmptyTrade(doc.Carrier, "EXPRESS")
		service := firstNonEmptyTrade(doc.ShippingMethod, "STANDARD SHIPPING")
		refNo := firstNonEmptyTrade(doc.OrdoroOrderNumber, doc.OrderNo)
		trackingCode := strings.TrimSpace(doc.TrackingNumber)
		barcodeValue := firstNonEmptyTrade(trackingCode, doc.Barcode, refNo)
		addressHTML := escapeMultiline(doc.ShippingAddress)
		if addressHTML == "" {
			parts := nonEmptyOrdoroParts(doc.ShipToName, doc.ShipToCompany, doc.Country)
			addressHTML = html.EscapeString(strings.Join(parts, " / "))
		}

		var rows strings.Builder
		totalQty := 0.0
		for i, line := range doc.Lines {
			totalQty += line.Quantity
			sku := cleanLabelPartNumber(firstNonEmptyTrade(line.SKU, line.ProductName, fmt.Sprintf("ITEM-%d", i+1)))
			desc := ""
			if line.ProductName != "" && !strings.EqualFold(line.ProductName, sku) && !hasConditionNoise(line.ProductName) {
				desc = fmt.Sprintf(`<div class="sku-sub">%s</div>`, html.EscapeString(line.ProductName))
			}
			rows.WriteString(fmt.Sprintf(
				`<tr><td class="c-no">%d</td><td class="c-sku"><div class="sku-main">%s</div>%s</td><td class="c-qty">%s</td></tr>`,
				i+1, html.EscapeString(sku), desc, html.EscapeString(formatLabelQty(line.Quantity, "")),
			))
		}

		body.WriteString(fmt.Sprintf(`<section class="label-page" style="%s">
  <div class="top-band">
    <div class="carrier-box">%s</div>
    <div class="service-box">
      <div class="service-title">%s</div>
      <div class="service-sub">ORDER: %s%s</div>
    </div>
  </div>
  <div class="addr-block">
    <div class="section-tag">SHIP TO · 收件信息</div>
    <div class="addr-name">%s</div>
    <div class="addr-text">%s</div>
  </div>
  <div class="barcode-block">
    <div class="barcode-label">%s</div>
    <div class="barcode-wrap">%s</div>
    <div class="barcode-text">%s</div>
  </div>
  <div class="items-block">
    <div class="items-header">
      <span>对应打包产品 · PACKING LIST</span>
      <span>共 %d 项 / %s 件</span>
    </div>
    <table class="items-table">
      <thead><tr><th class="c-no">No.</th><th class="c-sku">Part number / SKU</th><th class="c-qty">QTY</th></tr></thead>
      <tbody>%s</tbody>
    </table>
  </div>
  <div class="foot-bar">
    <span>YaERP · %s</span>
    <span>%s</span>
  </div>
</section>`,
			pageBreak,
			html.EscapeString(carrier),
			html.EscapeString(service),
			html.EscapeString(refNo),
			func() string {
				if doc.OrderNo != "" && doc.OrderNo != refNo {
					return " / " + html.EscapeString(doc.OrderNo)
				}
				return ""
			}(),
			html.EscapeString(firstNonEmptyTrade(doc.ShipToCompany, doc.ShipToName, doc.CustomerName, "-")),
			addressHTML,
			func() string {
				if trackingCode != "" {
					return "TRACKING # · 物流运单条码"
				}
				return "ORDER BARCODE · 订单条码"
			}(),
			encodeCode128BSVG(barcodeValue, 46),
			html.EscapeString(barcodeValue),
			len(doc.Lines),
			html.EscapeString(formatLabelQty(totalQty, "")),
			rows.String(),
			html.EscapeString(firstNonEmptyTrade(doc.OwnerName, "ERP")),
			html.EscapeString(firstNonEmptyTrade(doc.ShipDate, doc.Country, "PACKED")),
		))
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>
` + ordoroPDFFontFaceCSS() + `
@page { size: 100mm 150mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: "` + sheetPDFBaseFontFamily + `", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.label-page { width: 100mm; height: 150mm; padding: 3.5mm; display: flex; flex-direction: column; overflow: hidden; }
.top-band { display: flex; border: 1.5pt solid #000; }
.carrier-box { width: 28mm; background: #000; color: #fff; font-size: 14pt; font-weight: 900; display: flex; align-items: center; justify-content: center; padding: 2mm; letter-spacing: 0.5px; text-align: center; }
.service-box { flex: 1; padding: 1.8mm 2.5mm; min-width: 0; }
.service-title { font-size: 10.5pt; font-weight: 800; text-transform: uppercase; line-height: 1.15; }
.service-sub { font-size: 7.5pt; font-family: monospace; margin-top: 1mm; color: #1e293b; word-break: break-all; }
.addr-block { border: 1.2pt solid #000; border-top: 0; padding: 2.2mm 2.6mm; }
.section-tag { font-size: 6.5pt; font-weight: 700; letter-spacing: 0.5px; color: #334155; }
.addr-name { font-size: 10.5pt; font-weight: 800; margin-top: 0.6mm; line-height: 1.2; }
.addr-text { font-size: 8.2pt; line-height: 1.32; margin-top: 0.8mm; color: #0f172a; }
.barcode-block { border: 1.2pt solid #000; border-top: 0; padding: 2mm 3mm; text-align: center; }
.barcode-label { font-size: 6.5pt; font-weight: 700; letter-spacing: 0.6px; margin-bottom: 1mm; }
.barcode-wrap { width: 100%; max-width: 82mm; margin: 0 auto; }
.barcode-text { font-family: monospace; font-size: 9.5pt; font-weight: 800; letter-spacing: 1px; margin-top: 1mm; }
.items-block { flex: 1; min-height: 0; border: 1.2pt solid #000; border-top: 0; display: flex; flex-direction: column; overflow: hidden; }
.items-header { display: flex; justify-content: space-between; background: #0f172a; color: #fff; padding: 1.2mm 2.2mm; font-size: 7.2pt; font-weight: 700; }
.items-table { width: 100%; border-collapse: collapse; font-size: 7.8pt; }
.items-table th { border-bottom: 1pt solid #000; padding: 1mm 1.5mm; font-weight: 800; background: #f1f5f9; }
.items-table td { border-bottom: 0.6pt solid #cbd5e1; padding: 1.2mm 1.5mm; vertical-align: middle; }
.c-no { width: 9mm; text-align: center; font-weight: 700; }
.c-sku { text-align: left; word-break: break-all; }
.sku-main { font-weight: 800; font-size: 8.4pt; line-height: 1.18; }
.sku-sub { font-size: 6.8pt; color: #334155; line-height: 1.15; margin-top: 0.4mm; }
.c-qty { width: 13mm; text-align: center; font-weight: 900; font-size: 9.5pt; }
.foot-bar { display: flex; justify-content: space-between; font-size: 6.8pt; color: #334155; padding-top: 1.2mm; font-weight: 600; }
</style></head><body>` + body.String() + `</body></html>`
}

func buildA4CombinedOrdoroLabelsHTML(docs []*ordoroLabelDoc) string {
	var body strings.Builder
	for idx, doc := range docs {
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		carrier := firstNonEmptyTrade(doc.Carrier, "EXPRESS")
		service := firstNonEmptyTrade(doc.ShippingMethod, "STANDARD SHIPPING")
		refNo := firstNonEmptyTrade(doc.OrdoroOrderNumber, doc.OrderNo)
		trackingCode := strings.TrimSpace(doc.TrackingNumber)
		barcodeValue := firstNonEmptyTrade(trackingCode, doc.Barcode, refNo)
		countryCustomer := strings.TrimSpace(doc.Country + firstNonEmptyTrade(doc.ShipToName, doc.CustomerName))
		if countryCustomer == "" {
			countryCustomer = firstNonEmptyTrade(doc.CustomerName, refNo)
		}
		addressHTML := escapeMultiline(doc.ShippingAddress)

		var packingRows strings.Builder
		totalQty := 0.0
		for i, line := range doc.Lines {
			totalQty += line.Quantity
			sku := cleanLabelPartNumber(firstNonEmptyTrade(line.SKU, line.ProductName, fmt.Sprintf("ITEM-%d", i+1)))
			secondLine := ""
			if line.ProductName != "" && !strings.EqualFold(line.ProductName, sku) && !hasConditionNoise(line.ProductName) {
				secondLine = fmt.Sprintf(`<div class="box-sub">%s</div>`, html.EscapeString(line.ProductName))
			} else if line.Specification != "" && !hasConditionNoise(line.Specification) {
				secondLine = fmt.Sprintf(`<div class="box-sub">%s</div>`, html.EscapeString(line.Specification))
			}
			packingRows.WriteString(fmt.Sprintf(
				`<tr><td class="col-no">%d</td><td class="col-part"><div class="box-sku">%s</div>%s</td><td class="col-qty">%s</td></tr>`,
				i+1, html.EscapeString(sku), secondLine, html.EscapeString(formatLabelQty(line.Quantity, "")),
			))
		}

		body.WriteString(fmt.Sprintf(`<section class="a4-page" style="%s">
  <div class="card shipping-card">
    <div class="ship-top">
      <div class="ship-carrier">%s</div>
      <div class="ship-meta">
        <div class="ship-service">%s</div>
        <div class="ship-order">Ordoro / ERP 单号：<strong>%s</strong>%s</div>
      </div>
      <div class="ship-date">%s</div>
    </div>
    <div class="ship-grid">
      <div class="ship-addr">
        <div class="micro">SHIP TO · 收件人地址</div>
        <div class="addr-title">%s</div>
        <div class="addr-body">%s</div>
      </div>
      <div class="ship-barcode">
        <div class="micro">%s</div>
        <div class="bc-inner">%s</div>
        <div class="bc-num">%s</div>
      </div>
    </div>
  </div>

  <div class="cut-line"><span>裁剪线 · 下方为外贸标准箱贴 / 装箱核对表</span></div>

  <table class="box-table">
    <tbody>
      <tr class="box-banner-row">
        <td class="box-country-label">国家：</td>
        <td class="box-country-value" colspan="2">%s</td>
      </tr>
      <tr class="box-head-row">
        <th class="col-no">No.</th>
        <th class="col-part">Part number</th>
        <th class="col-qty">QTY</th>
      </tr>
      %s
    </tbody>
  </table>

  <div class="a4-footer">
    <span>订单号：%s · 业务员：%s</span>
    <span>合计：%d 个型号 / %s 件</span>
  </div>
</section>`,
			pageBreak,
			html.EscapeString(carrier),
			html.EscapeString(service),
			html.EscapeString(refNo),
			func() string {
				if doc.OrderNo != "" && doc.OrderNo != refNo {
					return "（" + html.EscapeString(doc.OrderNo) + "）"
				}
				return ""
			}(),
			html.EscapeString(firstNonEmptyTrade(doc.ShipDate, "待发货")),
			html.EscapeString(firstNonEmptyTrade(doc.ShipToCompany, doc.ShipToName, doc.CustomerName, "-")),
			addressHTML,
			func() string {
				if trackingCode != "" {
					return "TRACKING BARCODE · 运单条码"
				}
				return "ORDER BARCODE · 订单条码"
			}(),
			encodeCode128BSVG(barcodeValue, 54),
			html.EscapeString(barcodeValue),
			html.EscapeString(countryCustomer),
			packingRows.String(),
			html.EscapeString(firstNonEmptyTrade(doc.OrderNo, refNo)),
			html.EscapeString(firstNonEmptyTrade(doc.OwnerName, "-")),
			len(doc.Lines),
			html.EscapeString(formatLabelQty(totalQty, "")),
		))
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>
` + ordoroPDFFontFaceCSS() + `
@page { size: A4 portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: "` + sheetPDFBaseFontFamily + `", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.a4-page { width: 210mm; min-height: 297mm; padding: 12mm 14mm; display: flex; flex-direction: column; gap: 8mm; }
.shipping-card { border: 1.5pt solid #000; }
.ship-top { display: flex; align-items: stretch; border-bottom: 1.2pt solid #000; }
.ship-carrier { width: 40mm; background: #000; color: #fff; font-size: 18pt; font-weight: 900; display: flex; align-items: center; justify-content: center; padding: 3mm; }
.ship-meta { flex: 1; padding: 3mm 4mm; }
.ship-service { font-size: 12pt; font-weight: 800; }
.ship-order { font-size: 9pt; margin-top: 1.2mm; color: #1e293b; }
.ship-date { padding: 3mm 4mm; font-size: 9pt; font-weight: 700; display: flex; align-items: center; border-left: 1pt solid #000; }
.ship-grid { display: flex; }
.ship-addr { flex: 1.15; padding: 4mm; border-right: 1pt solid #000; }
.ship-barcode { flex: 0.85; padding: 4mm; display: flex; flex-direction: column; justify-content: center; align-items: center; }
.micro { font-size: 7.5pt; font-weight: 700; color: #475569; letter-spacing: 0.5px; margin-bottom: 1.5mm; }
.addr-title { font-size: 11.5pt; font-weight: 800; margin-bottom: 1.5mm; }
.addr-body { font-size: 9.5pt; line-height: 1.45; }
.bc-inner { width: 100%; max-width: 72mm; }
.bc-num { font-family: monospace; font-size: 10.5pt; font-weight: 800; margin-top: 1.5mm; letter-spacing: 1px; }
.cut-line { border-top: 1pt dashed #64748b; text-align: center; margin: 2mm 0; position: relative; }
.cut-line span { position: relative; top: -3mm; background: #fff; padding: 0 4mm; font-size: 8.5pt; color: #475569; }
.box-table { width: 100%; border-collapse: collapse; border: 1.6pt solid #000; }
.box-table th, .box-table td { border: 1.2pt solid #000; text-align: center; vertical-align: middle; }
.box-banner-row td { padding: 6mm 4mm; }
.box-country-label { width: 17%; font-family: "Noto Serif CJK SC", "SimSun", "Songti SC", "` + sheetPDFBaseFontFamily + `", Georgia, serif; font-size: 16pt; font-weight: 500; }
.box-country-value { font-family: "Noto Serif CJK SC", "SimSun", "Songti SC", "` + sheetPDFBaseFontFamily + `", Georgia, serif; font-size: 32pt; font-weight: 500; letter-spacing: 1px; }
.box-head-row th { padding: 4mm 3mm; font-size: 14pt; font-weight: 800; }
.box-table tbody tr:not(.box-banner-row):not(.box-head-row) td { padding: 4.5mm 3mm; }
.col-no { width: 17%; font-size: 13.5pt; font-weight: 600; }
.col-part { width: 65%; }
.col-qty { width: 18%; font-size: 14pt; font-weight: 700; }
.box-sku { font-size: 14pt; font-weight: 700; line-height: 1.3; word-break: break-word; }
.box-sub { font-size: 12pt; font-weight: 600; line-height: 1.3; margin-top: 1mm; }
.a4-footer { margin-top: auto; display: flex; justify-content: space-between; font-size: 8.5pt; color: #475569; border-top: 0.6pt solid #cbd5e1; padding-top: 2.5mm; }
</style></head><body>` + body.String() + `</body></html>`
}
