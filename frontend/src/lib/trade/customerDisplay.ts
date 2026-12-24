/**
 * Shared customer & supplier display normalization helpers for Trade ERP.
 *
 * Guarantees that redundant company / contact fields equal to the primary name
 * (case- and whitespace-insensitive) or corrupted self-duplicated strings like
 * "俄罗斯Dmitry · 俄罗斯Dmitry" NEVER render twice across comboboxes, tables,
 * drawers, modals, packing lists, or quote workspaces.
 */

export interface CustomerDisplayLike {
  name?: string | null;
  company_name?: string | null;
  contact_name?: string | null;
  customer_name?: string | null;
  customer_company?: string | null;
  customer_code?: string | null;
  country?: string | null;
  email?: string | null;
  phone?: string | null;
  owner_name?: string | null;
}

export interface SupplierDisplayLike {
  name?: string | null;
  company_name?: string | null;
  contact_name?: string | null;
  supplier_code?: string | null;
  country?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
}

/** Normalizes a label for case- and whitespace-insensitive equality checks. */
export function normalizeDisplayKey(value?: string | null): string {
  if (!value) return "";
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/**
 * Trims, collapses whitespace, and collapses corrupted middle-dot
 * self-duplications such as "俄罗斯Dmitry · 俄罗斯Dmitry" -> "俄罗斯Dmitry".
 */
export function cleanDisplayText(value?: string | null): string {
  if (!value) return "";
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  if (!/[·•]/.test(collapsed)) return collapsed;

  const parts = collapsed.split(/\s*[·•]\s*/);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const cleaned = part.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
  }
  return unique.length > 0 ? unique.join(" · ") : collapsed;
}

/**
 * Deduplicates an ordered list of display segments (splitting any embedded
 * middle-dot segments) while excluding keys already shown in `excludeValues`.
 */
export function dedupeDisplayParts(
  parts: Array<string | null | undefined>,
  excludeValues: Array<string | null | undefined> = [],
): string[] {
  const seen = new Set<string>();
  for (const raw of excludeValues) {
    const cleaned = cleanDisplayText(raw);
    if (!cleaned) continue;
    seen.add(normalizeDisplayKey(cleaned));
    if (/[·•]/.test(cleaned)) {
      for (const seg of cleaned.split(/\s*[·•]\s*/)) {
        const key = normalizeDisplayKey(seg);
        if (key) seen.add(key);
      }
    }
  }

  const out: string[] = [];
  for (const raw of parts) {
    const cleaned = cleanDisplayText(raw);
    if (!cleaned) continue;
    const segments = /[·•]/.test(cleaned)
      ? cleaned.split(/\s*[·•]\s*/)
      : [cleaned];
    for (const seg of segments) {
      const normalizedSeg = seg.trim().replace(/\s+/g, " ");
      if (!normalizedSeg) continue;
      const key = normalizeDisplayKey(normalizedSeg);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalizedSeg);
    }
  }
  return out;
}

/** Returns true iff `secondary` is non-empty and distinct from `primary`. */
export function isDistinctPartyField(
  primary?: string | null,
  secondary?: string | null,
): boolean {
  const cleanSecondary = cleanDisplayText(secondary);
  if (!cleanSecondary) return false;
  const cleanPrimary = cleanDisplayText(primary);
  if (!cleanPrimary) return true;
  return normalizeDisplayKey(cleanPrimary) !== normalizeDisplayKey(cleanSecondary);
}

/**
 * Returns the cleaned company name ONLY when it is genuinely distinct from the
 * primary customer name (case- and whitespace-insensitive); otherwise "".
 */
export function getDistinctCompanyName(
  name?: string | null,
  company?: string | null,
): string {
  const cleanCompany = cleanDisplayText(company);
  if (!cleanCompany) return "";
  return isDistinctPartyField(name, cleanCompany) ? cleanCompany : "";
}

/**
 * Formats a customer label (`name · company`) for headers/badges without ever
 * repeating identical values.
 */
