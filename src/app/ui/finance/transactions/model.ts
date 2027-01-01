import { useEffect, useMemo } from 'react';
import { liveQuery } from 'dexie';
import { FinanceEnhancedService, ledger, type Category, type Transaction } from '../../../../modules/finance';
import { useApp } from '../../context';
import { useLiveData } from '../../hooks';
import { useLabels } from '../labels';
import { currencyExponent, fmtToman, fmtDualDate, currencyLabel, fmtMoney } from '../../format';
import type { CurrencyCode } from '../../../../core/domain/types';
import { normalizeDigits } from '../../../../core/domain/money';
import { isValidJalaaliDate, toGregorian, toJalaali } from 'jalaali-js';
const defaults = [
  ['Food', 'غذا', '🍽', '#dc602c'],
  ['Groceries', 'خواربار', '🛒', '#338657'],
  ['Transportation', 'حمل‌ونقل', '🚇', '#3266af'],
  ['Housing', 'مسکن', '⌂', '#9362ca'],
  ['Utilities', 'قبوض', '⚡', '#dc832e'],
  ['Healthcare', 'سلامت', '✚', '#bc4562'],
  ['Education', 'آموزش', '🎓', '#566fcc'],
  ['Entertainment', 'سرگرمی', '🎬', '#db6191'],
  ['Shopping', 'خرید', '🛍', '#ab4bc1'],
  ['Subscriptions', 'اشتراک‌ها', '↻', '#188481'],
  ['Miscellaneous', 'متفرقه', '◆', '#667085'],
  ['Salary', 'حقوق', '💼', '#10836b'],
  ['Freelance', 'آزادکاری', '💻', '#426eb1'],
  ['Investment income', 'درآمد سرمایه‌گذاری', '↗', '#258856'],
  ['Gifts', 'هدایا', '🎁', '#b54688'],
  ['Other income', 'سایر درآمدها', '＋', '#378a85'],
] as const;
export const seeds = defaults.map(([en, fa, icon, color], i) => ({
  kind: i < 11 ? ('expense' as const) : ('income' as const),
  names: [en, fa],
  icon,
  color,
  systemKey: 'dayflow.' + en,
}));
export function categoryName(c: Category, lang: string) {
  const seed = seeds.find((x) => x.systemKey === c.systemKey);
  return seed && seed.names[0] === c.name ? seed.names[lang === 'fa' ? 1 : 0]! : c.name;
}
export function useLedger() {
  const {
    services: { db, finance },
    lang,
  } = useApp();
  const api = useMemo(() => ledger(db), [db]);
  const state = useLiveData(
    () =>
      liveQuery(async () => {
        const svc = new FinanceEnhancedService(db);
        const [accounts, cards, rows, categories, prefs, plans, installments, debts, quickAccounts] = await Promise.all([
          finance.accounts.getAll(),
          svc.cards.getAll(),
          finance.transactions.getAll(),
          finance.categories.getAll(),
          svc.preferences(),
          api.plans(),
          finance.installments.getAll(),
          finance.debts.getAll(),
          db.table<{key:string;value:string},string>('settings').where('key').startsWith('finance.quick.').toArray(),
        ]);
        const byId = new Map(accounts.map((a) => [a.id, a]));
        const cats = categories
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((c) => ({ ...c, label: categoryName(c, lang) }));
        const catMap = new Map(cats.map((c) => [c.id, c]));
        const cardMap = new Map(cards.map((c) => [c.id, c]));
        rows.sort(
          (a, b) => b.date.localeCompare(a.date) || b.occurredAt - a.occurredAt || b.createdAt - a.createdAt,
        );
        return { quickAccounts, accounts, cards, rows, cats, prefs, plans, byId, catMap, cardMap, api, installments, debts };
      }),
    [db, lang],
  );
  useEffect(() => {
    void api.defaults(seeds).catch(console.error);
  }, [api]);
  return state;
}
export type Data = NonNullable<ReturnType<typeof useLedger>['data']>;
export type Draft = {
  transfer?:boolean;
  item?: Transaction;
  copy?: boolean;
  refund?: Transaction;
  plan?: Data['plans'][number];
  account?: string;
};
export function useDisplay(data: Data) {
  const { lang, fctx } = useApp(),
    l = useLabels();
  const toman = !!data.prefs.toman;
  const unit = (c: CurrencyCode) => (c === 'IRR' && toman ? l('toman') : currencyLabel(c,fctx.lang));
  const money = (n: number, c: CurrencyCode) =>
    data.prefs.private
      ? '••••'
      : c === 'IRR' && toman
        ? fmtToman(n, fctx) + ' ' + l('toman')
        : fmtMoney(n, c, fctx);
  const date = (key: string) => fmtDualDate(key, fctx)[fctx.jalali ? 'jalali' : 'gregorian'];
  const time = (n: number) =>
    new Intl.DateTimeFormat(lang, { numberingSystem: fctx.numerals, timeStyle: 'short',hour12:fctx.h12 }).format(n);
  const title = (t: Transaction) =>
    t.feeFor ? l('fee') : t.payee || data.catMap.get(t.categoryId ?? '')?.label || l(t.kind);
  return { money, date, time, title, unit, toman, l, lang };
}
export function precision(c: CurrencyCode, toman: boolean) {
  return c === 'IRR' && toman ? 1 : currencyExponent(c);
}
export function decimal(n: number, c: CurrencyCode, toman: boolean) {
  const p = precision(c, toman),
    digits = String(Math.abs(n)).padStart(p + 1, '0');
  return (n < 0 ? '-' : '') + (p ? digits.slice(0, -p) + '.' + digits.slice(-p) : digits);
}
export function displayDate(key: string, j: boolean) {
  if (!j || !key) return key;
  const [y, m, d] = key.split('-').map(Number),
    { jy, jm, jd } = toJalaali(y!, m!, d!);
  return [jy, jm, jd].join('/');
}
export function readDate(value: string, j: boolean) {
  if (!value) return '';
  const [y, m, d] = normalizeDigits(value).split(/[/-]/).map(Number);
  if (!y || !m || !d || (j && !isValidJalaaliDate(y, m, d))) throw Error('badDate');
  const { gy, gm, gd } = j ? toGregorian(y, m, d) : { gy: y, gm: m, gd: d };
  const key = [gy, String(gm).padStart(2, '0'), String(gd).padStart(2, '0')].join('-');
  if (
    gy < 1900 ||
    gy > 2200 ||
    !Number.isFinite(Date.parse(key)) ||
    new Date(key).toISOString().slice(0, 10) !== key
  )
    throw Error('badDate');
  return key;
}
export function problem(error: unknown, l: ReturnType<typeof useLabels>) {
  if (error instanceof Error) {
    if (error.name === 'QuotaExceededError') return l('storageFull');
    if ('code' in error) {
      if (error.code === 'INVALID_REFUND') return l('overRefund');
      if (['INVALID_AMOUNT', 'UNSAFE_MONEY'].includes(String(error.code))) return l('invalidExpense');
    }
    for (const key of [
      'linked',
      'fx',
      'invalidExpense',
      'unavailable',
      'badDate',
      'fileError',
      'children',
      'duplicateName',
    ] as const)
      if (key === error.message) return l(key);
  }
  return l('error');
}
