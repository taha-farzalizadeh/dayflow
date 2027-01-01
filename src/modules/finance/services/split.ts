import { assertSafeMinor, sumMinor } from '../../../core/domain/money';

export type Split = {
  mode: 'equal' | 'amount' | 'percent';
  people: { name: string; value: number }[];
  calendar: 'jalali' | 'gregorian';
};

// Percentage values are basis points. Assign any indivisible remainder to the payer.
export function allocate(total: number, { mode, people }: Pick<Split, 'mode' | 'people'>) {
  assertSafeMinor(total);
  if (total <= 0 || !people.length) throw Error('invalidExpense');
  const divisor = BigInt(people.length + 1);
  let cumulative = 0n;
  const shares = people.map(({ name, value }) => {
    assertSafeMinor(value);
    if (value < 0) throw Error('invalidExpense');
    const before = cumulative;
    cumulative += BigInt(value);
    const portion = (points: bigint) => (BigInt(total) * points) / 10000n;
    if (mode === 'percent' && cumulative > 10000n) throw Error('invalidExpense');
    const amountMinor =
      mode === 'equal'
        ? Number(BigInt(total) / divisor)
        : mode === 'percent'
        ? Number(portion(cumulative) - portion(before))
        : value;
    if (amountMinor <= 0) throw Error('invalidExpense');
    return { name: name.trim(), amountMinor };
  });
  const own = total - sumMinor(shares.map((s) => s.amountMinor));
  if (own < 0) throw Error('invalidExpense');
  return { own, shares };
}
