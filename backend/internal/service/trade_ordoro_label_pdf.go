package service

import (
	"fmt"
	"html"
	"strings"
)

// ordoroLabelDoc carries everything needed to render a print-ready shipping
// label and matched-product packing sheet when Ordoro holds manual tracking
// (has_label == false) or when the operator requests a combined product+label PDF.
type ordoroLabelDoc struct {
	OrderNo           string
	OrdoroOrderNumber string
	CartOrderID       string
	CustomerName      string
	OwnerName         string
	Country           string
	ShipToName        string
	ShipToCompany     string
	ShippingAddress   string
	Carrier           string
	ShippingMethod    string
	TrackingNumber    string
	ShipDate          string
	Barcode           string
	Notes             string
	Lines             []ordoroLabelLine
}

type ordoroLabelLine struct {
	SKU           string
	ProductName   string
	Specification string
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

func renderSmartOrdoroLabelsPDF(docs []*ordoroLabelDoc, pdfType string) ([]byte, error) {
	if len(docs) == 0 {
		return nil, fmt.Errorf("没有可生成的面单数据")
	}
	var htmlDoc string
	var layout sheetPDFLayout
	if pdfType == "single_page" {
		// 4×6 inch (100×150mm) thermal label layout
		htmlDoc = buildThermalOrdoroLabelsHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "100mm 150mm", PageWidthMM: 100, MarginMM: 0, Scale: 1}
	} else {
		// A4 combined shipping label + product packing table layout
		htmlDoc = buildA4CombinedOrdoroLabelsHTML(docs)
		layout = sheetPDFLayout{CSSPageSize: "A4 portrait", PageWidthMM: 210, MarginMM: 0, Scale: 1}
	}
	return renderSheetPDFWithChromium(htmlDoc, layout)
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
		addressHTML := strings.ReplaceAll(html.EscapeString(strings.TrimSpace(doc.ShippingAddress)), "\n", "<br/>")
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
@page { size: 100mm 150mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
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
		addressHTML := strings.ReplaceAll(html.EscapeString(strings.TrimSpace(doc.ShippingAddress)), "\n", "<br/>")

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

  <div class="cut-line"><span>✂ 裁剪线 · 下方为外贸标准箱贴 / 装箱核对表</span></div>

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
@page { size: A4 portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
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
.box-country-label { width: 17%; font-family: "SimSun", "Songti SC", "Noto Serif SC", Georgia, serif; font-size: 16pt; font-weight: 500; }
.box-country-value { font-family: "SimSun", "Songti SC", "Noto Serif SC", Georgia, serif; font-size: 32pt; font-weight: 500; letter-spacing: 1px; }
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