export function formatCustomerLabel(customer: CustomerDisplayLike): string {
  const primary = cleanDisplayText(customer.name ?? customer.customer_name);
  const company = getDistinctCompanyName(
    primary,
    customer.company_name ?? customer.customer_company,
  );
  if (primary && company) return `${primary} · ${company}`;
  return primary || company || cleanDisplayText(customer.customer_code);
}

/**
 * Identifies normalized customer names that appear more than once in the
 * currently visible list (e.g., same-name customers across different owners).
 */
export function collectDuplicateCustomerNameKeys(
  customers: Array<Pick<CustomerDisplayLike, "name">>,
): Set<string> {
  const counts = new Map<string, number>();
  for (const c of customers) {
    const key = normalizeDisplayKey(cleanDisplayText(c.name));
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [key, count] of counts.entries()) {
    if (count > 1) duplicates.add(key);
  }
  return duplicates;
}

function formatOwnerLabel(name?: string | null): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed.replace(/(^|[\s-])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Formats the single-line label inside the CustomerCombobox trigger button.
 * Never repeats `name · name`; falls back cleanly to distinct company, owner /
 * country / code disambiguator (when duplicate names exist), or customer_code.
 */
export function formatCustomerSelectedLabel(
  customer: CustomerDisplayLike,
  options?: { hasDuplicateName?: boolean },
): string {
  const primary =
    cleanDisplayText(customer.name) ||
    cleanDisplayText(customer.company_name) ||
    cleanDisplayText(customer.customer_code);
  if (!primary) return "";

  const distinctCompany = getDistinctCompanyName(primary, customer.company_name);
  const formattedOwner = formatOwnerLabel(customer.owner_name);
  const ownerHint = formattedOwner ? `负责:${formattedOwner}` : "";

  const extras = options?.hasDuplicateName
    ? dedupeDisplayParts(
        [
          distinctCompany,
          ownerHint,
          customer.country,
          customer.email,
          customer.customer_code,
        ],
        [primary],
      ).slice(0, 2)
    : dedupeDisplayParts(
        [distinctCompany || customer.customer_code],
        [primary],
      ).slice(0, 1);

  return extras.length > 0 ? `${primary} · ${extras.join(" · ")}` : primary;
}

/**
 * Formats the secondary line for a customer dropdown option or filter item.
 * Strictly strips any company/contact value matching `customer.name` and adds
 * owner/country/email context when duplicate names exist.
 */
export function formatCustomerSubtitle(
  customer: CustomerDisplayLike,
  options?: { hasDuplicateName?: boolean },
): string {
  const primary = cleanDisplayText(customer.name);
  const formattedOwner = formatOwnerLabel(customer.owner_name);
  const ownerHint =
    options?.hasDuplicateName && formattedOwner
      ? `负责:${formattedOwner}`
      : "";
  const parts = dedupeDisplayParts(
    [
      customer.customer_code,
      customer.company_name,
      customer.contact_name,
      customer.country,
      ownerHint,
      options?.hasDuplicateName ? customer.email : "",
      customer.phone || customer.email,
    ],
    [primary],
  );
  return parts.join(" · ");
}

/**
 * Formats the single-line label inside SupplierCombobox without repeating
 * `name · name`.
 */
export function formatSupplierSelectedLabel(
  supplier: SupplierDisplayLike,
): string {
  const primary =
    cleanDisplayText(supplier.name) ||
    cleanDisplayText(supplier.company_name) ||
    cleanDisplayText(supplier.supplier_code);
  if (!primary) return "";
  const distinctCompany = getDistinctCompanyName(primary, supplier.company_name);
  const extras = dedupeDisplayParts(
    [distinctCompany || supplier.supplier_code],
    [primary],
  ).slice(0, 1);
  return extras.length > 0 ? `${primary} · ${extras.join(" · ")}` : primary;
}

/** Formats supplier dropdown subtitle without repeating supplier.name. */
export function formatSupplierSubtitle(
  supplier: SupplierDisplayLike,
): string {
  const primary = cleanDisplayText(supplier.name);
  return dedupeDisplayParts(
    [
      supplier.supplier_code,
      supplier.company_name,
      supplier.contact_name,
      supplier.phone || supplier.whatsapp,
    ],
    [primary],
  ).join(" · ");
}
