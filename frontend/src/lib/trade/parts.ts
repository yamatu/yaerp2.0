export function labelPartNumber(value: string) {
  return (
    value
      .trim()
      .replace(
        /[\s_*/(（【\[–—-]+(?:factory[ -]+sealed|new[ -]+sealed|sealed|never[ -]+used[ -]+surplus)[*）)】\] .]*$/i,
        "",
      )
      .trim() || value.trim()
  );
}

// Never fall back to row position when the supplier sheet has a SKU column.
export function matchSupplierCosts(
  items: { sku: string; purchase_currency: string }[],
  rows: string[][],
  skuIndex: number,
  costIndex: number,
) {
  const normalize = (sku: string) => labelPartNumber(sku).toUpperCase();
  const ids = new Map<string, number>();
  items.forEach((line, i) => {
    const sku = normalize(line.sku);
    if (sku) ids.set(sku, ids.has(sku) ? -1 : i);
  });
  const matches = new Map<number, string>();
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.every((v) => !v.trim())) continue;
    const sku = normalize(row[skuIndex] || "");
    const i = ids.get(sku);
    if (i === undefined || i < 0 || seen.has(sku)) {
      issues.push((sku || "空型号") + (i === undefined ? " 未匹配" : " 重复"));
      continue;
    }
    seen.add(sku);
    if (items[i].purchase_currency !== "CNY") {
      issues.push(sku + " 采购币种非人民币");
      continue;
    }
    const raw = (row[costIndex] || "").trim().replace(/^(?:CNY|RMB|¥|￥)\s*/i, "");
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw) || !(Number(raw.replaceAll(",", "")) > 0)) {
      issues.push(sku + " 采购价无效");
      continue;
    }
    matches.set(i, raw.replaceAll(",", ""));
  }
  return { matches, issues };
}
