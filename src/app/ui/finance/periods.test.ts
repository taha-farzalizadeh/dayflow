import { expect, it } from 'vitest';
import {parseDisplayAmount as opening} from '../../../core/domain/money'
import { month } from './periods';
it('uses inclusive month boundaries across Nowruz and leap days', () => {
  expect(month('2025-03-20', true)).toEqual({
    key: 'jalali:1403-12',
    start: '2025-02-19',
    end: '2025-03-20',
    length: 30,
  });
  expect(month('2025-03-21', true).key).toBe('jalali:1404-01');
  expect(month('2024-02-03', false).end).toBe('2024-02-29');
});
it('converts decimal Toman exactly without changing other currencies', () => {
  expect(opening('۱۲٬۳۴۵٫۶', 'IRR', true)).toBe(123456);
  expect(opening('-0.1', 'IRR', true)).toBe(-1);
  expect(opening('1.23', 'USD', true)).toBe(123);
  expect(() => opening('1.23', 'IRR', true)).toThrow();
  expect(() => opening('2.1', 'IRR', false)).toThrow();
});
