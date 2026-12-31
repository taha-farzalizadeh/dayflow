import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { uuidv7 } from '../../../core/domain/ids';
import { freshDb } from '../../../test/factories';
import { createShoppingService } from './shopping.service';

function svc() {
  const db = freshDb();
  return { db, shopping: createShoppingService(db) };
}

describe('ShoppingService · lists', () => {
  it('creates, renames, archives and unarchives lists', async () => {
    const { shopping } = svc();
    const list = await shopping.createList(' Weekly   Shop ');
    expect(list.name).toBe('Weekly Shop');
    expect(list.archivedAt).toBeNull();

    const renamed = await shopping.renameList(list.id, 'Groceries');
    expect(renamed.name).toBe('Groceries');

    const archived = await shopping.archiveList(list.id);
    expect(archived.archivedAt).not.toBeNull();
    await expect(shopping.addItem(list.id, { name: 'x' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION')); // archived → frozen

    const restored = await shopping.unarchiveList(list.id);
    expect(restored.archivedAt).toBeNull();
  });

  it('deleteList tombstones the list AND its items atomically', async () => {
    const { db, shopping } = svc();
    const list = await shopping.createList('Doomed');
    await shopping.addItem(list.id, { name: 'thing' });
    await shopping.deleteList(list.id);
    expect(await shopping.lists.get(list.id)).toBeUndefined();
    expect(await db.table('shoppingItems').where('listId').equals(list.id).filter((r: { deletedAt: number | null }) => r.deletedAt === null).count()).toBe(0);
  });

  it('listLists hides templates by default and sorts archived last', async () => {
    const { shopping } = svc();
    await shopping.createList('Active');
    await shopping.createList('Old');
    await shopping.saveAsTemplate((await shopping.listLists())[0]!.id, 'Weekly template');
    await shopping.archiveList((await shopping.listLists().then((l) => l.find((x) => x.name === 'Old')!)).id);

    expect((await shopping.listLists()).map((l) => l.name)).toEqual(['Active', 'Old']);
    expect((await shopping.listLists({ includeTemplates: true })).map((l) => l.name))
      .toContain('Weekly template');
  });
});

describe('ShoppingService · fast item entry', () => {
  it('name-only adds auto-categorize and append with increasing sortOrder', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('Main');
    const milk = await shopping.addItem(list.id, { name: ' Milk ' });
    expect(milk.name).toBe('Milk');
    expect(milk.category).toBe('dairy');
    expect(milk.sortOrder).toBe(0);

    const bread = await shopping.addItem(list.id, { name: 'nan', qty: 2, unit: 'pc', estimatedPriceMinor: 1_500 });
    expect(bread.category).toBe('bakery');
    expect(bread.sortOrder).toBe(1);
    expect((await shopping.listItems(list.id)).map((i) => i.name)).toEqual(['Milk', 'nan']);
  });

  it('duplicate unchecked items are rejected; checked ones and force bypass it', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('Dupes');
    await shopping.addItem(list.id, { name: 'milk' });

    await expect(shopping.addItem(list.id, { name: 'MILK' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'DUPLICATE_ITEM'));

    await shopping.checkItem((await shopping.listItems(list.id))[0]!.id);
    await shopping.addItem(list.id, { name: 'milk' }); // re-buy after finishing ✓

    await expect(shopping.addItem(list.id, { name: 'milk', force: true })).resolves.toBeDefined();
  });

  it('addMany lands all items in one atomic pass', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('Bulk');
    const rows = await shopping.addMany(list.id, [
      { name: 'a' }, { name: 'b' }, { name: 'c' },
    ]);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.sortOrder)).toEqual([0, 1, 2]);
  });
});

describe('ShoppingService · one-tap completion & purchases', () => {
  it('checkItem stamps purchasedAt; unchecking clears it', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('L');
    const item = await shopping.addItem(list.id, { name: 'eggs' });

    const done = await shopping.checkItem(item.id);
    expect(done.checked).toBe(true);
    expect(done.purchasedAt).toBeGreaterThan(0);

    const reopened = await shopping.checkItem(item.id, false);
    expect(reopened.checked).toBe(false);
    expect(reopened.purchasedAt).toBeUndefined();
  });

  it('recordPurchase stores price/task/transaction links without wiping estimates', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('L');
    const item = await shopping.addItem(list.id, { name: 'rice', estimatedPriceMinor: 90_000 });
    const txId = uuidv7();
    const taskId = uuidv7();

    const purchased = await shopping.recordPurchase(item.id, { totalPriceMinor: 95_000, transactionId: txId, taskId });
    expect(purchased.checked).toBe(true);
    expect(purchased.estimatedPriceMinor).toBe(95_000);
    expect(purchased.transactionId).toBe(txId);
    expect(purchased.taskId).toBe(taskId);

    // A purchase WITHOUT a price keeps the stored estimate intact.
    const item2 = await shopping.addItem(list.id, { name: 'oil', estimatedPriceMinor: 40_000 });
    const kept = await shopping.recordPurchase(item2.id);
    expect(kept.estimatedPriceMinor).toBe(40_000);
  });
});

