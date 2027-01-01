import { allocate, type Split } from '../../../../modules/finance/services/split';
import { addDays } from '../../../../modules/planning/domain/rules';
import { bankKey, findBank } from '../banks';
import { readDate } from './model';
import { normalizeDigits, parseDisplayAmount } from '../../../../core/domain/money';

const legacyNames: Record<string, string> = {
  Groceries: 'خواربار',
  Food: 'غذا',
  Transportation: 'حمل‌ونقل',
  Housing: 'مسکن',
  Utilities: 'قبوض',
  Healthcare: 'سلامت',
  Education: 'آموزش',
  Entertainment: 'سرگرمی',
  Subscriptions: 'اشتراک‌ها',
  Shopping: 'خرید',
};
const keywords: Record<string, string> = {
  Groceries:
    'خرید خونه|خرید خانه|خرید منزل|سوپر مارکت|سوپرمارکت|سوپر|خواربار|میوه|سبزی|گوشت|مرغ|برنج|لبنیات|نان|نون|شیر|groceries|supermarket',
  Food: 'پیتزا|رستوران|کافه|ساندویچ|برگر|ناهار|نهار|شام|صبحانه|قهوه|غذا|اسنپ فود|اسنپ‌فود|فست فود|کباب|pizza|coffee|lunch|dinner|food|cafe',
  Transportation: 'اسنپ|تپسی|تاکسی|بنزین|مترو|اتوبوس|پارکینگ|کرایه|taxi|uber|gas',
  Housing: 'اجاره|شارژ ساختمان|شارژ خونه|مسکن|rent',
  Utilities: 'قبض|برق|اینترنت|شارژ موبایل|تلفن|internet',
  Healthcare: 'دارو|داروخانه|دکتر|پزشک|بیمارستان|درمان|آزمایش|دندانپزشک|pharmacy|doctor',
  Education: 'کتاب|آموزش|کلاس|شهریه|course|books',
  Entertainment: 'سینما|کنسرت|تفریح|بازی|cinema',
  Subscriptions: 'اشتراک|نتفلیکس|فیلیمو|اسپاتیفای|netflix',
  Shopping: 'خرید|لباس|کفش|پوشاک|shopping',
};

function clean(s: string) {
  return s
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\s\u200c]+/g, ' ')
    .trim();
}

export function suggestCategory(
  title: string,
  categories: readonly { id: string; label: string; systemKey?: string }[],
  history: readonly { kind: string; payee?: string; categoryId?: string }[]
) {
  const key = clean(title);
  const previous = history.find((t) => t.kind === 'expense' && t.payee && clean(t.payee) === key);
  const prior = categories.find((c) => c.id === previous?.categoryId);
  if (prior) return prior;
  const words = ' ' + key.replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
  const match = (s: string) => words.includes(' ' + clean(s) + ' ');
  const custom = categories.find(
    (c) => !c.systemKey && !Object.values(legacyNames).includes(c.label) && match(c.label)
  );
  if (custom) return custom;
  for (const [name, terms] of Object.entries(keywords)) {
    if (terms.split('|').some(match)) {
      const found =
        categories.find((c) => c.systemKey === 'dayflow.' + name) ??
        categories.find((c) => c.label === name || c.label === legacyNames[name]);
      if (found) return found;
    }
  }
  return categories.find((c) => match(c.label));
}

export type Scale = 'exact' | 'thousand' | 'million';
const scales: Record<Scale, number> = { exact: 0, thousand: 3, million: 6 };

