import { describe, expect, it } from 'vitest';
import type { ShoppingItem } from './schemas';
import {
  buildSuggestions, categorizeItem, computeListTotals, findOpenDuplicate,
  lineTotalMinor, normalizeItemName, sameItemName,
} from './shopping-rules';

function item(overrides: Partial<ShoppingItem> & Pick<ShoppingItem, 'name' | 'checked'>): ShoppingItem {
  return {
    id: `item-${Math.random().toString(36).slice(2)}`,
    createdAt: 1, updatedAt: 1, deletedAt: null, rev: 1, dirty: 1,
    listId: 'list-1', sortOrder: 0,
    ...overrides,
  };
}

describe('shopping-rules · name normalization & duplicates', () => {
  it('normalizes whitespace and compares case-insensitively', () => {
    expect(normalizeItemName('  fresh   basil  ')).toBe('fresh basil');
    expect(sameItemName('Milk', ' milk ')).toBe(true);
    expect(sameItemName('milk', 'almond milk')).toBe(false);
  });

  it('finds only UNCHECKED duplicates (re-buying a finished item is fine)', () => {
    const list = [
      item({ name: 'Milk', checked: true }),
      item({ name: 'Bread', checked: false }),
    ];
    expect(findOpenDuplicate(list, 'bread')).toBe('Bread');
    expect(findOpenDuplicate(list, 'milk')).toBeUndefined(); // already bought
    expect(findOpenDuplicate(list, 'eggs')).toBeUndefined();
  });
});

describe('shopping-rules · auto-categorization', () => {
  it('maps English and Persian keywords to categories', () => {
    expect(categorizeItem('Whole Milk')).toBe('dairy');
    expect(categorizeItem('تخم مرغ')).toBe('dairy'); // eggs
    expect(categorizeItem('نان سنگک')).toBe('bakery');
    expect(categorizeItem('برنج ایرانی')).toBe('pantry');
    expect(categorizeItem('chicken breast')).toBe('meat');
    expect(categorizeItem('unknown gadget')).toBeUndefined();
  });
});

describe('shopping-rules · cost math', () => {
  it('line totals default qty to 1 and price to 0', () => {
    expect(lineTotalMinor(item({ name: 'x', checked: false, estimatedPriceMinor: 5_000 }))).toBe(5_000);
    expect(lineTotalMinor(item({ name: 'x', checked: false, qty: 3, estimatedPriceMinor: 2_500 }))).toBe(7_500);
    expect(lineTotalMinor(item({ name: 'x', checked: false }))).toBe(0);
    // Fractional quantities round to whole minor units.
    expect(lineTotalMinor(item({ name: 'x', checked: false, qty: 1.5, estimatedPriceMinor: 1_001 }))).toBe(1_502);
  });

  it('list totals split everything vs still-to-buy', () => {
    const items = [
      item({ name: 'a', checked: false, estimatedPriceMinor: 10_000 }),
      item({ name: 'b', checked: true, qty: 2, estimatedPriceMinor: 3_000 }),
      item({ name: 'c', checked: false }),
    ];
    expect(computeListTotals(items)).toEqual({
      totalEstimatedMinor: 16_000,
      remainingEstimatedMinor: 10_000,
      itemCount: 3,
      checkedCount: 1,
    });
  });
});

describe('shopping-rules · autocomplete suggestions', () => {
  const pool = ['lavash', 'lemon', 'milk', 'whole milk', 'olive oil'];

  it('prefix matches outrank substring matches; results dedupe by case', () => {
    const result = buildSuggestions(pool, 'l', 8);
    // Prefix hits first (pool order), then substring hits ('l' in milk etc.).
    expect(result.map((s) => s.name)).toEqual(['lavash', 'lemon', 'milk', 'whole milk', 'olive oil']);
    expect(result.slice(0, 2).every((s) => s.rank === 'prefix')).toBe(true);
    expect(result.slice(2).every((s) => s.rank === 'contains')).toBe(true);

    const mid = buildSuggestions(['milk shake', 'balloon', 'milk'], 'il', 8);
    // No prefix hits → substring matches in pool order ('milk shake' leads).
    expect(mid[0]).toMatchObject({ name: 'milk shake', rank: 'contains' });
  });

  it('empty query returns the pool in order; limit caps results', () => {
    expect(buildSuggestions(pool, '').map((s) => s.name)).toEqual(pool);
    expect(buildSuggestions(pool, '', 2)).toHaveLength(2);
    const dupes = buildSuggestions(['Milk', 'milk', 'MILK'], '', 8);
    expect(dupes).toHaveLength(1);
  });
});