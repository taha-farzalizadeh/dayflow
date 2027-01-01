import { feedback, savedFeedback, failedFeedback } from './Feedback';
import { ask } from './Confirm';
import { NavigationArrow } from './icons';
import { Button, Input, NativeSelect } from './Controls';
import { Loading } from './Primitives';
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useApp } from './context';
import { useLiveData } from './hooks';
import { useCal } from './calendar/data';
import { createShoppingService } from '../../modules/shopping';
import { FinanceEnhancedService } from '../../modules/finance';
import { parseDisplayAmount } from '../../core/domain/money';
import { categoryName } from './finance/transactions/model';
import { currencyLabel } from './format';
import { purchase } from '../purchase';
import { Sheet } from './planner/common';

export function Shopping({ back, transaction }: { back: () => void; transaction: (id: string) => void }) {
  const {
      services: { db, finance },
      lang,
      t,
      todayKey,
    } = useApp(),
    { l } = useCal(),
    shop = createShoppingService(db);
  const [list, L] = useState(''),
    [item, I] = useState<string[]>(),
    [busy, B] = useState(false),
    [error, E] = useState(false);
  const [toggles, setToggles] = useState<Record<string, boolean>>({});
  const { data, error: failed } = useLiveData(
    () =>
      liveQuery(async () => {
        const lists = await shop.listLists(),
          current = lists.find((x) => x.id === list) ?? lists[0];
        const prefs = await new FinanceEnhancedService(db).preferences();
        return {
          lists,
          current,
          items: current ? await shop.listItems(current.id) : [],
          accounts: !item
            ? []
            : (await finance.accounts.getAll()).filter((a) => !a.archivedAt && a.currency === 'IRR'),
          prefs,
          categories: !item
            ? []
            : (await finance.categories.getAll()).filter((x) => x.kind === 'expense' && !x.archivedAt),
        };
      }),
    [db, list, item],
  );
  // Keep the tapped state visible until IndexedDB publishes the change.
  useEffect(() => {
    if (!data || !Object.keys(toggles).length) return;
    const remaining = Object.entries(toggles).filter(([id, checked]) =>
      data.items.some(x => x.id === id && !x.transactionId && x.checked !== checked),
    );
    if (remaining.length !== Object.keys(toggles).length) setToggles(Object.fromEntries(remaining));
  }, [data, toggles]);

  async function toggle(id: string, checked: boolean) {
    if (busy || id in toggles) return;
    E(false);
    setToggles(previous => ({ ...previous, [id]: checked }));
    try {
      await shop.checkItem(id, checked);
      savedFeedback();
    } catch {
      failedFeedback();
      setToggles(previous => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      E(true);
    }
  }
  if (!data) return <Loading failed={!!failed} label={t(failed ? 'common.error' : 'common.loading')} />;
  const { lists, current, items, accounts, prefs, categories } = data;
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    B(true);
    E(false);
    try {
      await fn();
      if (item) feedback(l('Expense recorded', 'هزینه ثبت شد'));
      else savedFeedback();
    } catch {
      feedback(l('Could not save changes', 'تغییرات ثبت نشد'), true);
      E(true);
    } finally {
      B(false);
    }
  }
  const warning = error && (
    <p role="alert">
      {l('Check the amount, card or duplicate item.', 'مبلغ، کارت یا تکراری بودن کالا را بررسی کنید.')}
    </p>
  );
  const pending = items.filter((x) => (toggles[x.id] ?? x.checked) && !x.transactionId);
  const selected = items.filter((x) => item?.includes(x.id));
  const keep = l('Recorded expenses will stay in your ledger.', 'هزینه‌های ثبت‌شده باقی می‌مانند.');
  const bulk = l('Record one expense', 'ثبت هزینه دسته‌جمعی');
  const entry = (newList: boolean) => (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget,
          name = String(new FormData(form).get('name')).trim();
        void run(async () => {
          if (!name) throw Error();
          if (newList) L((await shop.createList(name)).id);
          else await shop.addItem(current!.id, { name });
          form.reset();
        });
      }}
    >
      <Input
        className="grow"
        name="name"
        required
        placeholder={newList ? l('List name', 'نام فهرست') : l('Item name', 'نام کالا')}
      />
      <Button className="primary" disabled={busy}>
        {newList ? l('Create list', 'ساخت فهرست') : l('Add item', 'افزودن کالا')}
      </Button>
    </form>
  );
  return (
    <section className="planner card shopping-summary">
      <header className="shopping-heading">
        <h1>{t('nav.shopping')}</h1>
        <Button onClick={back}>
          <NavigationArrow /> {t('nav.shortHome')}
        </Button>
      </header>
      {current && (
        <NativeSelect value={current.id} onChange={(e) => L(e.target.value)}>
          {lists.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </NativeSelect>
      )}
      {current ? (
        <>
          <details>
            <summary>{l('New list', 'فهرست جدید')}</summary>
            {entry(true)}
          </details>
          {entry(false)}
          <div className="shopping-actions">
            <Button
              className="primary"
              disabled={busy || !pending.length}
              onClick={() => I(pending.map((x) => x.id))}
            >
              {bulk} · {pending.length.toLocaleString(lang)}
            </Button>
            <Button
              className="shop-delete"
              disabled={busy}
              onClick={async () => {
                if (
                  await ask(
                    l('Delete list and all its items?', 'فهرست و تمام کالاهای آن حذف شوند؟') +
                      ' «' +
                      current.name +
                      '» ' +
                      keep,
                  )
                )
                  await run(async () => {
                    await shop.deleteList(current.id);
                    L('');
                  });
              }}
            >
              {l('Delete list', 'حذف فهرست')}
            </Button>
          </div>
        </>
      ) : (
        entry(true)
      )}
      {items.map((x) => (
        <header className="list-row" key={x.id}>
          <label className="grow">
            <Input
              type="checkbox"
              disabled={!!x.transactionId || busy}
              checked={toggles[x.id] ?? x.checked}
              onChange={e => toggle(x.id, e.target.checked)}
            />
            {x.name}
          </label>
          <Button onClick={() => (x.transactionId ? transaction(x.transactionId) : I([x.id]))}>
            {x.transactionId ? t('nav.transactions') : l('Record expense', 'ثبت هزینه')}
          </Button>
          <Button
            className="shop-delete"
            disabled={busy}
            aria-label={l('Remove', 'حذف') + ' ' + x.name}
            onClick={async () => {
              if (
                await ask(
                  l('Remove from list?', 'از فهرست حذف شود؟') +
                    ' «' +
                    x.name +
                    '» ' +
                    (x.transactionId ? keep : ''),
                )
              )
                await run(() => shop.removeItem(x.id));
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
            </svg>
          </Button>
        </header>
      ))}
      {!item && warning}
      {item && (
        <Sheet title={item.length === 1 ? (selected[0]?.name ?? bulk) : bulk} close={() => I(undefined)}>
          {item.length > 1 && (
            <p className="shopping-batch">{selected.map((x) => x.name).join(lang === 'fa' ? '، ' : ', ')}</p>
          )}
          {!accounts.length ? (
            t('quickadd.noAccounts')
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const a = accounts.find((x) => x.id === f.get('account'))!;
                  await purchase(
                    db,
                    item,
                    a.id,
                    parseDisplayAmount(String(f.get('amount')), a.currency, !!prefs.toman),
                    todayKey,
                    String(f.get('category')) || undefined,
                  );
                  I(undefined);
                });
              }}
            >
              <label>
                {l('Card', 'کارت')}
                <NativeSelect name="account" defaultValue={prefs.account}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ·{' '}
                      {a.currency === 'IRR' && prefs.toman
                        ? l('Toman', 'تومان')
                        : currencyLabel(a.currency, lang)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label>
                {l('Total paid', 'مبلغ پرداختی')}
                <Input required name="amount" inputMode="decimal" dir="ltr" />
              </label>
              <NativeSelect name="category">
                <option value="">{l('Uncategorized', 'بدون دسته')}</option>
                {categories.map((x) => (
                  <option value={x.id} key={x.id}>
                    {categoryName(x, lang)}
                  </option>
                ))}
              </NativeSelect>
              <Button className="primary" disabled={busy}>
                {t('common.save')}
              </Button>
            </form>
          )}
          {warning}
        </Sheet>
      )}
    </section>
  );
}