export function parsePhrase(raw: string, override?: Scale) {
  const text = raw
    .trim()
    .replace(/[۰-۹٠-٩]/g, (d) => normalizeDigits(d))
    .replace(/٫/g, '.')
    .replace(/(\d+)\s+و\s+نیم(?=\s+(?:میلیون|تومن|تومان|هزار))/g, '$1.5');
  if (text.length > 180 || /[-−+%٪/]/.test(text)) return;
  const match =
    /(?:^|\s)(\d{1,3}(?:[,٬]\d{3})+|\d+)(?:\.(\d+))?\s*(میلیون|ملیون|میلیارد|هزار|million|thousand|[mk])?(?:\s*(تومن|تومان|ریال|toman|rial))?(?=\s|$)/i.exec(
      text
    );
  if (!match) return;
  const title = text
    .replace(match[0], ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:برای|بابت|for)\s+/i, '');
  if (
    !/\p{L}/u.test(title) ||
    /\d/.test(title) ||
    /(?:^|\s)(?:ریال|تومن|تومان|هزار|میلیون|میلیارد|rial|toman)(?:\s|$)/i.test(title)
  )
    return;
  const whole = normalizeDigits(match[1]!);
  const fraction = match[2] ?? '';
  const suffix = match[3]?.toLowerCase();
  const unit = match[4]?.toLowerCase() ?? suffix;
  const rial = unit === 'ریال' || unit === 'rial';
  const explicit =
    suffix && ['هزار', 'thousand', 'k'].includes(suffix)
      ? 3
      : suffix && ['میلیون', 'ملیون', 'million', 'm'].includes(suffix)
      ? 6
      : suffix === 'میلیارد'
      ? 9
      : undefined;

  const flexible = !rial && explicit === undefined && BigInt(whole) < 1000n;
  const scale: Scale = flexible ? override ?? (BigInt(whole) < 10n ? 'million' : 'thousand') : 'exact';
  const places = explicit ?? scales[scale];
  const digits = whole + fraction;
  const cut = whole.length + places;
  const value = digits.padEnd(cut, '0').slice(0, cut);
  const tail = digits.slice(cut).replace(/0+$/, '');
  try {
    const amount = parseDisplayAmount(value + (tail ? '.' + tail : ''), 'IRR', !rial);
    if (amount > 0) return { title, amount, flexible, scale };
  } catch {
    /* Reject fractional rials and unsafe totals. */
  }
}

type Source = {
  id: string;
  name: string;
  bankName?: string;
  last4?: string;
  archivedAt?: number | null;
};

const offsets: Record<string, number> = {
  امروز: 0,
  امشب: 0,
  دیروز: -1,
  دیشب: -1,
  پریروز: -2,
  پریشب: -2,
  'هفته پیش': -7,
  'هفته قبل': -7,
  'هفته گذشته': -7,
  today: 0,
  yesterday: -1,
  'last night': -1,
  'day before yesterday': -2,
};
const numbers: Record<string, number> = {
  یک: 1,
  دو: 2,
  سه: 3,
  چهار: 4,
  پنج: 5,
  شش: 6,
  هفت: 7,
  هشت: 8,
  نه: 9,
  ده: 10,
};

function aliases(a: Source) {
  const names = [a.name, a.bankName ?? ''].map((n) => clean(n).replace(/^(کارت|card)\s+/, ''));
  const bank = findBank(a.bankName || a.name);
  if (bank) names.push(bank[0], bank[1], bank[0].replace(/ ایران$/, ''));
  return names.map(bankKey).filter(Boolean);
}

// Consume only explicit, named shares at the end. A second unlabelled
// number must never turn into a receivable.
const shareAmount = String.raw`\d[\d٬,.٫]*(?:\s+و\s+نیم)?(?:\s*(?:هزار|میلیون|ملیون|میلیارد))?(?:\s*(?:تومن|تومان|ریال)‌?ش?)?`;
const shareName = String.raw`[\p{L}‌]+(?:\s+[\p{L}‌]+){0,2}?`;
const trailingShare = new RegExp(
  String.raw`\s+(?:(${shareAmount})\s+سهم\s+(${shareName})|سهم\s+(${shareName})\s+(${shareAmount}))(?:\s+(?:بود|شد|هست|است))?$`,
  'u'
);

