import { describe, expect, it } from 'vitest';
import { isDomainError } from './errors';
import { normalizeDigits, sumMinor, toDelta, toMinor } from './money';
import { uuidv7 } from './ids';

describe('money: integer minor units', () => {
  it('parses IRR whole units (exponent 0) with separators', () => {
    expect(toMinor('12,500', 'IRR')).toBe(12500);
    expect(toMinor('12500', 'IRR')).toBe(12500);
  });

  it('parses Persian digits and Persian thousands separator', () => {
    expect(normalizeDigits('۱۲٬۵۰۰')).toBe('12500');
    expect(toMinor('۱۲٬۵۰۰', 'IRR')).toBe(12500);
  });

  it('parses 2-decimal currencies without float error', () => {
    expect(toMinor('12.34', 'USD')).toBe(1234);
    expect(toMinor('0.1', 'USD')).toBe(10);
    expect(toMinor('19.99', 'EUR')).toBe(1999);
  });

  it('rejects excess precision instead of silently rounding', () => {
    expect(() => toMinor('1.234', 'USD')).toThrowError(/decimal places/);
    expect(() => toMinor('1.5', 'IRR')).toThrowError(/decimal places/);
  });

  it('rejects garbage and unsafe magnitudes', () => {
    expect(() => toMinor('12abc', 'IRR')).toThrowError(/Not a valid amount/);
    expect(() => toMinor('', 'IRR')).toThrowError(/Not a valid amount/);
    expect(() => toMinor('99999999999999999', 'IRR')).toThrowError(/safe integer/);
  });

  it('sums signed deltas with a safety guard', () => {
    expect(sumMinor([1000, -250, -750])).toBe(0);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrowError(/safe integer/);
    expect(() => sumMinor([1.5])).toThrowError(/safe integer/);
  });

  it('derives signed deltas from kind + positive magnitude', () => {
    expect(toDelta('income', 500)).toBe(500);
    expect(toDelta('expense', 500)).toBe(-500);
    expect(toDelta('opening', -500)).toBe(-500); // carried credit debt
    expect(() => toDelta('expense', -5)).toThrowError(/positive/);
    expect(() => toDelta('opening', 0)).toThrowError(/zero/);
  });
});

describe('ids: UUIDv7', () => {
  it('produces RFC-9562 v7 layout and time ordering', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true); // lexicographic order follows time
    expect(new Set([uuidv7(), uuidv7(), uuidv7()]).size).toBe(3);
  });
});

describe('errors', () => {
  it('isDomainError narrows by code', () => {
    const e = toMinorError();
    expect(isDomainError(e, 'INVALID_AMOUNT')).toBe(true);
    expect(isDomainError(e, 'NOT_FOUND')).toBe(false);
    expect(isDomainError(new Error('x'))).toBe(false);
  });
  function toMinorError(): unknown {
    try { toMinor('bad', 'IRR'); } catch (e) { return e; }
    throw new Error('expected throw');
  }
});
