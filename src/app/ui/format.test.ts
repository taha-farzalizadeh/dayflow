import { describe, expect, it } from 'vitest';
import { fmtDualDate, fmtMoney, fmtPlainNumber } from './format';
import { formatAmountMinor } from '../../core/domain/money';

const EN = { lang: 'en' as const, numerals: 'latn' as const };
const FA = { lang: 'fa' as const, numerals: 'arabext' as const };
const FA_LATN = { lang: 'fa' as const, numerals: 'latn' as const };

/** Strip grouping separators; keep only Unicode digits (any script). */
function digitsOnly(input: string): string {
  return input.replace(/\P{Nd}/gu, '');
}

describe('format · money (delegates to core formatAmountMinor)', () => {
  it('IRR keeps zero decimals; USD shows two', () => {
    expect(fmtMoney(120_000, 'IRR', EN)).toBe(formatAmountMinor(120_000, 'IRR'));
    expect(fmtMoney(120_000, 'IRR', EN)).toContain('120,000');
    expect(fmtMoney(1_234, 'USD', EN)).toContain('12.34');
  });

  it('Persian numerals render centrally via Intl (never ad-hoc maps)', () => {
    const persian = fmtMoney(1200, 'IRR', FA);
    expect(digitsOnly(persian)).toBe('۱۲۰۰'); // ۱۲۰۰ (separator stripped)
    expect(persian).not.toMatch(/[0-9]/);      // proof: NO ASCII digits remain
    expect(persian).toContain('ریال');
  });

  it('negative amounts keep their sign for balance displays', () => {
    expect(fmtMoney(-5_000, 'IRR', EN)).toContain('-');
    expect(fmtMoney(-5_000, 'IRR', EN)).toContain('5,000');
  });
});

describe('format · dual-calendar dates', () => {
  it('renders Gregorian + Jalali pairs deterministically', () => {
    const en = fmtDualDate('2026-12-30', EN);
    const fa = fmtDualDate('2026-12-30', FA);
    expect(en.gregorian).toContain('2026');
    expect(fa.gregorian).toContain('۲۰۲۶');
    expect(en.jalali).toBe('1405/10/9'); // 2026-12-30 = 10 Dey 1405 (verified cycle)
    expect(fa.jalali).toMatch(/^۱۴۰۵/);
    // Same instant, different numeral systems → identical digit values.
    const faLatn = fmtDualDate('2026-12-30', FA_LATN);
    expect(faLatn.jalali).toBe(en.jalali);
  });

  it('accepts epoch instants too', () => {
    const epoch = Date.UTC(2026, 11, 30, 12);
    expect(fmtDualDate(epoch, EN).jalali).toMatch(/^\d{4}\//);
  });
});

describe('format · plain numbers', () => {
  it('groups with the active locale and numeral system', () => {
    expect(fmtPlainNumber(1234567, EN)).toBe('1,234,567');
    expect(digitsOnly(fmtPlainNumber(1234567, FA))).toBe('۱۲۳۴۵۶۷');
    expect(fmtPlainNumber(1234567, FA)).not.toMatch(/[0-9]/);
  });
});