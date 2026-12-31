import { displayDate } from '../finance/transactions/model';

// Iranian lunar dates from https://github.com/drarahimi/persian-holidays
// (time.ir via hasan-ahani/shamsi-holidays). Never extrapolate lunar dates.
type Entry = [string, string, boolean?];
const dated: Record<string, Entry> = {};
for (const day of '2021-02-25 2022-02-15 2023-02-04 2024-01-25 2025-01-14 2026-01-03 2026-12-23 2027-12-12'.split(
  ' ',
))
  dated[day] = [
    'Father’s Day · Birth of Imam Ali',
    'روز پدر و میلاد امام علی',
    true,
  ];
for (const day of '2020-06-17 2021-06-06 2022-05-27 2023-05-16 2024-05-04 2025-04-24 2026-04-14 2027-04-03'.split(
  ' ',
))
  dated[day] = ['Martyrdom of Imam Sadiq', 'شهادت امام جعفر صادق', true];
for (const day of '2020-08-30 2021-08-19 2022-08-08 2023-07-28 2024-07-16 2025-07-06 2026-06-26 2027-06-16'.split(
  ' ',
))
  dated[day] = ['Ashura', 'عاشورا', true];
for (const day of '2020-07-31 2021-07-21 2022-07-10 2023-06-29 2024-06-17 2025-06-06 2026-05-28 2027-05-17'.split(
  ' ',
))
  dated[day] = ['Eid al-Adha', 'عید قربان', true];
for (const day of '2020-10-16 2021-10-05 2022-09-25 2023-09-14 2024-09-02 2025-08-22 2026-08-12 2027-08-02'.split(
  ' ',
))
  dated[day] = [
    'Death of the Prophet and martyrdom of Imam Hasan',
    'رحلت پیامبر و شهادت امام حسن',
    true,
  ];
for (const day of '2020-10-25 2021-10-15 2022-10-05 2023-09-24 2024-09-12 2025-09-01 2026-08-22 2027-08-11'.split(
  ' ',
))
  dated[day] = ['Martyrdom of Imam Hasan Askari', 'شهادت امام حسن عسکری', true];
for (const day of '2020-10-17 2021-10-07 2022-09-27 2023-09-16 2024-09-04 2025-08-24 2026-08-14 2027-08-03'.split(
  ' ',
))
  dated[day] = ['Martyrdom of Imam Reza', 'شهادت امام رضا', true];
for (const day of '2020-03-22 2021-03-11 2022-03-01 2023-02-18 2024-02-08 2025-01-28 2026-01-17 2027-01-06 2027-12-26'.split(
  ' ',
))
  dated[day] = ['Mab’ath', 'مبعث پیامبر', true];
for (const day of '2020-10-08 2021-09-27 2022-09-17 2023-09-06 2024-08-25 2025-08-14 2026-08-04 2027-07-25'.split(
  ' ',
))
  dated[day] = ['Arbaeen', 'اربعین', true];
for (const day of '2020-04-09 2021-03-29 2022-03-18 2023-03-08 2024-02-25 2025-02-14 2026-02-04 2027-01-24 2028-01-13'.split(
  ' ',
))
  dated[day] = ['Birth of Imam Mahdi', 'نیمه شعبان', true];
for (const day of '2020-11-03 2021-10-24 2022-10-14 2023-10-03 2024-09-21 2025-09-10 2026-08-31 2027-08-20'.split(
  ' ',
))
  dated[day] = [
    'Birth of the Prophet and Imam Sadiq',
    'میلاد پیامبر و امام صادق',
    true,
  ];
for (const day of '2020-05-25 2021-05-14 2022-05-04 2023-04-23 2024-04-11 2025-04-01 2026-03-22 2027-03-11 2028-02-28'.split(
  ' ',
))
  dated[day] = ['Eid al-Fitr holiday', 'تعطیلات عید فطر', true];
for (const day of '2020-08-08 2021-07-29 2022-07-18 2023-07-07 2024-06-25 2025-06-14 2026-06-05 2027-05-25'.split(
  ' ',
))
  dated[day] = ['Eid al-Ghadir', 'عید غدیر', true];
for (const day of '2021-01-17 2022-01-06 2022-12-27 2023-12-17 2024-12-05 2025-11-24 2026-11-14 2027-11-03'.split(
  ' ',
))
  dated[day] = ['Martyrdom of Fatima', 'شهادت حضرت فاطمه', true];
for (const day of '2020-05-24 2021-05-13 2022-05-03 2023-04-22 2024-04-10 2025-03-31 2026-03-21 2027-03-10 2028-02-27'.split(
  ' ',
))
  dated[day] = ['Eid al-Fitr', 'عید فطر', true];
