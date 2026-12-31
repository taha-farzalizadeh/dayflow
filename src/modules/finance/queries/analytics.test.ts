import { it, expect } from 'vitest';
import { ranges, flows, csv } from './analytics';
import type { Transaction } from '../domain/schemas';
it('separates transfers and nets fees and refunds', () => {
  const entries = [
    ['opening', 150000000],
    ['transfer', 50000000],
    ['transfer', -50000000],
    ['income', 200000000],
    ['expense', -90000000],
    ['expense', -1000000],
    ['refund', 5000000],
  ];
  expect(flows(entries.map(([kind, amountMinor]) => ({ kind, amountMinor })) as Transaction[])).toEqual({
    income: 200000000,
    expenses: 86000000,
    net: 114000000,
  });
});
it('compares complete Jalali leap years and months', () => {
  const day = '2025-03-20';
  const range = (key: 'year' | 'today') => ranges(key, day, true, { start: day, end: day }, day);
  expect(range('year')).toMatchObject({ start: '2024-03-20', end: day });
  expect(range('today')).toMatchObject({ start: '2025-02-19', end: day, prior: { end: '2025-02-18' } });
});
it('protects user text and keeps signed amounts numeric', () => {
  expect(csv([[' =1', '@x', '"فارسی"', { decimal: '-0.01' }]])).toBe(
    '\uFEFF"\' =1","\'@x","""فارسی""",-0.01',
  );
});
