const CONDITION_TERM_PATTERN =
  "(?:factory[\\s-]*sealed|new[\\s-]*sealed|sealed[\\s-]*surplus|never[\\s-]*used[\\s-]*surplus|never[\\s-]*used|new[\\s-]*surplus|used[\\s-]*surplus|new[\\s-]*in[\\s-]*box|open[\\s-]*box|no[\\s-]*box|in[\\s-]*box|brand[\\s-]*new|refurbished|remanufactured|reconditioned|sealed|surplus|used)";

const BRAND_PATTERN =
  "(?:siemens|schneider(?:\\s+electric)?|abb|omron|mitsubishi(?:\\s+electric)?|yaskawa|delta|festo|beckhoff|pro[\\s-]*face|proface|phoenix\\s+contact|sick|rexroth|bosch\\s+rexroth|kollmorgen|ifm|b&r|fanuc|allen[\\s-]*bradley|rockwell|danfoss|keyence|panasonic|fuji(?:\\s+electric)?|lenze|sew|pilz|turck|pepperl\\+fuchs|balluff|smc|parker|eaton|honeywell|emerson|ge\\s+fanuc|weidmuller|wago|moxa|hirschmann|endress\\+hauser|kuka|staubli|banner|autonics|mean\\s*well)";

const HAS_CONDITION_RE = new RegExp(`(?:^|[\\s_*/(（【\\[–—,-])${CONDITION_TERM_PATTERN}(?=$|[\\s_*/)）)】\\]–—,-])`, "i");
const TRAILING_CONDITION_RE = new RegExp(
  `[\\s_*/(（【\\[–—,-]+${CONDITION_TERM_PATTERN}[*）)】\\]\\s.,-]*$`,
  "i",
);
const INLINE_CONDITION_RE = new RegExp(
  `(?:^|[\\s_*/(（【\\[–—,-])${CONDITION_TERM_PATTERN}(?=$|[\\s_*/)）)】\\]–—,-])`,
  "gi",
);
const KNOWN_BRAND_SUFFIX_RE = new RegExp(
  `[\\s_*/(（【\\[–—,-]+${BRAND_PATTERN}[\\s_*/)）)】\\]–—,-]*$`,
  "i",
);
const KNOWN_BRAND_PREFIX_RE = new RegExp(
  `^${BRAND_PATTERN}[\\s_*/(（【\\[–—,-]+`,
  "i",
);

function trimEdgePunctuation(text: string): string {
  return text.replace(/^[\s–—_,|/-]+|[\s–—_,|/-]+$/g, "").trim();
}

function isLikelySKUToken(token: string, minLen = 3): boolean {
  return (
    token.length >= minLen &&
    /\d/.test(token) &&
    /^[A-Za-z0-9][A-Za-z0-9._/#+:-]*$/.test(token) &&
    !KNOWN_BRAND_SUFFIX_RE.test(" " + token)
  );
}

export function labelPartNumber(value: string): string {
  const original = (value || "").trim();
  if (!original) return "";
  if (!HAS_CONDITION_RE.test(original)) return original;

  let cleaned = original;
  // 1. Repeatedly strip trailing condition suffixes (e.g. -Sealed, -Used, Never Used Surplus)
  for (let i = 0; i < 6; i += 1) {
    const next = trimEdgePunctuation(cleaned.replace(TRAILING_CONDITION_RE, ""));
    if (next === cleaned) break;
    cleaned = next;
  }

  // 2. Repeatedly strip trailing or leading brand names left behind after stripping condition suffixes
  //    (e.g. "3VA6110-6HN31-0AA0- Siemens", "LTMR08MFM-Schneider Electric", "Omron H8PS-8BFP")
  for (let i = 0; i < 4; i += 1) {
    let next = trimEdgePunctuation(cleaned.replace(KNOWN_BRAND_SUFFIX_RE, ""));
    if (!next) break;
    const withoutPrefix = trimEdgePunctuation(next.replace(KNOWN_BRAND_PREFIX_RE, ""));
    if (withoutPrefix && /\d/.test(withoutPrefix)) {
      next = withoutPrefix;
    }
    if (next === cleaned) break;
    cleaned = next;
  }

  // 3. Remove any remaining inline condition words (e.g. leading "Sealed CJ1W-NC433")
  if (HAS_CONDITION_RE.test(cleaned)) {
    cleaned = trimEdgePunctuation(
      cleaned.replace(INLINE_CONDITION_RE, " ").replace(/\s{2,}/g, " "),
    );
    for (let i = 0; i < 3; i += 1) {
      let next = trimEdgePunctuation(cleaned.replace(KNOWN_BRAND_SUFFIX_RE, ""));
      if (!next) break;
      const withoutPrefix = trimEdgePunctuation(next.replace(KNOWN_BRAND_PREFIX_RE, ""));
      if (withoutPrefix && /\d/.test(withoutPrefix)) {
        next = withoutPrefix;
      }
      if (next === cleaned) break;
      cleaned = next;
    }
  }

  // 4. If this was a full product title containing SKU + brand/description
  //    (e.g. "2864011 Phoenix Contact - Digital display", "MSB15SSSFC Linear Guide Slider",
  //    "Euchner MGB-L1-ARA-AA1A1-M-110221"), keep only the product SKU code
  //    (allowing 2-part spaced codes like "6ES7 511-1AK02-0AB0").
  if (/\s/.test(cleaned)) {
    const tokens = cleaned.split(/\s+/).map(trimEdgePunctuation).filter(Boolean);
    let idx = -1;
    if (tokens.length > 0 && isLikelySKUToken(tokens[0], 3)) {
      idx = 0;
    } else {
      idx = tokens.findIndex((t) => isLikelySKUToken(t, 4));
      if (idx < 0) {
        idx = tokens.findIndex((t) => isLikelySKUToken(t, 3));
      }
    }
    if (idx >= 0) {
      const first = tokens[idx];
      const second = tokens[idx + 1] || "";
      const secondIsCodeContinuation =
        second.length >= 4 && isLikelySKUToken(second, 4);
      cleaned = secondIsCodeContinuation ? `${first} ${second}` : first;
    }
  }

  return trimEdgePunctuation(cleaned) || original;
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
