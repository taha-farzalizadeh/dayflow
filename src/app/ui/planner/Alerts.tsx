import { useMemo } from 'react';
import { useBook, alertEntries } from '../finance/budgets/shared';
import { useLabels } from '../finance/labels';
import { useApp } from '../context';
import { at, type Item } from '../calendar/data';
export function useBudgetItems() {
  const { data } = useBook(),
    { todayKey, lang } = useApp(),
    l = useLabels();
  return useMemo(() => {
    const result: Item[] = [];
    if (data)
      for (const [id, title] of alertEntries(data, todayKey, l, lang)) {
        if (data.book.goals.some((g) => g.id === id || g.id + 'due' === id)) continue;
        const start = at(todayKey);
        result.push({
          id: id.replace(/reset$/, ''),
          key: id + todayKey,
          kind: 'budget',
          title,
          start,
          end: start,
          alerts: [start],
          all: true,
        });
      }
    return result;
  }, [data, todayKey, lang]);
}
