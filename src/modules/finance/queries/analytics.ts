import type { DayflowDB } from '../../../core/db/database';
import type { CurrencyCode } from '../../../core/domain/types';
import { sumMinor } from '../../../core/domain/money';
import { isLive } from '../../../core/sync/meta';
import { month } from '../domain/periods';
import { addDaysKey } from '../domain/debt-rules';
import { daysBetween, type Range } from './budgeting';
import type { Transaction } from '../domain/schemas';
import { toJalaali } from 'jalaali-js';
export async function currencyLedger(db: DayflowDB, ids: string[]) {
  return db.table<Transaction, string>('transactions').where('accountId').anyOf(ids).filter(isLive).toArray();
}
export function parts(key: string, j: boolean) {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return j ? toJalaali(y, m, d) : { jy: y, jm: m, jd: d };
}
export function weekStart(day: string, j: boolean) {
  return addDaysKey(day, -((new Date(day).getUTCDay() + (j ? 1 : 6)) % 7));
}
export function shift(day: string, n: number, j: boolean) {
  let p = month(day, j);
  for (let i = 0; i < Math.abs(n); i++) p = month(n < 0 ? addDaysKey(p.start, -1) : addDaysKey(p.end, 1), j);
  return p;
}
export const periods = [
  'day',
  'yesterday',
  'week',
  'lastWeek',
  'today',
  'previous',
  'three',
  'six',
  'year',
  'lastYear',
  'allTime',
  'custom',
] as const;
export function ranges(k: (typeof periods)[number], today: string, j: boolean, custom: Range, first: string) {
  let start = today,
    end = today,
    n = 0;
  if (k === 'custom') ({ start, end } = custom);
  else if (k === 'allTime') start = first;
  else if (k === 'yesterday') start = end = addDaysKey(today, -1);
  else if (k === 'week' || k === 'lastWeek') {
    start = addDaysKey(weekStart(today, j), k === 'week' ? 0 : -7);
    end = addDaysKey(start, 6);
  } else if (k !== 'day') {
    n = k === 'three' ? 3 : k === 'six' ? 6 : k === 'year' || k === 'lastYear' ? 12 : 1;
    const offset =
      n === 12 ? 1 - parts(today, j).jm - (k === 'lastYear' ? 12 : 0) : 1 - n - (k === 'previous' ? 1 : 0);
    start = shift(today, offset, j).start;
    end = shift(start, n - 1, j).end;
  }
  return {
    start,
    end,
    prior: {
      start: n ? shift(start, -n, j).start : addDaysKey(start, -daysBetween(start, end) - 1),
      end: addDaysKey(start, -1),
    },
  };
}
export function sum(rows: Transaction[]) {
  return sumMinor(rows.map((t) => t.amountMinor));
}
export function flows(rows: Transaction[]) {
  const income = sum(rows.filter((t) => t.kind === 'income')),
    expenses = -sum(rows.filter((t) => t.kind === 'expense' || t.kind === 'refund')) || 0;
  return { income, expenses, net: sumMinor([income, -expenses]) };
}
export function divide(n: number, d: number) {
  return d ? Number(BigInt(n) / BigInt(d)) : 0;
}
export function group<T>(items: T[], key: (x: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(item);
  }
  return map;
}
export function csv(rows: (string | number | { decimal: string })[][]) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((v) => {
            if (typeof v === 'object') {
              if (!/^-?\d+(?:\.\d+)?$/.test(v.decimal)) throw Error('Invalid amount');
              return v.decimal;
            }
            const s = String(v);
            const safe = typeof v === 'string' && /^[\s\u0000-\u001f]*[=+@\-＝＋－＠]/u.test(s) ? "'" + s : s;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
