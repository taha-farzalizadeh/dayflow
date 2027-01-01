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
