import { expect, it } from 'vitest';
import { describeExpense, parsePhrase, suggestCategory } from './semantic';
import { parseDisplayAmount } from '../../../../core/domain/money';

const categories = ['Food', 'Groceries', 'Shopping', 'Transportation'].map((id) => ({
  id,
  systemKey: 'dayflow.' + id,
  label: id,
}));
it.each([
  ['۲ تومن خرید خونه', 'خرید خونه', '2000000', 'Groceries'],
  ['۲۰۰ تومن پیتزا', 'پیتزا', '200000', 'Food'],
  ['پیتزا ۲۰۰هزار تومان', 'پیتزا', '200000', 'Food'],
  ['۲ و نیم میلیون خرید خونه', 'خرید خونه', '2500000', 'Groceries'],
  ['١٫٥ میلیون تومان خرید خانه', 'خرید خانه', '1500000', 'Groceries'],
  ['اسنپ ۸۵٬۰۰۰ ریال', 'اسنپ', '8500', 'Transportation'],
  ['pizza 250k', 'pizza', '250000', 'Food'],
  ['۵۰,۰۰۰ تومان بابت تاکسی', 'تاکسی', '50000', 'Transportation'],
])('reads %s', (phrase, title, toman, category) => {
  const result = parsePhrase(phrase)!;
  expect(result.title).toBe(title);
  expect(result.amount).toBe(parseDisplayAmount(toman, 'IRR', true));
  expect(suggestCategory(result.title, categories, [])?.id).toBe(category);
});
it('respects explicit units and corrections', () => {
  expect(parsePhrase('۲۰ تومن پیتزا', 'million')?.amount).toBe(200000000);
  expect(parsePhrase('۲ تومان پیتزا', 'exact')?.amount).toBe(20);
  expect(parsePhrase('۲ هزار پیتزا', 'million')?.amount).toBe(20000);
  expect(parsePhrase('۲ ریال پیتزا', 'million')?.amount).toBe(2);
  expect(
    suggestCategory('پیتزا', categories, [{ kind: 'expense', payee: 'پيتزا', categoryId: 'Shopping' }])?.id
  ).toBe('Shopping');
  expect(suggestCategory('پیتزا', [], [])).toBeUndefined();
});
it.each([
  '۲ تومن',
  'پیتزا',
  '-۲ پیتزا',
  '۰ پیتزا',
  '۲ پیتزا ۳ نوشابه',
  '۹۹۹۹۹۹۹۹۹۹۹۹۹۹۹۹ خرید',
  '۲٫۵ ریال پیتزا',
  '۲ تومن و ۵۰۰ هزار پیتزا',
])('rejects %s', (s) => expect(parsePhrase(s)).toBeUndefined());

const cards = [
  { id: '1', name: 'روزمره', bankName: 'بانک ملت', last4: '4321' },
  { id: '2', name: 'پس انداز', bankName: 'ملی ایران' },
  { id: '3', name: 'قدیمی', bankName: 'ملت', archivedAt: 1 },
];
const describe = (input: string) => describeExpense(input, '2025-03-21', cards);
it('extracts a card, previous day and clean expense from a full Persian sentence', () => {
  const result = describe('دیروز با کارت ملت ۲۰۰ تومن پیتزا خریدم')!;
  expect(result).toMatchObject({ date: '2025-03-20', matches: ['1'], title: 'پیتزا', amount: 2000000 });
  expect(suggestCategory(result.title, categories, [])?.id).toBe('Food');
});
it.each([
  ['پریروز پیتزا ۲۰۰ تومن با کارت روزمره', '2025-03-19', '1'],
  ['سه روز پیش با کارت ملی ۲۰۰ تومن پیتزا گرفتم', '2025-03-18', '2'],
  ['۱۴۰۳/۱۲/۳۰ با کارت بانک ملت ۲۰۰ تومن پیتزا', '2025-03-20', '1'],
  ['پیتزا ۲۰۰ تومن 2025-03-20 کارت پس انداز', '2025-03-20', '2'],
  ['دیشب کارت ۴۳۲۱ ۲۰۰ تومن پیتزا', '2025-03-20', '1'],
  ['Yesterday with card Mellat 200 toman پیتزا', '2025-03-20', '1'],
])('understands %s', (sentence, date, id) =>
  expect(describe(sentence)).toMatchObject({ date, matches: [id], title: 'پیتزا' })
);
it('never picks an arbitrary card or date', () => {
  expect(describe('کارت سامان ۲۰۰ پیتزا')?.matches).toEqual([]);
  expect(
    describeExpense('کارت ملت ۲۰۰ پیتزا', '2025-03-21', [...cards, { id: '4', name: 'ملت' }])?.matches
  ).toEqual(['1', '4']);
  expect(describe('امروز دیروز ۲۰۰ پیتزا')).toBeUndefined();
  expect(describe('۱۴۰۴/۱۲/۳۰ پیتزا ۲۰۰')).toBeUndefined();
  expect(describe('پیتزا ۲۰۰')?.matches).toBeUndefined();
});

it('previews a split without losing the purchase date, card, title or total', () => {
  const input = 'دیروز با کارت ملت ۶۰۰ تومن پیتزا خریدم ۲۰۰ تومنش سهم علی بود';
  const result = describe(input)!;
  expect(result).toMatchObject({
    amount: 6000000,
    title: 'پیتزا',
    date: '2025-03-20',
    matches: ['1'],
    split: { own: 4000000, shares: [{ name: 'علی', amountMinor: 2000000 }] },
  });
  expect(suggestCategory(result.title, categories, [])?.id).toBe('Food');
});
it('supports several people and both orders of the amount and name', () => {
  expect(describe('۶۰۰ تومن پیتزا، سهم علی ۲۰۰ هزار تومان و ۱۵۰ تومنش سهم سارا بود')?.split).toEqual({
    own: 2500000,
    shares: [
      { name: 'علی', amountMinor: 2000000 },
      { name: 'سارا', amountMinor: 1500000 },
    ],
  });
  expect(describe('۲ میلیون خرید خونه که ۲ میلیون تومانش سهم علی رضا بود')?.split).toEqual({
    own: 0,
    shares: [{ name: 'علی رضا', amountMinor: 20000000 }],
  });
});
it.each([
  '۷۰۰ تومنش سهم علی بود',
  '۲۰۰ تومن سهم علی و سارا',
  'سهم علی',
  'سهم من ۲۰۰ تومن',
  'سهم علی ۲۰۰ و سهم علی ۱۰۰',
  '۲۰۰ تومنش سهم بود',
  '۲۰۰ تومنش سهم علی نبود',
])('rejects unclear or invalid split: %s', (part) => {
  expect(describe('۶۰۰ تومن پیتزا خریدم ' + part)).toBeUndefined();
});
