import { toGregorian, toJalaali, jalaaliMonthLength } from 'jalaali-js';
import type { DateKey } from '../../../core/domain/types';
const pad = (n: number) => String(n).padStart(2, '0');
export function month(anchor: string, jalali: boolean) {
  const d = new Date(anchor + 'T12:00Z'),
    y = d.getUTCFullYear(),
    m = d.getUTCMonth() + 1;
  if (!jalali) {
    const key = 'gregorian:' + anchor.slice(0, 7),
      { start, end } = periodBounds(key);
    return { key, start, end, length: Number(end.slice(-2)) };
  }
  const { jy, jm } = toJalaali(y, m, d.getUTCDate()),
    length = jalaaliMonthLength(jy, jm);
  function date(day: number) {
    const { gy, gm, gd } = toGregorian(jy, jm, day);
    return [gy, pad(gm), pad(gd)].join('-');
  }
  return { key: 'jalali:' + jy + '-' + pad(jm), start: date(1), end: date(length), length };
}
/** Gregorian period key → ISO date boundaries (inclusive). */
export function periodBounds(periodKey: string): { start: DateKey; end: DateKey } {
  if (periodKey.startsWith('jalali:')) {
    const [y, m] = periodKey.slice(7).split('-').map(Number);
    const { gy, gm, gd } = toGregorian(y!, m!, 1);
    const { start, end } = month([gy, pad(gm), pad(gd)].join('-'), true);
    return { start, end };
  }
  const m = periodKey.match(/^gregorian:(\d{4})-(\d{2})$/);
  if (!m) throw new Error(`Unsupported periodKey for bounds: ${periodKey}`);
  const year = Number(m[1]);
  const monthNumber = Number(m[2]);
  const start = `${year}-${String(monthNumber).padStart(2, '0')}-01`;
  const lastDay = new Date(year, monthNumber, 0).getDate();
  const end = `${year}-${String(monthNumber).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}
