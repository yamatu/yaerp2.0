package service

import (
	"fmt"
	"html"
	"strings"
)

// ordoroLabelDoc carries everything needed to render Ordoro configured packing
// lists (Full Page / 4x6 Thermal) and smart shipping + product label PDFs.
type ordoroLabelDoc struct {
	OrderNo           string
	OrdoroOrderNumber string
	CartOrderID       string
	CustomerName      string
	OwnerName         string
	Country           string
	OrderDate         string
	ShipToName        string
	ShipToCompany     string
	ShipToPhone       string
	ShippingAddress   string
	BillingAddress    string
	ShipFromName      string
	ShipFromAddress   string
	Carrier           string
	ShippingMethod    string
	TrackingNumber    string
	ShipDate          string
	Barcode           string
	CustomerNotes     string
	Notes             string
	Profile           *ordoroPackingList
	LogoDataURL       string
	Lines             []ordoroLabelLine
}

type ordoroLabelLine struct {
	SKU           string
	ProductName   string
	Specification string
	Details       string
	UPC           string
	Quantity      float64
	Unit          string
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
		layout = sheetPDFLayout{CSSPageSize: "letter portrait", PageWidthMM: 215.9, MarginMM: 0, Scale: 1}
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

// buildOrdoroConfiguredPackingListHTML renders a faithful, clean full-page
// packing list directly driven by the account's Ordoro Packing List Profile
// (company name/logo, custom_text address, phone, email, website, footer) +
// live Ordoro order, barcode, shipping/billing address, and product lines.
func buildOrdoroConfiguredPackingListHTML(docs []*ordoroLabelDoc) string {
	var body strings.Builder
	for idx, doc := range docs {
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		profile := doc.Profile
		companyTitle := ""
		customText := ""
		phone := ""
		email := ""
		website := ""
		footer := ""
		notesLabel := "Customer Notes"
		if profile != nil {
			companyTitle = firstNonEmptyTrade(strings.TrimSpace(profile.ShipFromAliasName), strings.TrimSpace(profile.Name))
			customText = strings.TrimSpace(profile.CustomText)
			phone = strings.TrimSpace(profile.Phone)
			email = strings.TrimSpace(profile.Email)
			website = strings.TrimSpace(profile.Website)
			footer = strings.TrimSpace(profile.Footer)
			if lbl := strings.TrimSpace(profile.CustomerNotesLabel); lbl != "" {
				notesLabel = lbl
			}
		}
		if companyTitle == "" {
			companyTitle = firstNonEmptyTrade(doc.ShipFromName, "PACKING LIST")
		}
		if customText == "" {
			customText = doc.ShipFromAddress
		}
		refNo := firstNonEmptyTrade(doc.OrdoroOrderNumber, doc.OrderNo)
		barcodeVal := firstNonEmptyTrade(doc.Barcode, refNo)

		var contactBits []string
		if phone != "" {
			contactBits = append(contactBits, "Phone: "+html.EscapeString(phone))
		}
		if email != "" {
			contactBits = append(contactBits, "Email: "+html.EscapeString(email))
		}
		if website != "" {
			contactBits = append(contactBits, html.EscapeString(website))
		}

		logoHTML := ""
		if strings.HasPrefix(doc.LogoDataURL, "data:image/") {
			logoHTML = fmt.Sprintf(`<img src="%s" alt="Logo" class="company-logo" />`, html.EscapeString(doc.LogoDataURL))
		}

		shipToLines := make([]string, 0, 6)
		if strings.TrimSpace(doc.ShipToCompany) != "" {
			shipToLines = append(shipToLines, fmt.Sprintf(`<div class="addr-strong">%s</div>`, html.EscapeString(doc.ShipToCompany)))
		}
		if strings.TrimSpace(doc.ShipToName) != "" && !strings.EqualFold(doc.ShipToName, doc.ShipToCompany) {
			shipToLines = append(shipToLines, fmt.Sprintf(`<div class="addr-name">%s</div>`, html.EscapeString(doc.ShipToName)))
		}
		if strings.TrimSpace(doc.ShippingAddress) != "" {
			shipToLines = append(shipToLines, fmt.Sprintf(`<div class="addr-lines">%s</div>`, escapeMultiline(doc.ShippingAddress)))
		} else {
			fallback := strings.Join(nonEmptyOrdoroParts(doc.CustomerName, doc.Country), " / ")
			if fallback != "" {
				shipToLines = append(shipToLines, fmt.Sprintf(`<div class="addr-lines">%s</div>`, html.EscapeString(fallback)))
			}
		}
		if strings.TrimSpace(doc.ShipToPhone) != "" && !strings.Contains(doc.ShippingAddress, doc.ShipToPhone) {
			shipToLines = append(shipToLines, fmt.Sprintf(`<div class="addr-phone">Tel: %s</div>`, html.EscapeString(doc.ShipToPhone)))
		}

		var rows strings.Builder
		totalQty := 0.0
		for i, line := range doc.Lines {
			totalQty += line.Quantity
			sku := firstNonEmptyTrade(line.SKU, fmt.Sprintf("ITEM-%d", i+1))
			desc := firstNonEmptyTrade(line.ProductName, line.SKU, "-")
			extra := make([]string, 0, 2)
			if strings.TrimSpace(line.Details) != "" {
				extra = append(extra, html.EscapeString(line.Details))
			}
			if strings.TrimSpace(line.Specification) != "" && !strings.Contains(desc, line.Specification) {
				extra = append(extra, html.EscapeString(line.Specification))
			}
			if strings.TrimSpace(line.UPC) != "" {
				extra = append(extra, "UPC: "+html.EscapeString(line.UPC))
			}
			extraHTML := ""
			if len(extra) > 0 {
				extraHTML = fmt.Sprintf(`<div class="item-extra">%s</div>`, strings.Join(extra, " · "))
			}
			rows.WriteString(fmt.Sprintf(
				`<tr><td class="col-qty">%s</td><td class="col-sku">%s</td><td class="col-desc"><div class="item-name">%s</div>%s</td></tr>`,
				html.EscapeString(formatLabelQty(line.Quantity, "")),
				html.EscapeString(sku),
				html.EscapeString(desc),
				extraHTML,
			))
		}

		trackingBlock := ""
		if strings.TrimSpace(doc.TrackingNumber) != "" {
			trackingBlock = fmt.Sprintf(
				`<div class="meta-row"><span class="meta-k">Tracking #:</span><span class="meta-v mono">%s</span></div>`,
				html.EscapeString(doc.TrackingNumber),
			)
		}
		cartRow := ""
		if strings.TrimSpace(doc.CartOrderID) != "" && doc.CartOrderID != refNo {
			cartRow = fmt.Sprintf(
				`<div class="meta-row"><span class="meta-k">Channel Order:</span><span class="meta-v mono">%s</span></div>`,
				html.EscapeString(doc.CartOrderID),
			)
		}
		billBlock := ""
		if strings.TrimSpace(doc.BillingAddress) != "" {
			billBlock = fmt.Sprintf(
				`<div class="addr-col"><div class="box-title">BILL TO</div><div class="addr-lines">%s</div></div>`,
				escapeMultiline(doc.BillingAddress),
			)
		} else {
			shipMeta := make([]string, 0, 4)
			if doc.Carrier != "" {
				shipMeta = append(shipMeta, fmt.Sprintf(`<div class="meta-row"><span class="meta-k">Carrier:</span><span class="meta-v">%s</span></div>`, html.EscapeString(doc.Carrier)))
			}
			if doc.ShippingMethod != "" {
				shipMeta = append(shipMeta, fmt.Sprintf(`<div class="meta-row"><span class="meta-k">Ship Method:</span><span class="meta-v">%s</span></div>`, html.EscapeString(doc.ShippingMethod)))
			}
			if trackingBlock != "" {
				shipMeta = append(shipMeta, trackingBlock)
			}
			if doc.ShipDate != "" {
				shipMeta = append(shipMeta, fmt.Sprintf(`<div class="meta-row"><span class="meta-k">Ship Date:</span><span class="meta-v">%s</span></div>`, html.EscapeString(doc.ShipDate)))
			}
			if len(shipMeta) == 0 {
				shipMeta = append(shipMeta, `<div class="addr-muted">Standard Fulfillment</div>`)
			}
			billBlock = fmt.Sprintf(`<div class="addr-col"><div class="box-title">SHIPPING DETAILS</div>%s</div>`, strings.Join(shipMeta, ""))
		}

		notesBlock := ""
		if strings.TrimSpace(doc.CustomerNotes) != "" {
			notesBlock = fmt.Sprintf(
				`<div class="notes-box"><div class="notes-title">%s</div><div class="notes-body">%s</div></div>`,
				html.EscapeString(notesLabel),
				escapeMultiline(doc.CustomerNotes),
			)
		}

		footerBlock := ""
		if footer != "" {
			footerBlock = fmt.Sprintf(`<footer class="pl-footer">%s</footer>`, escapeMultiline(footer))
		}

		body.WriteString(fmt.Sprintf(`<section class="pl-page" style="%s">
  <header class="pl-header">
    <div class="brand-col">
      %s
      <div class="company-name">%s</div>
      %s
      %s
    </div>
    <div class="title-col">
      <div class="doc-title">PACKING LIST</div>
      <div class="order-meta">
        <div class="meta-row"><span class="meta-k">Order #:</span><span class="meta-v mono strong">%s</span></div>
        %s
        %s
        %s
      </div>
      <div class="header-barcode">
        %s
        <div class="barcode-caption">%s</div>
      </div>
    </div>
  </header>

  <div class="addr-grid">
    <div class="addr-col">
      <div class="box-title">SHIP TO</div>
      %s
    </div>
    %s
  </div>

  <table class="pl-table">
    <thead>
      <tr>
        <th class="col-qty">QTY</th>
        <th class="col-sku">SKU</th>
        <th class="col-desc">ITEM / DESCRIPTION</th>
      </tr>
    </thead>
    <tbody>%s</tbody>
    <tfoot>
      <tr>
        <td class="col-qty total-cell">%s</td>
        <td colspan="2" class="total-label">Total Items: %d line(s) · Total Quantity: %s</td>
      </tr>
    </tfoot>
  </table>

  %s
  %s
</section>`,
			pageBreak,
			logoHTML,
			html.EscapeString(companyTitle),
			func() string {
				if customText == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="company-addr">%s</div>`, escapeMultiline(customText))
			}(),
			func() string {
				if len(contactBits) == 0 {
					return ""
				}
				return fmt.Sprintf(`<div class="company-contact">%s</div>`, strings.Join(contactBits, "<br/>"))
			}(),
			html.EscapeString(refNo),
			cartRow,
			func() string {
				if doc.OrderDate == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="meta-row"><span class="meta-k">Order Date:</span><span class="meta-v">%s</span></div>`, html.EscapeString(doc.OrderDate))
			}(),
			func() string {
				if doc.ShipDate == "" {
					return ""
				}
				return fmt.Sprintf(`<div class="meta-row"><span class="meta-k">Ship Date:</span><span class="meta-v">%s</span></div>`, html.EscapeString(doc.ShipDate))
			}(),
			encodeCode128BSVG(barcodeVal, 38),
			html.EscapeString(barcodeVal),
			strings.Join(shipToLines, ""),
			billBlock,
			rows.String(),
			html.EscapeString(formatLabelQty(totalQty, "")),
			len(doc.Lines),
			html.EscapeString(formatLabelQty(totalQty, "")),
			notesBlock,
			footerBlock,
		))
	}

	return `<!doctype html><html><head><meta charset="utf-8"><style>
` + ordoroPDFFontFaceCSS() + `
@page { size: letter portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #111827; font-family: "Helvetica Neue", Arial, "` + sheetPDFBaseFontFamily + `", "Noto Sans CJK SC", "Noto Sans SC", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pl-page { width: 215.9mm; min-height: 279.4mm; padding: 14mm 15mm 13mm; display: flex; flex-direction: column; }
.pl-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm; border-bottom: 2pt solid #111827; padding-bottom: 5mm; }
.brand-col { flex: 1; min-width: 0; }
.company-logo { max-width: 58mm; max-height: 20mm; object-fit: contain; margin-bottom: 2.5mm; display: block; }
.company-name { font-size: 18pt; font-weight: 800; color: #0f172a; letter-spacing: 0.3px; line-height: 1.15; }
.company-addr { margin-top: 2mm; font-size: 9.5pt; line-height: 1.42; color: #334155; }
.company-contact { margin-top: 1.8mm; font-size: 9pt; line-height: 1.45; color: #475569; }
.title-col { width: 76mm; text-align: right; }
.doc-title { font-size: 19pt; font-weight: 900; letter-spacing: 1px; color: #0f172a; line-height: 1.1; }
.order-meta { margin-top: 2.5mm; font-size: 9pt; line-height: 1.48; }
.meta-row { display: flex; justify-content: space-between; gap: 3mm; }
.meta-k { color: #64748b; font-weight: 600; white-space: nowrap; }
.meta-v { color: #0f172a; text-align: right; word-break: break-word; }
.meta-v.strong { font-weight: 800; font-size: 10pt; }
.mono { font-family: "Courier New", Courier, monospace; }
.header-barcode { margin-top: 3mm; padding-top: 2mm; border-top: 0.6pt solid #cbd5e1; }
.barcode-caption { font-family: "Courier New", Courier, monospace; font-size: 8pt; text-align: center; color: #334155; margin-top: 0.8mm; letter-spacing: 0.6px; }
.addr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; margin-top: 6mm; }
.addr-col { border: 0.9pt solid #cbd5e1; border-radius: 2mm; padding: 3.5mm 4mm; background: #f8fafc; }
.box-title { font-size: 8pt; font-weight: 800; letter-spacing: 0.8px; color: #475569; border-bottom: 0.6pt solid #e2e8f0; padding-bottom: 1.4mm; margin-bottom: 2mm; }
.addr-strong { font-size: 10.5pt; font-weight: 800; color: #0f172a; line-height: 1.3; }
.addr-name { font-size: 9.8pt; font-weight: 700; color: #1e293b; margin-top: 0.6mm; }
.addr-lines { font-size: 9.3pt; line-height: 1.45; color: #1e293b; margin-top: 1mm; }
.addr-phone { font-size: 8.8pt; color: #475569; margin-top: 1.2mm; }
.addr-muted { font-size: 9pt; color: #64748b; }
.addr-col .meta-row { display: flex; justify-content: space-between; align-items: baseline; gap: 3mm; font-size: 9.3pt; line-height: 1.55; }
.addr-col .meta-v { font-size: 9.3pt; font-weight: 600; }
.pl-table { width: 100%; border-collapse: collapse; margin-top: 6.5mm; border: 1pt solid #1e293b; }
.pl-table thead th { background: #0f172a; color: #fff; font-size: 9pt; font-weight: 700; letter-spacing: 0.5px; padding: 2.6mm 3mm; text-align: left; }
.pl-table tbody td { border-top: 0.7pt solid #cbd5e1; padding: 3mm; vertical-align: middle; font-size: 9.5pt; }
.pl-table tbody tr:nth-child(even) td { background: #f8fafc; }
.pl-table tfoot td { border-top: 1.2pt solid #1e293b; background: #f1f5f9; padding: 2.5mm 3mm; font-size: 9pt; font-weight: 700; }
.col-qty { width: 18mm; text-align: center !important; font-weight: 800; font-size: 11pt !important; }
.col-sku { width: 46mm; font-family: "Courier New", Courier, monospace; font-weight: 700; word-break: break-all; }
.col-desc { text-align: left; }
.item-name { font-weight: 600; color: #0f172a; line-height: 1.38; }
.item-extra { margin-top: 1mm; font-size: 8.3pt; color: #475569; }
.total-cell { font-size: 11pt !important; color: #0f172a; }
.total-label { text-align: right; color: #334155; }
.notes-box { margin-top: 5mm; border: 0.8pt solid #cbd5e1; border-radius: 2mm; padding: 3mm 4mm; background: #fffbeb; }
.notes-title { font-size: 8.2pt; font-weight: 800; text-transform: uppercase; color: #92400e; margin-bottom: 1mm; }
.notes-body { font-size: 9.2pt; line-height: 1.45; color: #1e293b; }
.pl-footer { margin-top: auto; padding-top: 5mm; border-top: 1pt solid #cbd5e1; text-align: center; font-size: 9.2pt; line-height: 1.5; color: #334155; }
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
		profile := doc.Profile
		companyTitle := ""
		customText := ""
		contactLine := ""
		footer := ""
		if profile != nil {
			companyTitle = firstNonEmptyTrade(strings.TrimSpace(profile.ShipFromAliasName), strings.TrimSpace(profile.Name))
			customText = strings.TrimSpace(profile.CustomText)
			contactLine = strings.Join(nonEmptyOrdoroParts(profile.Phone, profile.Email, profile.Website), " · ")
			footer = strings.TrimSpace(profile.Footer)
		}
		if companyTitle == "" {
			companyTitle = firstNonEmptyTrade(doc.ShipFromName, "PACKING LIST")
		}
		if customText == "" {
			customText = doc.ShipFromAddress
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
      <div class="tpl-company">%s</div>
      %s
      %s
    </div>
    <div class="tpl-badge">PACKING LIST</div>
  </div>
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
			pageBreak,
			html.EscapeString(companyTitle),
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

	return `<!doctype html><html><head><meta charset="utf-8"><style>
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
			sku := firstNonEmptyTrade(line.SKU, line.ProductName, fmt.Sprintf("ITEM-%d", i+1))
			desc := ""
			if line.ProductName != "" && !strings.EqualFold(line.ProductName, sku) {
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

	return `<!doctype html><html><head><meta charset="utf-8"><style>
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
			sku := firstNonEmptyTrade(line.SKU, line.ProductName, fmt.Sprintf("ITEM-%d", i+1))
			secondLine := ""
			if line.ProductName != "" && !strings.EqualFold(line.ProductName, sku) {
				secondLine = fmt.Sprintf(`<div class="box-sub">%s</div>`, html.EscapeString(line.ProductName))
			} else if line.Specification != "" {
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

	return `<!doctype html><html><head><meta charset="utf-8"><style>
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
