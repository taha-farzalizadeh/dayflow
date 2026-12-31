import { rwTransaction } from '../core/db/transaction';
import type { DayflowDB } from '../core/db/database';
import { createShoppingService } from '../modules/shopping';
import { createFinanceService } from '../modules/finance';

export function purchase(
  db: DayflowDB,
  id: string | string[],
  accountId: string,
  amountMinor: number,
  date: string,
  categoryId?: string,
) {
  return rwTransaction(
    db,
    ['shoppingItems', 'shoppingLists', 'accounts', 'transactions', 'categories'],
    async () => {
      const shop = createShoppingService(db),
        finance = createFinanceService(db);
      const ids = typeof id === 'string' ? [id] : id;
      if (
        !ids.length ||
        new Set(ids).size !== ids.length ||
        !Number.isSafeInteger(amountMinor) ||
        amountMinor <= 0
      )
        throw Error();
      const items = await Promise.all(
        ids.map(async (key) => {
          const item = await shop.items.get(key);
          if (!item || item.deletedAt || item.transactionId) throw Error();
          return item;
        }),
      );
      const first = items[0]!;
      if (items.some((x) => x.listId !== first.listId)) throw Error();
      const names = items.map((x) => x.name).join('، ');
      const tx = await finance.recordEntry({
        accountId,
        date,
        kind: 'expense',
        amountMinor,
        categoryId,
        note: names,
      });
      await finance.transactions.update(tx.id, { shoppingItemId: first.id, payee: names });
      for (const key of ids) await shop.recordPurchase(key, { transactionId: tx.id });
      return tx.id;
    },
  );
}
