import { Button, Input, BottomSheet } from './Controls';
import { useEffect, useState } from 'react';
import { useApp } from './context';
import { IconX, IconSearch, IconCheckCircle } from './icons';
export function Picker() {
  const { lang } = useApp();
  const [source, set] = useState<HTMLSelectElement>(),
    [q, search] = useState('');
  const close = () => {
    source?.focus({ preventScroll: true });
    set(undefined);
  };
  useEffect(() => {
    function pick(e: Event) {
      const el = e.target;
      if (
        !(el instanceof HTMLSelectElement) ||
        el.disabled ||
        el.multiple ||
        el.size > 1 ||
        !matchMedia('(max-width: 760px)').matches
      )
        return;
      if (e instanceof KeyboardEvent && !['Enter', ' ', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      if (e.type === 'click' || e.type === 'keydown') {
        search('');
        set(el);
      }
    }
    document.addEventListener('mousedown', pick, true);
    document.addEventListener('click', pick, true);
    document.addEventListener('keydown', pick, true);
    return () => {
      for (const name of ['mousedown', 'click', 'keydown']) document.removeEventListener(name, pick, true);
    };
  }, []);
  if (!source) return null;
  const list = Array.from(source.options).filter(
    (x) => !x.hidden && x.label.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const title =
    source.getAttribute('aria-label') ||
    source.labels?.[0]?.firstChild?.nodeValue?.trim() ||
    (lang === 'fa' ? 'انتخاب' : 'Choose');
  return (
    <BottomSheet className="picker" title={title} close={close}>
      <section>
        <header>
          <strong>{title}</strong>
          <Button type="button" onClick={close} aria-label={lang === 'fa' ? 'بستن' : 'Close'}>
            <IconX />
          </Button>
        </header>
        {source.length > 6 && (
          <label>
            <IconSearch size={17} />
            <Input
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder={lang === 'fa' ? 'جستجو…' : 'Search…'}
            />
          </label>
        )}
        <div className="pick-options">
          {list.map((o) => (
            <Button
              type="button"
              disabled={o.matches(':disabled')}
              key={o.index}
              ref={(el) => {
                if (el && o.selected && !q) el.scrollIntoView({ block: 'nearest' });
              }}
              aria-pressed={o.selected}
              onClick={() => {
                if (source.isConnected && !o.selected) {
                  source.selectedIndex = o.index;
                  source.dispatchEvent(new Event('input', { bubbles: true }));
                  source.dispatchEvent(new Event('change', { bubbles: true }));
                }
                close();
              }}
            >
              {o.label}
              {o.selected && <IconCheckCircle size={18} />}
            </Button>
          ))}
          {!list.length && <p>{lang === 'fa' ? 'موردی پیدا نشد' : 'No matches'}</p>}
        </div>
      </section>
    </BottomSheet>
  );
}

export function FilterSheet({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  const { lang } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" className="filter-chip" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <BottomSheet
        open={open}
        className="picker filter-panel"
        title={lang === 'fa' ? 'فیلترها' : 'Filters'}
        close={() => setOpen(false)}
      >
        <section>
          <header>
            <strong>{title}</strong>
            <Button type="button" onClick={() => setOpen(false)}>
              {lang === 'fa' ? 'تأیید' : 'Done'}
            </Button>
          </header>
          <div className="filter-fields">{children}</div>
        </section>
      </BottomSheet>
    </>
  );
}
