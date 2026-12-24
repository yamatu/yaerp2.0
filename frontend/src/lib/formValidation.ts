/**
 * Shared required-field visual highlighting & scroll-to-first-invalid helpers.
 *
 * Design principles:
 * 1. Proactive missing cue (`REQUIRED_MISSING_RING_CLASS`): unfilled required
 *    controls display a crisp rose border + subtle rose tint so users see at a
 *    glance what still needs filling, and revert to clean normal styling the
 *    moment a valid value is provided.
 * 2. Submit error highlight (`REQUIRED_ERROR_RING_CLASS`): stronger red border
 *    + ring activated when validation fails on submit/advance.
 * 3. Uses Tailwind v4 `!` modifier on border/bg/ring tokens so red states
 *    always beat default slate border utilities regardless of CSS emission order.
 */

export const REQUIRED_MISSING_RING_CLASS =
  "border-rose-400! bg-rose-50/30! hover:border-rose-500! focus:border-rose-500! focus:bg-white! focus:ring-2 focus:ring-rose-500/20!";

export const REQUIRED_ERROR_RING_CLASS =
  "border-rose-500! bg-rose-50/45! ring-2 ring-rose-500/20! hover:border-rose-600! focus:border-rose-600! focus:bg-white! focus:ring-2 focus:ring-rose-500/25!";

export const REQUIRED_NORMAL_RING_CLASS =
  "border-slate-200 bg-white hover:border-slate-300 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12";

export const FIELD_FLASH_CLASS = "yaerp-field-flash";

export interface RequiredFieldClassOptions {
  /** Field is required and currently empty / incomplete. */
  missing?: boolean;
  /** Field has an active validation error (typically after submit or blur). */
  error?: boolean;
  /** Border/bg/focus classes to use when the field is valid or disabled. */
  normalClass?: string;
  /** Disabled inputs never display missing/error highlights. */
  disabled?: boolean;
}

export function requiredFieldClass({
  missing = false,
  error = false,
  normalClass = REQUIRED_NORMAL_RING_CLASS,
  disabled = false,
}: RequiredFieldClassOptions = {}): string {
  if (disabled) return normalClass;
  if (error) return REQUIRED_ERROR_RING_CLASS;
  if (missing) return REQUIRED_MISSING_RING_CLASS;
  return normalClass;
}

export interface RequiredFieldDataAttrs {
  "aria-invalid"?: true;
  "data-field-error"?: "true";
  "data-field-missing"?: "true";
}

export function requiredFieldDataAttrs(
  invalid: boolean,
  missing = false,
): RequiredFieldDataAttrs {
  const attrs: RequiredFieldDataAttrs = {};
  if (invalid) {
    attrs["aria-invalid"] = true;
    attrs["data-field-error"] = "true";
  }
  if (missing) {
    attrs["data-field-missing"] = "true";
  }
  return attrs;
}

export function isBlank(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return Number.isNaN(value);
  return value.trim().length === 0;
}

export function isPositiveNumber(
  value: string | number | null | undefined,
): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string" && value.trim().length === 0) return false;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num > 0;
}

export function isNonNegativeNumber(
  value: string | number | null | undefined,
): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string" && value.trim().length === 0) return false;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num >= 0;
}

export function collectMissingCount(
  checks: ReadonlyArray<boolean | null | undefined>,
): number {
  let count = 0;
  for (const isMissing of checks) {
    if (isMissing) count += 1;
  }
  return count;
}

const FOCUSABLE_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isElementVisible(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).disabled) return false;
  if (el.getAttribute?.("aria-hidden") === "true") return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    try {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
    } catch {
      // Ignore synthetic/detached nodes in non-browser environments.
    }
  }
  if (typeof el.getClientRects === "function") {
    return el.getClientRects().length > 0;
  }
  return true;
}

function resolveFocusableTarget(el: HTMLElement): HTMLElement {
  const tag = (el.tagName || "").toUpperCase();
  if (
    (tag === "INPUT" ||
      tag === "SELECT" ||
      tag === "TEXTAREA" ||
      tag === "BUTTON") &&
    !(el as HTMLInputElement).disabled
  ) {
    return el;
  }
  if (typeof el.querySelector === "function") {
    const inner = el.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    if (inner) return inner;
  }
  return el;
}

export interface ScrollInvalidOptions {
  /** When true, prioritize `[data-field-missing="true"]` before error attributes. */
  preferMissing?: boolean;
  /** Duration in ms to keep the `yaerp-field-flash` animation class. */
  flashMs?: number;
}

/**
 * Finds the first invalid (or missing) required field within `root` (defaults
 * to `document`), smoothly scrolls it into center view, focuses it (or its
 * inner focusable control), and triggers a brief rose attention pulse.
 */
export function scrollAndFocusFirstInvalid(
  root?: ParentNode | null,
  options?: ScrollInvalidOptions,
): HTMLElement | null {
  const scope: ParentNode | null =
    root ?? (typeof document !== "undefined" ? document : null);
  if (!scope || typeof scope.querySelectorAll !== "function") return null;

  const errorSelector = '[data-field-error="true"], [aria-invalid="true"]';
  const missingSelector = '[data-field-missing="true"]';

  const findBest = (selector: string): HTMLElement | null => {
    const candidates = Array.from(scope.querySelectorAll<HTMLElement>(selector));
    if (candidates.length === 0) return null;
    for (const candidate of candidates) {
      if (isElementVisible(candidate)) return candidate;
    }
    return candidates.find((candidate) => !(candidate as HTMLInputElement).disabled) ?? candidates[0] ?? null;
  };

  const target = options?.preferMissing
    ? findBest(missingSelector) ?? findBest(errorSelector)
    : findBest(errorSelector) ?? findBest(missingSelector);

  if (!target) return null;

  if (typeof target.scrollIntoView === "function") {
    target.scrollIntoView({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });
  }

  const focusable = resolveFocusableTarget(target);
  if (focusable && typeof focusable.focus === "function") {
    try {
      focusable.focus({ preventScroll: true });
    } catch {
      focusable.focus();
    }
  }

  const flashTarget = focusable ?? target;
  if (flashTarget.classList) {
    flashTarget.classList.remove(FIELD_FLASH_CLASS);
    // Reading offsetWidth forces a reflow so repeated clicks replay the animation.
    void flashTarget.offsetWidth;
    flashTarget.classList.add(FIELD_FLASH_CLASS);
    const duration = options?.flashMs ?? 900;
    if (typeof setTimeout === "function") {
      setTimeout(() => {
        flashTarget.classList.remove(FIELD_FLASH_CLASS);
      }, duration);
    }
  }

  return focusable ?? target;
}

/**
 * Schedules `scrollAndFocusFirstInvalid` on the next animation frame so React
 * state updates (setting `aria-invalid` / `data-field-error`) flush to the DOM
 * before querying and focusing the first invalid control.
 */
export function focusFirstInvalidAfterRender(
  rootOrGetter?: ParentNode | (() => ParentNode | null) | null,
  options?: ScrollInvalidOptions,
): void {
  const run = () => {
    const root =
      typeof rootOrGetter === "function" ? rootOrGetter() : rootOrGetter;
    scrollAndFocusFirstInvalid(root, options);
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(run);
  } else if (typeof setTimeout === "function") {
    setTimeout(run, 0);
  } else {
    run();
  }
}
