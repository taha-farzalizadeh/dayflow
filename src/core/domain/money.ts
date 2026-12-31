import { DomainError } from './errors';
import type { CurrencyCode } from './types';

/**
 * Money is ALWAYS integer minor units (ADR-003). IRR has exponent 0
 * (the Rial itself is the minor unit); Toman is a display concern only.
 * This module is the single place money math exists.
 */
const EXPONENTS: Record<CurrencyCode, number> = {
  IRR: 0, USD: 2, EUR: 2, GBP: 2, AED: 2, TRY: 2,
};

export function assertSafeMinor(n: number): void {
  if (!Number.isSafeInteger(n)) {
    throw new DomainError('UNSAFE_MONEY', `Amount ${n} is not a safe integer`);
  }
}

/** Normalize Persian/Arabic digits and separators to ASCII. */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬،,\s]/g, '');
}

/**
 * Parse a user-entered decimal string into integer minor units.
 * String-based (no float multiplication); excess precision is rejected,
 * never silently rounded — silent rounding is financial data corruption.
 */
export function toMinor(input: string, currency: CurrencyCode): number {
  const cleaned = normalizeDigits(input);
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw new DomainError('INVALID_AMOUNT', `Not a valid amount: "${input}"`);
  }
  const negative = cleaned.startsWith('-');
  const [whole = '0', frac = ''] = cleaned.replace('-', '').split('.');
  const exp = EXPONENTS[currency];
  if (frac.length > exp) {
    throw new DomainError(
      'INVALID_AMOUNT',
      `More than ${exp} decimal places for ${currency}: "${input}"`,
    );
  }
  const fracPadded = frac.padEnd(exp, '0');
  const minor = Number(whole) * 10 ** exp + (exp > 0 ? Number(fracPadded) : 0);
  assertSafeMinor(minor);
  return negative ? -minor : minor;
}

/** Sum of signed deltas with a safe-integer guard on the result. */
export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    assertSafeMinor(v);
    total += v;
  }
  assertSafeMinor(total);
  return total;
}

/**
 * Convert a positive user amount + kind into a signed ledger delta.
 * 'opening' may be negative (e.g. carried credit-card debt).
 */
export function toDelta(
  kind: 'income' | 'expense' | 'opening',
  amountMinor: number,
): number {
  assertSafeMinor(amountMinor);
  if (kind === 'opening') {
    if (amountMinor === 0) {
      throw new DomainError('INVALID_AMOUNT', 'Opening balance cannot be zero');
    }
    return amountMinor;
  }
  if (amountMinor <= 0) {
    throw new DomainError('INVALID_AMOUNT', `${kind} amount must be positive`);
  }
  return kind === 'expense' ? -amountMinor : amountMinor;
}

// ─── Display formatting (UI layer entry point; math still lives above) ──────

/** Minor-unit exponent for a currency (IRR 0, USD/EUR/… 2). */
export function currencyExponent(currency: CurrencyCode): number {
  return EXPONENTS[currency];
}

export interface FormatAmountOptions {
  /** BCP-47 locale for grouping separators (default 'en-US'). */
  locale?: string;
  /** Numeral system — 'arabext' renders Persian digits centrally (doc 09). */
  numerals?: 'latn' | 'arabext';
}

/**
 * Format a SIGNED minor-unit amount for display. Accepts negatives (balances
 * render with a minus sign). Currency is shown as its ISO code suffix to stay
 * unambiguous across locales; callers isolate it with dir="ltr" inside RTL.
 */
export function formatAmountMinor(
  amountMinor: number,
  currency: CurrencyCode,
  options: FormatAmountOptions = {},
): string {
  assertSafeMinor(amountMinor);
  return formatScaled(amountMinor, EXPONENTS[currency], options) + ' ' + currency;
}

/** Format integer units without rounding large values through a floating-point quotient. */
export function formatScaled(amount: number, exponent: number, options: FormatAmountOptions): string {
  assertSafeMinor(amount);
  const scale = 10n ** BigInt(exponent);
  const whole = BigInt(amount) / scale;
  const remainder = BigInt(Math.abs(amount)) % scale;
  const fmt = new Intl.NumberFormat(options.locale ?? 'en-US', {
    numberingSystem: options.numerals ?? 'latn',
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  const fraction = new Intl.NumberFormat(options.locale ?? 'en-US', {
    numberingSystem: options.numerals ?? 'latn',
    minimumIntegerDigits: Math.max(1, exponent),
    useGrouping: false,
  }).format(remainder);
  return fmt.formatToParts(amount < 0 && !whole ? -0 : whole)
    .map(part => part.type === 'fraction' ? fraction : part.value).join('');
}

/** Convert decimal Toman directly to integer rials, including tenths. */
export function parseDisplayAmount(value: string, currency: CurrencyCode, toman: boolean) {
  const input = normalizeDigits(value || '0').replace('٫', '.');
  if (currency !== 'IRR' || !toman) return toMinor(input, currency);
  const match = /^(-?\d+)(?:\.(\d))?$/.exec(input);
  if (!match) throw new DomainError('INVALID_AMOUNT', 'Invalid Toman amount');
  return toMinor(match[1]! + (match[2] ?? '0'), 'IRR');
}
