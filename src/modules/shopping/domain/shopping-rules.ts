import { assertSafeMinor } from '../../../core/domain/money';
import type { ShoppingItem } from './schemas';

/**
 * Pure, framework-free rules for the SHOPPING module: name normalization,
 * duplicate detection, bilingual auto-categorization, cost math and
 * suggestion ranking. No Dexie, no async — unit-testable instantly.
 */

/** Normalize for comparison/dupe-checks: trim + collapse inner whitespace. */
export function normalizeItemName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** Case-insensitive equality on normalized names (duplicate detection key). */
export function sameItemName(a: string, b: string): boolean {
  return normalizeItemName(a).toLocaleLowerCase() === normalizeItemName(b).toLocaleLowerCase();
}

/** The active (unchecked) item in `items` matching `name`, if any. */
export function findOpenDuplicate(items: readonly Pick<ShoppingItem, 'name' | 'checked'>[], name: string): ShoppingItem['name'] | undefined {
  const hit = items.find((i) => !i.checked && sameItemName(i.name, name));
  return hit?.name;
}

// ─── Auto-categorization (small bilingual keyword map — deliberately tiny) ──

const CATEGORY_KEYWORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['dairy', ['milk', 'cheese', 'yogurt', 'butter', 'eggs', 'shir', ' شیر', 'پنیر', 'ماست', 'تخم']],
  ['produce', ['tomato', 'onion', 'cucumber', 'lettuce', 'apple', 'banana', 'sabzi', ' sabzi', 'میوه', 'سبزی', 'گوجه', 'پیاز', 'سیب']],
  ['bakery', ['bread', 'lavash', 'cake', 'nan', 'نان', 'لوش']],
  ['meat', ['chicken', 'beef', 'fish', 'goosht', 'مرغ', 'گوشت', 'ماهی']],
  ['pantry', ['rice', 'oil', 'sugar', 'pasta', 'برنج', 'روغن', 'شکر', 'ماکارونی', 'تن']],
  ['household', ['soap', 'detergent', 'tissue', 'diaper', 'مایع', 'پودر', 'دستمال', 'پوشک', 'شوینده']],
  ['beverages', ['tea', 'coffee', 'juice', 'chai', 'چای', 'قهوه', 'آبمیوه']],
  ['spices', ['salt', 'pepper', 'turmeric', 'namak', 'نمک', 'فلفل', 'زردچوبه']],
];

/** Guess a category from an item name; first keyword hit wins, else undefined. */
export function categorizeItem(name: string): string | undefined {
  const lower = ` ${normalizeItemName(name).toLocaleLowerCase()} `;
  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    if (keywords.some((kw) => lower.includes(kw.toLocaleLowerCase()))) return category;
  }
  return undefined;
}

// ─── Cost math ───────────────────────────────────────────────────────────────

/** Line total = qty (default 1) × per-unit estimated price (default 0). */
export function lineTotalMinor(item: Pick<ShoppingItem, 'qty' | 'estimatedPriceMinor'>): number {
  const price = item.estimatedPriceMinor ?? 0;
  assertSafeMinor(price);
  const qty = item.qty ?? 1;
  const total = Math.round(price * qty);
  assertSafeMinor(total);
  return total;
}

export interface ListTotals {
  /** Σ of every item's line total (what the full list should cost). */
  totalEstimatedMinor: number;
  /** Σ over unchecked items only (what is still to buy). */
  remainingEstimatedMinor: number;
  itemCount: number;
  checkedCount: number;
}

export function computeListTotals(items: readonly ShoppingItem[]): ListTotals {
  let totalEstimated = 0;
  let remainingEstimated = 0;
  let checkedCount = 0;
  for (const item of items) {
    const line = lineTotalMinor(item);
    totalEstimated += line;
    if (item.checked) checkedCount += 1;
    else remainingEstimated += line;
  }
  return {
    totalEstimatedMinor: totalEstimated,
    remainingEstimatedMinor: remainingEstimated,
    itemCount: items.length,
    checkedCount,
  };
}

// ─── Suggestions / autocomplete ──────────────────────────────────────────────

export interface Suggestion {
  name: string;
  /** 'prefix' beats 'contains' for keyboard-first entry. */
  rank: 'prefix' | 'contains';
}

/**
 * Rank a candidate pool for autocomplete: prefix matches first, then
 * substring matches, pool order breaking ties (favorites/recents lead).
 * Deduped case-insensitively; empty query returns the pool as-is.
 */
export function buildSuggestions(pool: readonly string[], query: string, limit = 8): Suggestion[] {
  const q = normalizeItemName(query).toLocaleLowerCase();
  const seen = new Set<string>();
  const out: Suggestion[] = [];

  const consider = (candidate: string, rank: Suggestion['rank']) => {
    const key = candidate.toLocaleLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: candidate, rank });
  };

  if (!q) {
    for (const candidate of pool) consider(candidate, 'contains');
    return out.slice(0, limit);
  }
  for (const candidate of pool) {
    if (normalizeItemName(candidate).toLocaleLowerCase().startsWith(q)) consider(candidate, 'prefix');
  }
  for (const candidate of pool) {
    if (normalizeItemName(candidate).toLocaleLowerCase().includes(q)) consider(candidate, 'contains');
  }
  return out.slice(0, limit);
}