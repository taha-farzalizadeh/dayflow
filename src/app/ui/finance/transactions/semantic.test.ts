import { expect, it } from 'vitest';
import { parsePhrase, suggestCategory } from './semantic';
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
