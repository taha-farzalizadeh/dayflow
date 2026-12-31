// Suggested colors from https://github.com/masihgh/iranian-bank-list/blob/main/banks.json
// Expanded shorthand and omitted alpha for the native six-digit color input.
export const banks = [
  ['ملی ایران', 'Melli', '#fff689'],
  ['ملت', 'Mellat', '#d12236'],
  ['سپه', 'Sepah', '#0093dd'],
  ['تجارت', 'Tejarat', '#290fad'],
  ['صادرات ایران', 'Saderat', '#29166f'],
  ['سامان', 'Saman', '#00aae8'],
  ['بلوبانک', 'BluBank', '#3094ea'],
  ['پاسارگاد', 'Pasargad', '#ffc110'],
  ['پارسیان', 'Parsian', '#a10f1f'],
  ['مسکن', 'Maskan', '#ff0100'],
  ['کشاورزی', 'Keshavarzi', '#112c09'],
  ['رفاه کارگران', 'Refah', '#1e7a00'],
  ['شهر', 'Shahr', '#dd0000'],
  ['قرض‌الحسنه مهر ایران', 'Mehr Iran', '#00a653'],
  ['قرض‌الحسنه رسالت', 'Resalat', '#0092cf'],
  ['اقتصاد نوین', 'Eghtesad Novin', '#5c2e91'],
  ['پست بانک ایران', 'Post Bank', '#008840'],
  ['کارآفرین', 'Karafarin', '#168474'],
  ['سینا', 'Sina', '#16469c'],
  ['دی', 'Dey', '#008a9f'],
  ['گردشگری', 'Gardeshgari', '#af0a0f'],
  ['سرمایه', 'Sarmayeh', '#a7a7a7'],
  ['ایران زمین', 'Iran Zamin', '#490fa2'],
  ['خاورمیانه', 'Middle East', '#f7941e'],
  ['توسعه تعاون', 'Tosee Taavon', '#0b8a93'],
  ['توسعه صادرات ایران', 'Export Development', '#066e16'],
  ['صنعت و معدن', 'Industry and Mine', '#0f317e'],
  ['مشترک ایران و ونزوئلا', 'Iran Venezuela', '#3437a1'],
] as const;

export function bankKey(text: string) {
  return text.toLowerCase().replace(/ي/g,'ی').replace(/ك/g,'ک')
    .replace(/^(بانک|bank)\s+/,'').replace(/[\s‌-]/g,'');
}

export function findBank(text: string) {
  const key = bankKey(text);
  return banks.find(([fa,en]) => bankKey(fa) === key || bankKey(en) === key);
}
