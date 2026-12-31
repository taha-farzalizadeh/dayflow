import { expect, it } from 'vitest';
import { occasions } from './occasions';

it('combines Nowruz with Eid and respects both visibility settings', () => {
  expect(occasions('2026-03-21', false).map((x) => x.title)).toEqual([
    'Nowruz',
    'Eid al-Fitr',
  ]);
  expect(occasions('2026-12-21', true, false, true)).toEqual([]);
  expect(occasions('2026-12-21', true, true)).toContainEqual({
    title: 'شب یلدا',
    holiday: false,
  });
  expect(occasions('2026-12-23', false)[0]?.holiday).toBe(true);
  expect(occasions('2026-06-02', false)).toEqual([]);
});