function extractShares(text: string) {
  const people: Split['people'] = [];
  const seen = new Set<string>();
  while (true) {
    const match = trailingShare.exec(text);
    if (!match) break;
    const name = (match[2] ?? match[3])!;
    const amount = (match[1] ?? match[4])!.replace(/(تومن|تومان|ریال)‌?ش$/, '$1');
    const key = clean(name);
    if (seen.has(key) || /(?:^| )(?:و|من|خودم|ما|سهم|بود|نبود|نیست|شد|است|هست)(?: |$)/.test(key)) return;
    const parsed = parsePhrase(name + ' ' + amount);
    if (!parsed || parsed.title !== name) return;
    seen.add(key);
    people.unshift({ name, value: parsed.amount });
    text = text
      .slice(0, match.index)
      .trim()
      .replace(/\s+(?:و|که)$/, '');
  }
  if (/(?:^|\s)سهم(?:\s|$)/.test(text)) return;
  return { text, people };
}

// Extract context before parsing money so a date or card suffix isn't read as spending.
export function describeExpense(raw: string, today: string, sources: readonly Source[], override?: Scale) {
  if (raw.length > 180) return;
  let text = raw
    .replace(/[۰-۹٠-٩]/g, (d) => normalizeDigits(d))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[،,](?!\d)|[.!؟]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const dates = [
    ...text.matchAll(
      /(?:^|\s)(امروز|امشب|دیروز|دیشب|پریروز|پریشب|هفته (?:پیش|قبل|گذشته)|today|day before yesterday|yesterday|last night|(\d+|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده) (?:روز (?:پیش|قبل)|days? ago)|\d{4}[/-]\d{1,2}[/-]\d{1,2})(?=\s|$)/gi
    ),
  ];
  if (dates.length > 1) return;
  let date: string | undefined;
  const when = dates[0];
  if (when) {
    const token = when[1]!.toLowerCase();
    if (/[/-]/.test(token)) {
      try {
        date = readDate(token, Number(token.slice(0, 4)) < 1700);
      } catch {
        return;
      }
    } else {
      const count = when[2];
      const delta = count ? -(numbers[count] ?? Number(count)) : offsets[token]!;
      if (!Number.isSafeInteger(delta) || delta < -36500) return;
      date = addDays(today, delta);
    }
    text = text.replace(when[0], ' ').trim();
  }
  let matches: string[] | undefined;
  const marker =
    /(?:^|\s)(?:(?:با|از|با استفاده از|with|using)\s+)?(?:کارت(?:م)?(?: بانک)?|بانک|card|bank)\s+/i.exec(
      text
    );
  if (marker) {
    const tail = text.slice(marker.index + marker[0].length).split(' ');
    const available = sources.filter((a) => !a.archivedAt);
    const names = available.map((a) => ({ a, keys: aliases(a) }));
    let length = 1;
    matches = [];
    for (let n = Math.min(tail.length, 6); n > 0; n--) {
      const key = bankKey(tail.slice(0, n).join(' '));
      if (!key) continue;
      const found = names.filter(
        ({ a, keys }) =>
          keys.includes(key) ||
          (n === 1 &&
            a.last4 === key &&
            /^\d{4}$/.test(key) &&
            (/\d/.test(text.slice(0, marker.index)) || tail.slice(1).some((t) => /\d/.test(t))))
      );
      if (found.length) {
        matches = found.map(({ a }) => a.id);
        length = n;
        break;
      }
    }
    text = (text.slice(0, marker.index) + ' ' + tail.slice(length).join(' ')).trim();
    if (/(?:^|\s)(?:کارت|card)\s/i.test(text)) return;
  }
  const parts = extractShares(text);
  if (!parts) return;
  const parsed = parsePhrase(parts.text, override);
  if (!parsed) return;
  const title = parsed.title
    .replace(/^(?:خریدم|بابت|برای|paid for|bought)\s+/i, '')
    .replace(
      /(?:^|\s)(?:(?:رو|را)\s+)?(?:خریدم|گرفتم|دادم|پرداخت کردم|خرج کردم|سفارش دادم|خوردم|پرداختم)$/,
      ''
    )
    .trim();
  if (!title) return;
  let split: ReturnType<typeof allocate> | undefined;
  if (parts.people.length) {
    try {
      split = allocate(parsed.amount, { mode: 'amount', people: parts.people });
    } catch {
      return;
    }
  }
  return { ...parsed, title, date, matches, split };
}