describe('ShoppingService · summaries & history', () => {
  it('listSummary computes total vs remaining estimated cost', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('Costed');
    await shopping.addItem(list.id, { name: 'rice', qty: 2, estimatedPriceMinor: 50_000 }); // 100k
    await shopping.addItem(list.id, { name: 'tea', estimatedPriceMinor: 30_000 });
    await shopping.checkItem((await shopping.listItems(list.id))[1]!.id); // tea done

    const summary = await shopping.listSummary(list.id);
    expect(summary.totalEstimatedMinor).toBe(130_000);
    expect(summary.remainingEstimatedMinor).toBe(100_000);
    expect(summary.itemCount).toBe(2);
    expect(summary.checkedCount).toBe(1);
  });

  it('clearPurchased removes checked items but history survives (tombstones)', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('Cleared');
    const milk = await shopping.addItem(list.id, { name: 'milk' });
    const bread = await shopping.addItem(list.id, { name: 'bread' });
    await shopping.checkItem(milk.id);
    await shopping.checkItem(bread.id);

    expect(await shopping.clearPurchased(list.id)).toBe(2);
    expect(await shopping.listItems(list.id)).toHaveLength(0);

    const history = await shopping.purchaseHistory();
    expect(history.map((i) => i.name).sort()).toEqual(['bread', 'milk']);
    // Recent items only shows LIVE rows.
    expect(await shopping.recentItems()).toHaveLength(0);
  });

  it('recentItems lists live purchased items newest-first', async () => {
    const { shopping } = svc();
    const list = await shopping.createList('R');
    const a = await shopping.addItem(list.id, { name: 'a' });
    const b = await shopping.addItem(list.id, { name: 'b' });
    await shopping.checkItem(a.id);
    await new Promise((r) => setTimeout(r, 5));
    await shopping.checkItem(b.id);
    const recent = await shopping.recentItems();
    expect(recent.map((i) => i.name)).toEqual(['b', 'a']);
  });
});

describe('ShoppingService · templates', () => {
  it('saveAsTemplate snapshots the blueprint; applyTemplate clones into a list', async () => {
    const { shopping } = svc();
    const source = await shopping.createList('Weekly');
    await shopping.addMany(source.id, [
      { name: 'milk', qty: 1 }, { name: 'nan', unit: 'pc' },
    ]);

    const template = await shopping.saveAsTemplate(source.id, 'Weekly basics');
    expect(template.isTemplate).toBe(true);
    expect((await shopping.listItems(template.id))).toHaveLength(2);

    // Templates are read-only blueprints.
    await expect(shopping.addItem(template.id, { name: 'x' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));

    // Applying into a fresh list materializes the whole blueprint.
    const target = await shopping.createList('Fresh');
    const applied = await shopping.applyTemplate(template.id, target.id);
    expect(applied.map((i) => i.name)).toEqual(['milk', 'nan']);
    expect(applied.every((i) => !i.checked)).toBe(true);
  });

  it('applyTemplate rejects non-template sources and cloned dupes are allowed', async () => {
    const { shopping } = svc();
    const plain = await shopping.createList('Plain');
    await expect(shopping.applyTemplate(plain.id, plain.id))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));

    const source = await shopping.createList('S');
    await shopping.addItem(source.id, { name: 'herbs' });
    const template = await shopping.saveAsTemplate(source.id, 'T');
    const target = await shopping.createList('T2');
    // Target already has 'herbs' unchecked — force semantics still clone it.
    await shopping.addItem(target.id, { name: 'herbs' });
    const applied = await shopping.applyTemplate(template.id, target.id);
    expect(applied).toHaveLength(1);
    expect(await shopping.listItems(target.id)).toHaveLength(2);
  });
});

describe('ShoppingService · favorites & suggestions', () => {
  it('favorites round-trip through settings with auto-categorization', async () => {
    const { shopping } = svc();
    await shopping.addFavorite({ name: ' Lavash ' });
    let favorites = await shopping.listFavorites();
    expect(favorites).toHaveLength(1);
    expect(favorites[0]).toMatchObject({ name: 'Lavash', category: 'bakery' });

    // Re-adding dedupes case-insensitively; the fresh entry (as typed) leads.
    await shopping.addFavorite({ name: 'milk', qty: 2, unit: 'L' });
    await shopping.addFavorite({ name: 'lavash' });
    favorites = await shopping.listFavorites();
    expect(favorites.map((f) => f.name)).toEqual(['lavash', 'milk']);

    const afterRemove = await shopping.removeFavorite('MILK');
    expect(afterRemove.map((f) => f.name)).toEqual(['lavash']);
  });

  it('suggestions draw from favorites + purchase history, prefix-ranked', async () => {
    const { shopping } = svc();
    await shopping.addFavorite({ name: 'olive oil' });
    const list = await shopping.createList('L');
    const lavash = await shopping.addItem(list.id, { name: 'lavash' });
    await shopping.checkItem(lavash.id); // → enters history/recents pool

    const prefixed = await shopping.suggestions('lav');
    expect(prefixed[0]).toMatchObject({ name: 'lavash', rank: 'prefix' });

    const favFirst = await shopping.suggestions('o');
    expect(favFirst[0]).toMatchObject({ name: 'olive oil', rank: 'prefix' });
  });
});