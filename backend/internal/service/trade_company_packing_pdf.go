package service

import (
	"fmt"
	"html"
	"strings"
	"time"

	"yaerp/internal/model"
)

type companyPackingDoc struct {
	OrderNo            string
	ReferenceNo        string
	Title              string
	OwnerName          string
	OrderDate          string
	TrayNo             int
	Currency           string
	ShipToName         string
	ShipToCompany      string
	ShipToPhone        string
	ShipToEmail        string
	ShippingAddress    string
	DestinationCountry string
	ShippingMethod     string
	Carrier            string
	TrackingNumber     string
	Notes              string
	Subtotal           float64
	Shipping           float64
	TotalAmount        float64
	TotalBoxes         int
	TotalWeightKG      float64
	Profile            model.TradeCompanyPackingListProfile
	LogoDataURL        string
	Lines              []companyPackingLine
	Cartons            []companyPackingCarton
}

type companyPackingLine struct {
	LineNo        int
	SKU           string
	Description   string
	Quantity      float64
	Unit          string
	UnitPrice     float64
	LineTotal     float64
	GrossWeightKG float64
	HSCode        string
}

type companyPackingCarton struct {
	GroupNo  int
	Copies   int
	LengthCM float64
	WidthCM  float64
	HeightCM float64
	WeightKG float64
	Summary  string
	Notes    string
}

func formatPackingMoney(currency string, amount float64) string {
	symbol := "$"
	switch strings.ToUpper(strings.TrimSpace(currency)) {
	case "CNY", "RMB":
		symbol = "¥"
	case "EUR":
		symbol = "€"
	case "GBP":
		symbol = "£"
	case "USD", "":
		symbol = "$"
	default:
		symbol = strings.ToUpper(strings.TrimSpace(currency)) + " "
	}
	return fmt.Sprintf("%s%.2f", symbol, amount)
}

func formatPackingDate(isoDate string) string {
	if t, err := time.Parse("2006-01-02", strings.TrimSpace(isoDate)); err == nil {
		return t.Format("Jan 2, 2006")
	}
	return strings.TrimSpace(isoDate)
}

func companyBrandBadgeHTML(d *companyPackingDoc, maxWidth, maxHeight string) string {
	esc := html.EscapeString
	name := firstNonEmptyTrade(d.Profile.CompanyName, "PACKING LIST")
	if strings.HasPrefix(d.LogoDataURL, "data:image/") {
		return fmt.Sprintf(
			`<img class="brand-logo" src="%s" alt="%s" style="max-width:%s;max-height:%s;object-fit:contain;display:block"/>`,
			esc(d.LogoDataURL), esc(name), maxWidth, maxHeight,
		)
	}
	accent := firstNonEmptyTrade(d.Profile.AccentColor, "#0F172A")
	sub := ""
	if d.Profile.CompanySubtitle != "" {
		sub = fmt.Sprintf(`<div class="brand-sub">%s</div>`, esc(d.Profile.CompanySubtitle))
	}
	return fmt.Sprintf(
		`<div class="brand-wordmark" style="border-left:3.5pt solid %s;padding-left:6pt"><div class="brand-name" style="color:%s">%s</div>%s</div>`,
		esc(accent), esc(accent), esc(name), sub,
	)
}

func renderCompanyPackingListPDF(docs []*companyPackingDoc, layout string) ([]byte, error) {
	if len(docs) == 0 {
		return nil, fmt.Errorf("没有可生成的公司装箱单数据")
	}
	switch normalizeCompanyPackingLayout(layout) {
	case model.CompanyPackingLayoutA4Standard:
		return renderSheetPDFWithChromium(
			buildCompanyPackingA4HTML(docs),
			sheetPDFLayout{CSSPageSize: "A4 portrait", PageWidthMM: 210, MarginMM: 0, Scale: 1},
		)
	case model.CompanyPackingLayoutThermal4x6:
		return renderSheetPDFWithChromium(
			buildCompanyPackingThermalHTML(docs),
			sheetPDFLayout{CSSPageSize: "100mm 150mm", PageWidthMM: 100, MarginMM: 0, Scale: 1},
		)
	default:
		return renderSheetPDFWithChromium(
			buildCompanyPackingLetter2UpHTML(docs),
			sheetPDFLayout{CSSPageSize: "letter landscape", PageWidthMM: 279.4, MarginMM: 0, Scale: 1},
		)
	}
}