for (const day of '2020-05-15 2021-05-04 2022-04-23 2023-04-12 2024-04-01 2025-03-22 2026-03-11 2027-03-01 2028-02-18'.split(
  ' ',
))
  dated[day] = ['Martyrdom of Imam Ali', 'شهادت امام علی', true];
for (const day of '2020-08-29 2021-08-18 2022-08-07 2023-07-27 2024-07-15 2025-07-05 2026-06-25 2027-06-15'.split(
  ' ',
))
  dated[day] = ['Tasua', 'تاسوعا', true];
for (const day of '2020-12-20 2021-12-10 2022-11-30 2023-11-19 2024-11-07 2025-10-27 2026-10-17 2027-10-06'.split(
  ' ',
))
  dated[day] = ['Nurses’ Day', 'روز پرستار', false];
for (const day of '2021-02-03 2022-01-23 2023-01-13 2024-01-03 2024-12-22 2025-12-11 2026-12-01 2027-11-20'.split(
  ' ',
))
  dated[day] = ['Mother’s and Women’s Day', 'روز مادر و زن', false];
for (const day of '2020-05-12 2020-05-16 2021-05-01 2021-05-05 2022-04-20 2022-04-24 2023-04-09 2023-04-13 2024-03-29 2024-04-02 2025-03-19 2025-03-23 2026-03-08 2026-03-12 2027-02-26 2027-03-02 2028-02-15 2028-02-19'.split(
  ' ',
))
  dated[day] = ['Night of Qadr', 'شب قدر', false];
const fixed: Record<string, Entry> = {
  '1/12': ['Islamic Republic Day', 'روز جمهوری اسلامی', true],
  '1/13': ['Nature Day · Sizdah Bedar', 'روز طبیعت', true],
  '1/25': ['Attar Day', 'روز عطار'],
  '2/1': ['Saadi Day', 'روز سعدی'],
  '2/10': ['Persian Gulf Day', 'روز خلیج فارس'],
  '2/12': ['Teachers’ Day', 'روز معلم'],
  '2/25': ['Ferdowsi Day', 'روز فردوسی'],
  '2/28': ['Khayyam Day', 'روز خیام'],
  '3/3': ['Liberation of Khorramshahr', 'آزادسازی خرمشهر'],
  '3/14': ['Death of Imam Khomeini', 'رحلت امام خمینی', true],
  '3/15': ['15 Khordad uprising', 'قیام ۱۵ خرداد', true],
  '4/13': ['Tirgan', 'جشن تیرگان'],
  '5/17': ['Journalists’ Day', 'روز خبرنگار'],
  '6/1': ['Doctors’ Day', 'روز پزشک'],
  '6/5': ['Pharmacists’ Day', 'روز داروساز'],
  '6/27': ['Persian Poetry Day', 'روز شعر و ادب فارسی'],
  '7/8': ['Rumi Day', 'روز مولوی'],
  '7/20': ['Hafez Day', 'روز حافظ'],
  '8/13': ['School Students’ Day', 'روز دانش‌آموز'],
  '9/16': ['University Students’ Day', 'روز دانشجو'],
  '9/30': ['Yalda Night', 'شب یلدا'],
  '10/20': ['Amir Kabir Memorial Day', 'سالروز درگذشت امیرکبیر'],
  '11/10': ['Sadeh festival', 'جشن سده'],
  '11/22': ['Revolution Day', 'پیروزی انقلاب اسلامی', true],
  '12/5': ['Engineers’ Day', 'روز مهندس'],
  '12/15': ['Tree Planting Day', 'روز درختکاری'],
  '12/29': ['Oil Nationalization Day', 'روز ملی شدن صنعت نفت', true],
};
export function occasions(
  day: string,
  fa: boolean,
  hideHolidays = false,
  hideOccasions = false,
) {
  const [, m, d] = displayDate(day, true).split('/');
  const entries: (Entry | undefined)[] = [
    m === '1' && Number(d) <= 4
      ? ['Nowruz', 'نوروز', true]
      : fixed[m + '/' + d],
    dated[day],
  ];
  if (m === '12' && d === '30')
    entries.push(['Year-end holiday', 'تعطیلی پایان سال', true]);
  if (new Date(day).getUTCDay() === 5) entries.push(['Friday', 'جمعه', true]);
  return entries.flatMap((x) =>
    !x || (x[2] ? hideHolidays : hideOccasions)
      ? []
      : [{ title: x[fa ? 1 : 0], holiday: !!x[2] }],
  );
}
