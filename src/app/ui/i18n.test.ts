import { describe, expect, it } from 'vitest';
import { _dictionaries, dirForLang, localeFor, t } from './i18n';

describe('i18n · dictionary parity (en ↔ fa)', () => {
  it('both languages define exactly the same keys', () => {
    const enKeys = Object.keys(_dictionaries['en']).sort();
    const faKeys = Object.keys(_dictionaries['fa']).sort();
    expect(faKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(60); // sanity: the dict is substantial
  });

  it('no empty translations', () => {
    for (const lang of ['en', 'fa'] as const) {
      for (const [key, value] of Object.entries(_dictionaries[lang])) {
        expect(value.trim(), `${lang}.${key} is empty`).not.toBe('');
      }
    }
  });
});

describe('i18n · translation behaviour', () => {
  it('interpolates {params} and leaves unknown placeholders intact', () => {
    expect(t('en', 'budget.remaining', { amount: '12' })).toBe('12 left');
    const faPriority = t('fa', 'tasks.priority', { n: 2 });
    expect(faPriority).toContain('اولویت');
    expect(faPriority.endsWith('2')).toBe(true); // params pass through verbatim
    expect(t('en', 'tasks.priority', { n: 3 })).toBe('Priority 3');
    expect(t('en', 'missing.key.entirely')).toBe('missing.key.entirely'); // safe fallback
  });

  it('locale and direction mapping per language', () => {
    expect(localeFor('en')).toBe('en-US');
    expect(localeFor('fa')).toBe('fa-IR');
    expect(dirForLang('en')).toBe('ltr');
    expect(dirForLang('fa')).toBe('rtl');
  });
});