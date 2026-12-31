import { it, expect } from 'vitest';
import { freshDb, seedAccount } from '../test/factories';
import { createFinanceService, accountBalance } from '../modules/finance';
import { createShoppingService } from '../modules/shopping';
import { purchase } from './purchase';
import { flows } from '../modules/finance/queries/analytics';
import { readBudgetData, spending } from '../modules/finance/queries/budgeting';
it('posts a checked purchase once across ledger, budgets and reports', async () => {
  const db = freshDb(),
    finance = createFinanceService(db),
    shop = createShoppingService(db);
  const a = await seedAccount(finance, { name: 'A' }),
    list = await shop.createList('Week'),
    item = await shop.addItem(list.id, { name: 'Fruit' });
  const day = '2026-12-30';
  await expect(purchase(db, item.id, 'bad', 100, day)).rejects.toThrow();
  expect((await shop.items.get(item.id))?.checked).toBe(false);
  const post = () => purchase(db, item.id, a.id, 100, day);
  const results = await Promise.allSettled([post(), post()]);
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const rows = await finance.transactions.getAll();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.shoppingItemId).toBe(item.id);
  expect(await shop.items.get(item.id)).toMatchObject({ checked: true, transactionId: rows[0]?.id });
  expect(await accountBalance(db, a.id)).toBe(-100);
  expect(flows(rows).expenses).toBe(100);
  expect(
    flows(spending(await readBudgetData(db), a.currency).matching({ start: day, end: day })).expenses,
  ).toBe(100);
});

it('charges a basket once and retains the expense after deleting items and the list', async () => {
  const db = freshDb(),
    finance = createFinanceService(db),
    shop = createShoppingService(db);
  const account = await seedAccount(finance, { name: 'Cash' });
  const list = await shop.createList('Shop');
  const a = await shop.addItem(list.id, { name: 'Bread' });
  const b = await shop.addItem(list.id, { name: 'Milk' });
  const c = await shop.addItem(list.id, { name: 'Tea' });
  const post = (ids: string[]) => purchase(db, ids, account.id, 1200, '2026-12-30');
  const tx = await post([a.id, b.id]);
  for (const x of [a, b])
    expect(await shop.items.get(x.id)).toMatchObject({ checked: true, transactionId: tx });
  await expect(post([c.id, b.id])).rejects.toThrow();
  expect((await shop.items.get(c.id))?.checked).toBe(false);
  await shop.removeItem(a.id);
  expect(await shop.listItems(list.id)).toHaveLength(2);
  await shop.deleteList(list.id);
  expect(await shop.listLists()).toHaveLength(0);
  expect(await finance.transactions.getAll()).toHaveLength(1);
  expect(await accountBalance(db, account.id)).toBe(-1200);
});
