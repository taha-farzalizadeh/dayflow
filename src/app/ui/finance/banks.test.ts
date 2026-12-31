import { expect, it } from 'vitest';
import { banks, findBank } from './banks';

it('provides usable colors and unique bilingual bank names', () => {
  for (const bank of banks) {
    expect(bank[2]).toMatch(/^#[a-f0-9]{6}$/);
    expect(findBank(bank[0])).toBe(bank);
    expect(findBank(bank[1])).toBe(bank);
  }
});
it('normalizes Persian and English names but leaves custom banks alone', () => {
  expect(findBank('بانک ملت')?.[2]).toBe('#d12236');
  expect(findBank('BANK MELLAT')).toBe(findBank('ملت'));
  expect(findBank('بانک محلی')).toBeUndefined();
});
