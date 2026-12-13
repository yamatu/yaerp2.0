package service

import (
	"fmt"
	"math"
	"regexp"
	"strings"
)

// Only discard condition markers at the end of imported part numbers.
var tradeConditionSuffix = regexp.MustCompile("(?i)[[:space:]_*/(（【\\[–—-]+(?:factory[ -]+sealed|new[ -]+sealed|sealed|never[ -]+used[ -]+surplus)[*）)】\\] .]*$")

func importedPartNumber(value string) string {
	value = strings.TrimSpace(value)
	if clean := strings.TrimSpace(tradeConditionSuffix.ReplaceAllString(value, "")); clean != "" {
		return clean
	}
	return value
}

var piNumber = regexp.MustCompile("[-+]?[0-9][0-9,]*(?:\\.[0-9]+)?")

func piAmount(v string) float64 { return parseAITradeFloat(piNumber.FindString(v)) }

// Parse selected sheet rows by header, allowing merged cells and bilingual labels.
func parseContractSheet(raw string) *AITradeOrderImportDraft {
	d := &AITradeOrderImportDraft{Model: "Excel PI", Confidence: 1}
	part, qty, price, product, total := -1, -1, -1, -1, -1
	summary, address := false, false
	piColumn := -1
	for _, line := range strings.Split(raw, "\n") {
		cells := strings.Split(line, "\t")
		at := func(i int) string {
			if i < 0 || i >= len(cells) {
				return ""
			}
			return strings.TrimSpace(cells[i])
		}
		var values []string
		for i := range cells {
			if v := at(i); v != "" {
				values = append(values, v)
			}
		}
		if len(values) == 0 {
			continue
		}
		if address {
			d.ShippingAddress += strings.Join(values, " ") + "\n"
			continue
		}
		first, last := strings.ToLower(values[0]), values[len(values)-1]
		if part < 0 {
			// Merged PI Date / PI No. headers often have their values on the next row.
			if piColumn >= 0 {
				if value := at(piColumn); value != "" {
					d.Title = "PI " + value
				}
				piColumn = -1
			}
			for i := range cells {
				label := strings.ToLower(at(i))
				if strings.Contains(label, "pi no") || strings.Contains(label, "合同号") {
					if i < len(cells)-1 && last != at(i) && !strings.Contains(first, "date") {
						d.Title = "PI " + last
					} else {
						piColumn = i
					}
					break
				}
			}
			if strings.Contains(first, "company") || strings.Contains(first, "公司") {
				d.CustomerName = last
			}
			for i := range cells {
				v := strings.ToLower(at(i))
				switch {
				case strings.Contains(v, "part #"), strings.Contains(v, "part no"), strings.Contains(v, "part number"), strings.Contains(v, "零件号"), strings.Contains(v, "型号"), v == "sku":
					part = i
				case strings.Contains(v, "quantity"), strings.Contains(v, "数量"), strings.Contains(v, "订单数"), strings.Contains(v, "qty"):
					qty = i
				case strings.Contains(v, "unit price"), strings.Contains(v, "单价"):
					price = i
					for _, cur := range []string{"USD", "EUR", "CNY", "GBP", "CAD", "AUD", "HKD"} {
						if strings.Contains(v, strings.ToLower(cur)) {
							d.Currency = cur
						}
					}
				case strings.Contains(v, "products"), v == "产品":
					product = i
				case strings.Contains(v, "total"), strings.Contains(v, "合计金额"):
					total = i
				}
			}
			if part >= 0 && (qty < 0 || price < 0) {
				part = -1
			}
			continue
		}
		switch {
		case strings.Contains(first, "subtotal"), strings.Contains(first, "小计"):
			d.GoodsAmount = piAmount(last)
			summary = true
		case strings.Contains(first, "ship to"), strings.Contains(first, "收货地址"):
			address = true
			if len(values) > 1 {
				d.ShippingAddress = last + "\n"
			}
		case strings.Contains(first, "shipping"), strings.Contains(first, "freight"), strings.Contains(first, "运费"):
			d.ShippingCost = piAmount(last)
			summary = true
		case strings.Contains(first, "paypal"), strings.Contains(first, "手续费"):
			d.PaymentFeeAmount = piAmount(last)
			d.PaymentMethod = "PayPal"
			summary = true
		case strings.HasPrefix(first, "total"), strings.Contains(first, "总计"), strings.Contains(first, "合计"):
			d.TotalAmount = piAmount(last)
			summary = true
		case !summary && (at(part) != "" || piAmount(at(qty)) > 0):
			n, unit := piAmount(at(qty)), piAmount(at(price))
			if unit == 0 && n > 0 {
				unit = piAmount(at(total)) / n
			}
			d.Items = append(d.Items, AITradeOrderImportItem{SKU: at(part), ProductName: at(product), Quantity: n, SalesUnitPrice: unit})
		}
	}
	if len(d.Items) == 0 {
		return nil
	}
	d.ShippingAddress = strings.TrimSpace(d.ShippingAddress)
	return d
}

func validatePaidContract(d *AITradeOrderImportDraft) error {
	if len(d.Items) == 0 || strings.TrimSpace(d.Currency) == "" || d.TotalAmount <= 0 || d.PaymentFeeAmount < 0 || d.ShippingCost < 0 || d.ExchangeRateCNY < 0 {
		return fmt.Errorf("请核对币种、合同总额、运费、手续费及汇率")
	}
	sum := 0.0
	for i, it := range d.Items {
		if strings.TrimSpace(it.SKU) == "" || strings.HasPrefix(it.SKU, "待补SKU") || it.Quantity <= 0 || it.SalesUnitPrice <= 0 {
			return fmt.Errorf("第 %d 行请核对型号、数量和销售单价", i+1)
		}
		sum += it.Quantity * it.SalesUnitPrice
	}
	if math.Abs(sum-d.GoodsAmount) > 0.005 || math.Abs(sum+d.ShippingCost+d.PaymentFeeAmount-d.TotalAmount) > 0.005 {
		return fmt.Errorf("请核对合同：明细货款 %.2f + 客户运费 %.2f + 手续费 %.2f 应等于总额 %.2f", sum, d.ShippingCost, d.PaymentFeeAmount, d.TotalAmount)
	}
	return nil
}