// buildCompanyPackingLetter2UpHTML renders an Ordoro-style Letter landscape
// 2-column packing list fully branded for the company.
func buildCompanyPackingLetter2UpHTML(docs []*companyPackingDoc) string {
	esc := html.EscapeString
	accent := "#0F172A"
	if len(docs) > 0 && docs[0].Profile.AccentColor != "" {
		accent = docs[0].Profile.AccentColor
	}

	var body strings.Builder
	for _, d := range docs {
		p := d.Profile
		code := firstNonEmptyTrade(d.OrderNo, d.ReferenceNo)
		contact := strings.Join(nonEmptyOrdoroParts(p.ShipFromAddress, p.Email, p.Phone), "\n")
		recipient := formatTradePartyPair(d.ShipToName, d.ShipToCompany, " - ")
		shipToLines := strings.Join(nonEmptyOrdoroParts(recipient, d.ShippingAddress), "\n")
		if shipToLines == "" {
			shipToLines = "-"
		}

		body.WriteString("<article><header>")
		if p.ShowBarcode {
			fmt.Fprintf(&body, `<div class="code">%s<div>%s</div></div>`, encodeCode128BSVG(code, 40), esc(code))
		}
		if p.ShowShipFrom {
			websiteHTML := ""
			if p.Website != "" {
				websiteHTML = `<br><b>` + esc(p.Website) + `</b>`
			}
			fmt.Fprintf(&body, `<div class="brand"><div class="logo-wrap">%s</div><div class="contact-wrap">%s%s</div></div>`,
				companyBrandBadgeHTML(d, "110pt", "40pt"),
				escapeMultiline(contact),
				websiteHTML,
			)
		}
		if p.HeaderNote != "" {
			fmt.Fprintf(&body, `<div class="header-note">%s</div>`, escapeMultiline(p.HeaderNote))
		}
		fmt.Fprintf(&body, `<div class="title-row"><div class="no">%s</div><div class="doc-badge">%s</div></div>`,
			esc(d.OrderNo), esc(firstNonEmptyTrade(p.DocumentTitle, "PACKING LIST")),
		)
		fmt.Fprintf(&body, `<div><b class="date">Order Date:</b> <span class="date">%s</span></div>`, esc(formatPackingDate(d.OrderDate)))
		if p.ShowTrayNumber {
			fmt.Fprintf(&body, `<div><b class="tray">TRAY #%d</b></div>`, d.TrayNo)
		}
		if p.ShowShipTo {
			fmt.Fprintf(&body, `<div class="ship"><b>SHIP TO:</b><div>%s`, escapeMultiline(shipToLines))
			if d.ShipToPhone != "" {
				fmt.Fprintf(&body, `<br><b>P:</b> %s`, esc(d.ShipToPhone))
			}
			if d.ShipToEmail != "" {
				fmt.Fprintf(&body, `<br><b>E:</b> %s`, esc(d.ShipToEmail))
			}
			body.WriteString(`</div></div>`)
		}
		if p.ShowShippingMethod {
			trackHTML := ""
			if d.TrackingNumber != "" {
				trackHTML = fmt.Sprintf(` &nbsp;·&nbsp; <b>Tracking:</b> <span class="mono">%s</span>`, esc(d.TrackingNumber))
			}
			fmt.Fprintf(&body, `<div class="method"><b>Shipping:</b> %s%s</div>`, esc(d.ShippingMethod), trackHTML)
		}
		body.WriteString("</header>")

		// Items table
		body.WriteString(`<table><thead><tr>`)
		body.WriteString(`<th class="col-sku">SKU</th>`)
		if p.ShowItemDescription {
			body.WriteString(`<th class="col-desc">Description</th>`)
		}
		if p.ShowPrices {
			body.WriteString(`<th class="col-num">Price</th>`)
		}
		body.WriteString(`<th class="col-qty">Qty</th></tr></thead><tbody>`)

		totalQty := 0.0
		for _, line := range d.Lines {
			totalQty += line.Quantity
			qtyText := formatLabelQty(line.Quantity, "")
			if p.ShowUnit && line.Unit != "" {
				qtyText = formatLabelQty(line.Quantity, line.Unit)
			}
			fmt.Fprintf(&body, `<tr><td class="col-sku"><b>%s</b></td>`, esc(line.SKU))
			if p.ShowItemDescription {
				fmt.Fprintf(&body, `<td class="col-desc">%s</td>`, escapeMultiline(firstNonEmptyTrade(line.Description, "-")))
			}
			if p.ShowPrices {
				fmt.Fprintf(&body, `<td class="col-num">%s</td>`, esc(formatPackingMoney(d.Currency, line.UnitPrice)))
			}
			fmt.Fprintf(&body, `<td class="col-qty"><b>%s</b></td></tr>`, esc(qtyText))
		}
		body.WriteString(`</tbody></table>`)

		// Totals / Summary
		fmt.Fprintf(&body, `<div class="qty-summary"><span>Items: <b>%d</b></span><span>Total Qty: <b>%s</b></span>`,
			len(d.Lines), esc(formatLabelQty(totalQty, "")),
		)
		if p.ShowCartonSummary && (d.TotalBoxes > 0 || d.TotalWeightKG > 0) {
			if d.TotalBoxes > 0 {
				fmt.Fprintf(&body, `<span>Cartons: <b>%d</b></span>`, d.TotalBoxes)
			}
			if d.TotalWeightKG > 0 {
				fmt.Fprintf(&body, `<span>G.W.: <b>%.2f kg</b></span>`, d.TotalWeightKG)
			}
		}
		body.WriteString(`</div>`)

		if p.ShowCartonSummary && len(d.Cartons) > 0 {
			body.WriteString(`<div class="carton-box"><div class="carton-title">Carton Breakdown</div>`)
			for _, c := range d.Cartons {
				dims := ""
				if c.LengthCM > 0 && c.WidthCM > 0 && c.HeightCM > 0 {
					dims = fmt.Sprintf("%.0f×%.0f×%.0fcm", c.LengthCM, c.WidthCM, c.HeightCM)
				}
				wt := ""
				if c.WeightKG > 0 {
					wt = fmt.Sprintf("%.2fkg", c.WeightKG)
				}
				meta := strings.Join(nonEmptyOrdoroParts(fmt.Sprintf("Box #%d ×%d", c.GroupNo, c.Copies), dims, wt), " · ")
				fmt.Fprintf(&body, `<div class="carton-row"><b>%s</b>%s</div>`, esc(meta), func() string {
					if c.Summary == "" {
						return ""
					}
					return " — " + esc(c.Summary)
				}())
			}
			body.WriteString(`</div>`)
		}

		if p.ShowPrices {
			body.WriteString(`<aside>`)
			fmt.Fprintf(&body, `<div><b>Subtotal:</b><span>%s</span></div>`, esc(formatPackingMoney(d.Currency, d.Subtotal)))
			if d.Shipping > 0 {
				fmt.Fprintf(&body, `<div><b>Shipping:</b><span>%s</span></div>`, esc(formatPackingMoney(d.Currency, d.Shipping)))
			}
			fmt.Fprintf(&body, `<div class="grand-total"><b>TOTAL:</b><span>%s</span></div>`, esc(formatPackingMoney(d.Currency, d.TotalAmount)))
			body.WriteString(`</aside>`)
		}

		if p.ShowOrderNotes && d.Notes != "" {
			fmt.Fprintf(&body, `<p class="notes"><b>%s:</b> %s</p>`, esc(firstNonEmptyTrade(p.NotesLabel, "Notes")), escapeMultiline(d.Notes))
		}
		if p.FooterText != "" {
			fmt.Fprintf(&body, `<footer>%s</footer>`, escapeMultiline(p.FooterText))
		}
		body.WriteString("</article>")
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>` + ordoroPDFFontFaceCSS() + `
@page{size:letter landscape;margin:12pt}
*{box-sizing:border-box}
body{margin:0;color:#0f172a;font:9pt/1.32 Arial,"Liberation Sans","` + sheetPDFBaseFontFamily + `",sans-serif;column-count:2;column-gap:24pt;column-fill:auto;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
article+article{break-before:column}
header,aside,footer,tr,.carton-box{break-inside:avoid}
.code{width:230pt;margin:2pt auto 0;text-align:center;font:7.5pt/12pt "Courier New",monospace}
.brand{display:flex;align-items:center;justify-content:space-between;gap:10pt;text-align:right;margin-top:8pt;border-bottom:1.2pt solid ` + esc(accent) + `;padding-bottom:8pt}
.logo-wrap{max-width:52%;text-align:left}
.brand-name{font-size:12pt;font-weight:800;line-height:1.18}
.brand-sub{font-size:7.5pt;color:#475569;margin-top:1.5pt}
.contact-wrap{font-size:8pt;line-height:1.38;color:#334155}
.header-note{margin-top:5pt;padding:3pt 6pt;background:#f8fafc;border-left:2pt solid ` + esc(accent) + `;font-size:7.8pt;color:#334155}
.title-row{display:flex;align-items:baseline;justify-content:space-between;gap:8pt;margin-top:8pt}
.no{font-size:13pt;font-weight:800;color:#0f172a}
.doc-badge{font-size:8pt;font-weight:800;letter-spacing:.7pt;text-transform:uppercase;color:#fff;background:` + esc(accent) + `;padding:2pt 7pt;border-radius:2pt}
.date,.tray{font-size:9.5pt}
.tray{display:inline-block;border:1pt solid ` + esc(accent) + `;color:` + esc(accent) + `;margin-top:4pt;padding:2pt 9pt;letter-spacing:.3pt}
.ship{display:grid;grid-template-columns:62pt 1fr;padding:10pt 0 8pt;border-bottom:.9pt dashed #94a3b8}
.ship>div{padding-left:9pt;border-left:.7pt dashed #94a3b8;line-height:1.38}
.method{margin:6pt 0 14pt;font-size:8.6pt;color:#1e293b}
.mono{font-family:"Courier New",monospace}
table{width:100%;border-collapse:collapse;border-bottom:1.2pt solid ` + esc(accent) + `}
th{text-align:left;border-bottom:1.8pt solid ` + esc(accent) + `;padding:0 4pt 4pt 0;font-weight:800;font-size:8.6pt;text-transform:uppercase;color:` + esc(accent) + `}
td{padding:7pt 6pt 7pt 0;vertical-align:top;line-height:1.35;border-bottom:.5pt solid #e2e8f0}
tr:last-child td{border-bottom:0}
.col-sku{width:34%;word-break:break-word}
.col-desc{color:#334155}
.col-num,.col-qty{text-align:right;white-space:nowrap;padding-right:0}
.col-qty{width:14%}
.qty-summary{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:12pt;padding:6pt 0 4pt;font-size:8.5pt;color:#334155}
.carton-box{margin-top:4pt;padding:5pt 7pt;background:#f8fafc;border:.7pt solid #cbd5e1;border-radius:3pt;font-size:7.8pt;line-height:1.4}
.carton-title{font-weight:800;color:` + esc(accent) + `;margin-bottom:2pt;text-transform:uppercase;font-size:7.2pt;letter-spacing:.5pt}
.carton-row{color:#334155}
aside{text-align:right;padding-top:6pt;padding-bottom:4pt}
aside div{line-height:16pt;font-size:8.8pt}
aside .grand-total{margin-top:2pt;font-size:10pt;color:` + esc(accent) + `}
aside span{display:inline-block;min-width:68pt;text-align:right;padding-left:8pt}
.notes{margin:8pt 0 6pt;font-size:8.4pt;line-height:1.4;color:#1e293b}
footer{margin-top:10pt;border-top:1.1pt solid ` + esc(accent) + `;text-align:center;padding:8pt 20pt 0;line-height:1.45;font-size:8.2pt;color:#334155}
</style></head><body>` + body.String() + `</body></html>`
}

// buildCompanyPackingA4HTML renders an executive A4 portrait company packing list
// with SHIP FROM / SHIP TO cards, full item table, carton manifest, and sign-off block.
func buildCompanyPackingA4HTML(docs []*companyPackingDoc) string {
	esc := html.EscapeString
	accent := "#1E3A8A"
	if len(docs) > 0 && docs[0].Profile.AccentColor != "" {
		accent = docs[0].Profile.AccentColor
	}

	var body strings.Builder
	for idx, d := range docs {
		p := d.Profile
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		code := firstNonEmptyTrade(d.OrderNo, d.ReferenceNo)
		shipFromContact := strings.Join(nonEmptyOrdoroParts(p.ShipFromAddress, p.Phone, p.Email, p.Website), "\n")
		recipient := formatTradePartyPair(d.ShipToCompany, d.ShipToName, "\n")
		shipToBody := strings.Join(nonEmptyOrdoroParts(recipient, d.ShippingAddress), "\n")
		if d.ShipToPhone != "" {
			shipToBody = strings.Join(nonEmptyOrdoroParts(shipToBody, "Tel: "+d.ShipToPhone), "\n")
		}
		if d.ShipToEmail != "" {
			shipToBody = strings.Join(nonEmptyOrdoroParts(shipToBody, "Email: "+d.ShipToEmail), "\n")
		}
		if shipToBody == "" {
			shipToBody = "-"
		}

		var rows strings.Builder
		totalQty := 0.0
		for _, line := range d.Lines {
			totalQty += line.Quantity
			rows.WriteString(`<tr>`)
			fmt.Fprintf(&rows, `<td class="c-no">%d</td>`, line.LineNo)
			fmt.Fprintf(&rows, `<td class="c-sku">%s</td>`, esc(line.SKU))
			if p.ShowItemDescription {
				rows.WriteString(`<td class="c-desc">` + escapeMultiline(firstNonEmptyTrade(line.Description, "-")) + `</td>`)
			}
			if p.ShowUnit {
				fmt.Fprintf(&rows, `<td class="c-unit">%s</td>`, esc(line.Unit))
			}
			if p.ShowPrices {
				fmt.Fprintf(&rows, `<td class="c-money">%s</td><td class="c-money">%s</td>`,
					esc(formatPackingMoney(d.Currency, line.UnitPrice)),
					esc(formatPackingMoney(d.Currency, line.LineTotal)),
				)
			}
			fmt.Fprintf(&rows, `<td class="c-qty">%s</td>`, esc(formatLabelQty(line.Quantity, "")))
			rows.WriteString(`</tr>`)
		}

		fmt.Fprintf(&body, `<section class="a4-page" style="%s">`, pageBreak)
		body.WriteString(`<header class="top-header"><div class="brand-col">`)
		if p.ShowShipFrom {
			body.WriteString(companyBrandBadgeHTML(d, "150pt", "48pt"))
			if shipFromContact != "" {
				fmt.Fprintf(&body, `<div class="from-contact">%s</div>`, escapeMultiline(shipFromContact))
			}
		}
		body.WriteString(`</div><div class="doc-col">`)
		fmt.Fprintf(&body, `<div class="doc-title">%s</div>`, esc(firstNonEmptyTrade(p.DocumentTitle, "PACKING LIST")))
		fmt.Fprintf(&body, `<div class="doc-meta"><div><span>Order No.:</span> <b>%s</b></div><div><span>Date:</span> <b>%s</b></div>`,
			esc(d.OrderNo), esc(formatPackingDate(d.OrderDate)),
		)
		if p.ShowTrayNumber {
			fmt.Fprintf(&body, `<div><span>Tray:</span> <b>#%d</b></div>`, d.TrayNo)
		}
		if d.OwnerName != "" {
			fmt.Fprintf(&body, `<div><span>Prepared By:</span> <b>%s</b></div>`, esc(d.OwnerName))
		}
		body.WriteString(`</div>`)
		if p.ShowBarcode {
			fmt.Fprintf(&body, `<div class="bc-box">%s<div class="bc-val">%s</div></div>`, encodeCode128BSVG(code, 34), esc(code))
		}
		body.WriteString(`</div></header>`)

		if p.HeaderNote != "" {
			fmt.Fprintf(&body, `<div class="banner-note">%s</div>`, escapeMultiline(p.HeaderNote))
		}

		// Info grid
		body.WriteString(`<div class="info-grid">`)
		if p.ShowShipTo {
			fmt.Fprintf(&body, `<div class="info-card"><div class="card-label">SHIP TO / CONSIGNEE</div><div class="card-body">%s</div></div>`, escapeMultiline(shipToBody))
		}
		if p.ShowShippingMethod {
			var shipLines []string
			shipLines = append(shipLines, "Method: "+d.ShippingMethod)
			if d.DestinationCountry != "" {
				shipLines = append(shipLines, "Destination: "+d.DestinationCountry)
			}
			if d.TrackingNumber != "" {
				shipLines = append(shipLines, "Tracking: "+d.TrackingNumber)
			}
			if p.ShowCartonSummary && d.TotalBoxes > 0 {
				shipLines = append(shipLines, fmt.Sprintf("Total Cartons: %d", d.TotalBoxes))
			}
			if p.ShowCartonSummary && d.TotalWeightKG > 0 {
				shipLines = append(shipLines, fmt.Sprintf("Total Gross Weight: %.2f kg", d.TotalWeightKG))
			}
			fmt.Fprintf(&body, `<div class="info-card"><div class="card-label">SHIPPING & LOGISTICS</div><div class="card-body">%s</div></div>`, escapeMultiline(strings.Join(shipLines, "\n")))
		}
		body.WriteString(`</div>`)

		// Items table
		body.WriteString(`<table class="items-table"><thead><tr><th class="c-no">#</th><th class="c-sku">Part Number / SKU</th>`)
		if p.ShowItemDescription {
			body.WriteString(`<th class="c-desc">Description / Specification</th>`)
		}
		if p.ShowUnit {
			body.WriteString(`<th class="c-unit">Unit</th>`)
		}
		if p.ShowPrices {
			body.WriteString(`<th class="c-money">Unit Price</th><th class="c-money">Amount</th>`)
		}
		body.WriteString(`<th class="c-qty">QTY</th></tr></thead><tbody>` + rows.String() + `</tbody></table>`)

		// Summary bar
		fmt.Fprintf(&body, `<div class="summary-strip"><div>Total Line Items: <b>%d</b> &nbsp;·&nbsp; Total Quantity: <b>%s</b>`,
			len(d.Lines), esc(formatLabelQty(totalQty, "")),
		)
		if p.ShowCartonSummary && d.TotalBoxes > 0 {
			fmt.Fprintf(&body, ` &nbsp;·&nbsp; Total Cartons: <b>%d</b>`, d.TotalBoxes)
		}
		if p.ShowCartonSummary && d.TotalWeightKG > 0 {
			fmt.Fprintf(&body, ` &nbsp;·&nbsp; Gross Weight: <b>%.2f kg</b>`, d.TotalWeightKG)
		}
		body.WriteString(`</div>`)
		if p.ShowPrices {
			fmt.Fprintf(&body, `<div class="summary-money">Total (%s): <b>%s</b></div>`, esc(d.Currency), esc(formatPackingMoney(d.Currency, d.TotalAmount)))
		}
		body.WriteString(`</div>`)

		// Carton breakdown
		if p.ShowCartonSummary && len(d.Cartons) > 0 {
			body.WriteString(`<div class="cartons-section"><div class="section-heading">CARTON & PACKING BREAKDOWN</div><table class="carton-table"><thead><tr><th>Carton</th><th>Qty</th><th>Dimensions (L×W×H)</th><th>Weight</th><th>Contents</th></tr></thead><tbody>`)
			for _, c := range d.Cartons {
				dims := "-"
				if c.LengthCM > 0 && c.WidthCM > 0 && c.HeightCM > 0 {
					dims = fmt.Sprintf("%.1f × %.1f × %.1f cm", c.LengthCM, c.WidthCM, c.HeightCM)
				}
				wt := "-"
				if c.WeightKG > 0 {
					wt = fmt.Sprintf("%.2f kg", c.WeightKG)
				}
				fmt.Fprintf(&body, `<tr><td>Box #%d</td><td>%d</td><td>%s</td><td>%s</td><td>%s</td></tr>`,
					c.GroupNo, c.Copies, esc(dims), esc(wt), esc(firstNonEmptyTrade(c.Summary, c.Notes, "-")),
				)
			}
			body.WriteString(`</tbody></table></div>`)
		}

		if p.ShowOrderNotes && d.Notes != "" {
			fmt.Fprintf(&body, `<div class="notes-card"><div class="section-heading">%s</div><div>%s</div></div>`,
				esc(firstNonEmptyTrade(p.NotesLabel, "NOTES")), escapeMultiline(d.Notes),
			)
		}

		if p.ShowSignatureLine {
			body.WriteString(`<div class="sig-grid">
  <div class="sig-item"><div class="sig-line"></div><div class="sig-label">Packed By / Date</div></div>
  <div class="sig-item"><div class="sig-line"></div><div class="sig-label">QC Checked By / Date</div></div>
  <div class="sig-item"><div class="sig-line"></div><div class="sig-label">Received By / Signature</div></div>
</div>`)
		}

		if p.FooterText != "" {
			fmt.Fprintf(&body, `<footer class="a4-footer">%s</footer>`, escapeMultiline(p.FooterText))
		}
		body.WriteString(`</section>`)
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>` + ordoroPDFFontFaceCSS() + `
@page{size:A4 portrait;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#0f172a;font:9.5pt/1.4 Arial,"Liberation Sans","` + sheetPDFBaseFontFamily + `",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.a4-page{width:210mm;min-height:297mm;padding:13mm 14mm;display:flex;flex-direction:column;gap:5.5mm}
.top-header{display:flex;justify-content:space-between;align-items:flex-start;gap:12mm;border-bottom:2pt solid ` + esc(accent) + `;padding-bottom:4.5mm}
.brand-col{flex:1.15;min-width:0}
.brand-name{font-size:15pt;font-weight:800;line-height:1.18}
.brand-sub{font-size:8.5pt;color:#475569;margin-top:1.5pt}
.from-contact{margin-top:3mm;font-size:8.5pt;color:#334155;line-height:1.42}
.doc-col{flex:0.85;text-align:right}
.doc-title{font-size:19pt;font-weight:900;letter-spacing:1.2pt;color:` + esc(accent) + `;line-height:1.05}
.doc-meta{margin-top:2.5mm;font-size:8.8pt;line-height:1.5;color:#334155}
.doc-meta span{color:#64748b}
.bc-box{margin-top:2.5mm;margin-left:auto;width:62mm;text-align:center}
.bc-val{font:7.5pt/1.2 "Courier New",monospace;color:#334155;margin-top:1mm}
.banner-note{padding:2.4mm 3.5mm;background:#f8fafc;border-left:3pt solid ` + esc(accent) + `;font-size:8.6pt;font-weight:600;color:#1e293b}
.info-grid{display:grid;grid-template-columns:1fr 1fr;gap:4.5mm}
.info-card{border:.8pt solid #cbd5e1;border-radius:3pt;padding:3mm 3.6mm;background:#fff}
.card-label{font-size:7.5pt;font-weight:800;letter-spacing:.7pt;color:` + esc(accent) + `;margin-bottom:1.8mm;text-transform:uppercase}
.card-body{font-size:8.8pt;line-height:1.45;color:#1e293b}
.items-table{width:100%;border-collapse:collapse}
.items-table th{background:` + esc(accent) + `;color:#fff;font-size:8.2pt;font-weight:700;padding:2.4mm 2.4mm;text-align:left;text-transform:uppercase;letter-spacing:.4pt}
.items-table td{padding:2.6mm 2.4mm;border-bottom:.6pt solid #e2e8f0;vertical-align:top;font-size:9pt}
.items-table tr:nth-child(even) td{background:#f8fafc}
.c-no{width:9mm;text-align:center !important;color:#64748b;font-weight:700}
.c-sku{font-weight:800;font-family:"Courier New",monospace;word-break:break-word;width:36%}
.c-desc{color:#334155}
.c-unit{width:14mm;text-align:center !important}
.c-money{width:22mm;text-align:right !important;white-space:nowrap}
.c-qty{width:16mm;text-align:right !important;font-weight:800;font-size:10pt}
.summary-strip{display:flex;justify-content:space-between;align-items:center;padding:2.5mm 3.5mm;background:#f1f5f9;border-top:1.4pt solid ` + esc(accent) + `;border-bottom:.8pt solid #cbd5e1;font-size:8.8pt}
.summary-money{font-size:10pt;color:` + esc(accent) + `}
.section-heading{font-size:7.6pt;font-weight:800;letter-spacing:.6pt;color:` + esc(accent) + `;margin-bottom:1.8mm;text-transform:uppercase}
.carton-table{width:100%;border-collapse:collapse;font-size:8.3pt}
.carton-table th{background:#f8fafc;border:.6pt solid #cbd5e1;padding:1.6mm 2mm;text-align:left;font-weight:700;color:#334155}
.carton-table td{border:.6pt solid #cbd5e1;padding:1.6mm 2mm;color:#1e293b}
.notes-card{border:.7pt dashed #94a3b8;border-radius:3pt;padding:2.6mm 3.4mm;font-size:8.6pt;line-height:1.45}
.sig-grid{margin-top:auto;display:grid;grid-template-columns:repeat(3,1fr);gap:10mm;padding-top:8mm}
.sig-line{border-bottom:.8pt solid #475569;height:9mm}
.sig-label{margin-top:1.5mm;font-size:7.6pt;color:#64748b;text-align:center}
.a4-footer{border-top:1pt solid #cbd5e1;padding-top:2.5mm;text-align:center;font-size:8pt;color:#475569;line-height:1.42}
</style></head><body>` + body.String() + `</body></html>`
}

// buildCompanyPackingThermalHTML renders a crisp 4x6 (100x150mm) company thermal packing list.
func buildCompanyPackingThermalHTML(docs []*companyPackingDoc) string {
	esc := html.EscapeString
	accent := "#0F172A"
	if len(docs) > 0 && docs[0].Profile.AccentColor != "" {
		accent = docs[0].Profile.AccentColor
	}

	var body strings.Builder
	for idx, d := range docs {
		p := d.Profile
		pageBreak := ""
		if idx < len(docs)-1 {
			pageBreak = "page-break-after:always;"
		}
		code := firstNonEmptyTrade(d.OrderNo, d.ReferenceNo)
		contactLine := strings.Join(nonEmptyOrdoroParts(p.Phone, p.Email, p.Website), " · ")
		recipient := firstNonEmptyTrade(cleanTradePartyText(d.ShipToCompany), cleanTradePartyText(d.ShipToName), "-")

		var rows strings.Builder
		totalQty := 0.0
		for _, line := range d.Lines {
			totalQty += line.Quantity
			descHTML := ""
			if p.ShowItemDescription && line.Description != "" {
				descHTML = fmt.Sprintf(`<div class="t-sku-desc">%s</div>`, esc(line.Description))
			}
			qtyText := formatLabelQty(line.Quantity, "")
			if p.ShowUnit && line.Unit != "" {
				qtyText = formatLabelQty(line.Quantity, line.Unit)
			}
			fmt.Fprintf(&rows, `<tr><td class="t-qty">%s</td><td class="t-sku"><div class="t-sku-code">%s</div>%s</td></tr>`,
				esc(qtyText), esc(line.SKU), descHTML,
			)
		}

		fmt.Fprintf(&body, `<section class="tpl-page" style="%s">`, pageBreak)
		body.WriteString(`<div class="tpl-head"><div class="tpl-brand">`)
		if p.ShowShipFrom {
			body.WriteString(companyBrandBadgeHTML(d, "52pt", "24pt"))
			if p.ShipFromAddress != "" {
				fmt.Fprintf(&body, `<div class="tpl-sub">%s</div>`, escapeMultiline(p.ShipFromAddress))
			}
			if contactLine != "" {
				fmt.Fprintf(&body, `<div class="tpl-sub">%s</div>`, esc(contactLine))
			}
		}
		fmt.Fprintf(&body, `</div><div class="tpl-badge">%s</div></div>`, esc(firstNonEmptyTrade(p.DocumentTitle, "PACKING LIST")))

		trayHTML := ""
		if p.ShowTrayNumber {
			trayHTML = fmt.Sprintf(` · <strong>TRAY #%d</strong>`, d.TrayNo)
		}
		fmt.Fprintf(&body, `<div class="tpl-order-bar"><div><strong>Order:</strong> <span class="mono">%s</span>%s</div><div>%s</div></div>`,
			esc(d.OrderNo), trayHTML, esc(d.OrderDate),
		)

		if p.ShowShipTo {
			fmt.Fprintf(&body, `<div class="tpl-ship"><div class="tpl-tag">SHIP TO</div><div class="tpl-ship-name">%s</div><div class="tpl-ship-addr">%s</div>`,
				esc(recipient), escapeMultiline(firstNonEmptyTrade(d.ShippingAddress, d.DestinationCountry, "-")),
			)
			if p.ShowShippingMethod && d.TrackingNumber != "" {
				fmt.Fprintf(&body, `<div class="tpl-track">%s %s</div>`, esc(d.Carrier), esc(d.TrackingNumber))
			}
			body.WriteString(`</div>`)
		}

		if p.ShowBarcode {
			fmt.Fprintf(&body, `<div class="tpl-bc">%s<div class="tpl-bc-text">%s</div></div>`, encodeCode128BSVG(code, 28), esc(code))
		}

		fmt.Fprintf(&body, `<div class="tpl-items"><table><thead><tr><th class="t-qty">QTY</th><th>SKU%s</th></tr></thead><tbody>%s</tbody></table></div>`,
			func() string {
				if p.ShowItemDescription {
					return " / DESCRIPTION"
				}
				return ""
			}(),
			rows.String(),
		)

		extra := ""
		if p.ShowCartonSummary && d.TotalBoxes > 0 {
			extra += fmt.Sprintf(" · %d box(es)", d.TotalBoxes)
		}
		if p.ShowCartonSummary && d.TotalWeightKG > 0 {
			extra += fmt.Sprintf(" · %.2fkg", d.TotalWeightKG)
		}
		fmt.Fprintf(&body, `<div class="tpl-total">Total: %d line(s) · Qty %s%s</div>`, len(d.Lines), esc(formatLabelQty(totalQty, "")), esc(extra))

		if p.FooterText != "" {
			fmt.Fprintf(&body, `<div class="tpl-foot">%s</div>`, escapeMultiline(p.FooterText))
		}
		body.WriteString(`</section>`)
	}

	return `<!doctype html><html><head><meta charset="utf-8">` + getSheetPDFCSPMeta() + `<style>` + ordoroPDFFontFaceCSS() + `
@page{size:100mm 150mm;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#0f172a;font-family:"Helvetica Neue",Arial,"` + sheetPDFBaseFontFamily + `",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.tpl-page{width:100mm;height:150mm;padding:3.5mm;display:flex;flex-direction:column;overflow:hidden}
.tpl-head{display:flex;justify-content:space-between;align-items:flex-start;gap:2mm;border-bottom:1.5pt solid ` + esc(accent) + `;padding-bottom:1.8mm}
.tpl-brand{min-width:0;flex:1}
.brand-name{font-size:10.5pt;font-weight:900;line-height:1.15}
.brand-sub{font-size:6.2pt;color:#475569;margin-top:0.4mm}
.tpl-sub{font-size:6.3pt;color:#334155;line-height:1.25;margin-top:0.5mm}
.tpl-badge{background:` + esc(accent) + `;color:#fff;font-size:7pt;font-weight:800;padding:1mm 2mm;white-space:nowrap;letter-spacing:.4px}
.tpl-order-bar{display:flex;justify-content:space-between;font-size:7.3pt;padding:1.3mm 0;border-bottom:.8pt solid #94a3b8}
.mono{font-family:"Courier New",monospace}
.tpl-ship{padding:1.6mm 0;border-bottom:.8pt solid #94a3b8}
.tpl-tag{font-size:6pt;font-weight:800;color:#475569;letter-spacing:.6px}
.tpl-ship-name{font-size:8.8pt;font-weight:800;margin-top:0.3mm}
.tpl-ship-addr{font-size:7.3pt;line-height:1.3;margin-top:0.4mm}
.tpl-track{margin-top:0.7mm;font-family:"Courier New",monospace;font-size:7pt;font-weight:700}
.tpl-bc{padding:1.4mm 3mm;text-align:center;border-bottom:.8pt solid #94a3b8}
.tpl-bc-text{font-family:"Courier New",monospace;font-size:7pt;margin-top:0.4mm}
.tpl-items{flex:1;min-height:0;overflow:hidden;margin-top:1.2mm}
.tpl-items table{width:100%;border-collapse:collapse}
.tpl-items th{background:` + esc(accent) + `;color:#fff;font-size:6.6pt;padding:1mm 1.5mm;text-align:left}
.tpl-items td{border-bottom:.5pt solid #cbd5e1;padding:1.1mm 1.5mm;vertical-align:top}
.t-qty{width:12mm;text-align:center !important;font-size:8.8pt;font-weight:900}
.t-sku-code{font-family:"Courier New",monospace;font-size:8pt;font-weight:800;word-break:break-all}
.t-sku-desc{font-size:6.6pt;color:#334155;line-height:1.2;margin-top:0.3mm}
.tpl-total{border-top:1pt solid ` + esc(accent) + `;padding-top:1mm;font-size:7.2pt;font-weight:800;text-align:right}
.tpl-foot{margin-top:1mm;padding-top:1mm;border-top:.5pt dashed #94a3b8;font-size:6.2pt;line-height:1.28;text-align:center;color:#334155}
</style></head><body>` + body.String() + `</body></html>`
}
