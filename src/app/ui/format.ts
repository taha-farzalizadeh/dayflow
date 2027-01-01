import {
  formatScaled,
  formatAmountMinor,
  currencyExponent,
} from "../../core/domain/money";
import type { CurrencyCode } from "../../core/domain/types";
import { jalaaliMonthLength, toJalaali } from "jalaali-js";
import type { Lang } from "./i18n";
import { localeFor } from "./i18n";
import type { UiPrefs } from "./prefs";

/**
 * Central display formatting (doc 09): money delegates to core's
 * formatAmountMinor (single source of truth for minor-unit math); dates
 * render Gregorian + Jalali pairs with the numeral system applied via Intl
 * centrally — never ad-hoc digit maps. All functions are pure & testable.
 */

export interface FormatCtx {
  jalali?: boolean;
  h12?: boolean;
  lang: Lang;
  numerals: UiPrefs["numerals"];
}

export function ctxFromPrefs(prefs: UiPrefs): FormatCtx {
  return {
    jalali: prefs.jalali,
    h12: prefs.h12,
    lang: prefs.lang,
    numerals: prefs.numerals,
  };
}

/** Money display. Sign is preserved; callers colorize by semantic kind. */
export function fmtMoney(
  amountMinor: number,
  currency: CurrencyCode,
  ctx: FormatCtx,
): string {
  const formatted = formatAmountMinor(amountMinor, currency, {
    locale: localeFor(ctx.lang),
    numerals: ctx.numerals,
  });
  return formatted.slice(0, -3) + currencyLabel(currency, ctx.lang);
}

export function currencyLabel(code: CurrencyCode, lang: Lang) {
  const fa = {
    IRR: "ریال",
    USD: "دلار آمریکا",
    EUR: "یورو",
    GBP: "پوند",
    AED: "درهم",
    TRY: "لیر ترکیه",
  };
  return lang === "fa" ? fa[code] : code;
}

/** Render an integer with the active numeral system (grouping off). */
export function digits(n: number, ctx: FormatCtx): string {
  return new Intl.NumberFormat(localeFor(ctx.lang), {
    numberingSystem: ctx.numerals,
    useGrouping: false,
  }).format(n);
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function partsFromDateKey(dateKey: string): DateParts {
  const [y, m, d] = dateKey.split("-").map(Number);
  return { year: y ?? 1970, month: m ?? 1, day: d ?? 1 };
}

function partsFromEpoch(epochMs: number): DateParts {
  const dt = new Date(epochMs);
  return {
    year: dt.getFullYear(),
    month: dt.getMonth() + 1,
    day: dt.getDate(),
  };
}

export interface DualDate {
  gregorian: string;
  jalali: string;
}

/**
 * Dual-calendar date display. Input accepts a business DateKey ('YYYY-MM-DD',
 * parsed at UTC noon to dodge timezone drift) or an epoch instant (rendered
 * in the runtime local zone — event times).
 */
export function fmtDualDate(input: string | number, ctx: FormatCtx): DualDate {
  const parts =
    typeof input === "number" ? partsFromEpoch(input) : partsFromDateKey(input);
  const utcNoon = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day, 12),
  );
  const gregorian = new Intl.DateTimeFormat(localeFor(ctx.lang), {
    calendar: "gregory",
    numberingSystem: ctx.numerals,
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(utcNoon);

  const j = toJalaali(parts.year, parts.month, parts.day);
  const jalali = [
    digits(j.jy, ctx),
    digits(j.jm, ctx),
    digits(Math.min(j.jd, jalaaliMonthLengthSafe(j.jy, j.jm)), ctx),
  ].join("/");

  return { gregorian, jalali };
}

/** jalaali-js month length guard (keeps invalid future years from throwing). */
function jalaaliMonthLengthSafe(jy: number, jm: number): number {
  try {
    return jalaaliMonthLength(jy, jm);
  } catch {
    return 30;
  }
}

/** Weekday name for a DateKey in the active locale. */
export function fmtWeekday(dateKey: string, ctx: FormatCtx): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat(localeFor(ctx.lang), {
    numberingSystem: ctx.numerals,
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12)));
}

/** Bare number with grouping + active numerals (no currency suffix). */
export function fmtPlainNumber(n: number, ctx: FormatCtx): string {
  return new Intl.NumberFormat(localeFor(ctx.lang), {
    numberingSystem: ctx.numerals,
    maximumFractionDigits: 2,
  }).format(n);
}

export { currencyExponent };
export function fmtToman(rials: number, ctx: FormatCtx): string {
  const fraction = rials % 10 !== 0;
  const amount = fraction ? rials : Number(BigInt(rials) / 10n);
  return formatScaled(amount, fraction ? 1 : 0, {
    locale: localeFor(ctx.lang),
    numerals: ctx.numerals,
  });
}
