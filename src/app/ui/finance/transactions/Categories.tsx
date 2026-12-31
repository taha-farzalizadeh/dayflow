import {ask} from '../../Confirm';
import { Button, Input, NativeSelect } from '../../Controls';
import {CategoryMark} from '../../icons';
import { useState } from 'react';
import { useDisplay, problem, type Data } from './model';
export function Categories({ data }: { data: Data }) {
  const { l } = useDisplay(data);
  const [kind, type] = useState<'income' | 'expense'>('expense'),
    [id, edit] = useState(''),
    [msg, set] = useState('');
  const list = data.cats.filter((c) => c.kind === kind),
    item = list.find((c) => c.id === id);
  async function run(action: () => Promise<unknown>, done = false) {
    try {
      await action();
      set(l('saved'));
      if (done) edit('');
    } catch (e) {
      set(problem(e, l));
    }
  }
  const live = list.filter((c) => !c.archivedAt);
  return (
    <section className="card tx-tools">
      <div className="fin-row">
        {(['expense', 'income'] as const).map((k) => (
          <Button
            key={k}
            aria-pressed={kind === k}
            onClick={() => {
              type(k);
              edit('');
            }}
          >
            {l(k)}
          </Button>
        ))}
        <Button className="btn btn-primary" onClick={() => edit('new')}>
          + {l('newCategory')}
        </Button>
      </div>
      {msg && <p role="status">{msg}</p>}
      {id && (
        <form
          className="tx-form"
          key={id}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget),
              v = (name: string) => String(f.get(name) ?? '').trim();
            void run(
              () =>
                data.api.category(
                  kind,
                  item && v('name') === item.label ? item.name : v('name'),
                  v('icon'),
                  v('color'),
                  v('parent') || null,
                  item,
                ),
              true,
            );
          }}
        >
          <label>
            {l('title')}
            <Input name="name" required defaultValue={item?.label} autoFocus />
          </label>
          <div className="tx-pair">
            <label>
              {l('icon')}
              <Input name="icon" required defaultValue={item?.icon ?? '◆'} maxLength={6} />
            </label>
            <label>
              {l('color')}
              <Input type="color" name="color" defaultValue={item?.color ?? '#4338ca'} />
            </label>
          </div>
          <label>
            {l('parent')}
            <NativeSelect name="parent" defaultValue={item?.parentId ?? ''}>
              <option value="">{l('none')}</option>
              {live
                .filter((c) => !c.parentId && c.id !== id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
            </NativeSelect>
          </label>
          <div className="fin-row">
            <Button type="button" onClick={() => edit('')}>
              {l('cancel')}
            </Button>
            <Button className="btn btn-primary">{l('save')}</Button>
          </div>
          {item && (
            <>
              <NativeSelect aria-label={l('reassign')} name="target">
                {live
                  .filter((c) => c.id !== id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
              </NativeSelect>
              <Button
                type="button"
                onClick={async (e) => {
                  const target = String(new FormData(e.currentTarget.form!).get('target'));
                  if (await ask(l('askReassign')))
                    void run(() => data.api.changeCategory(item, 'reassign', target), true);
                }}
              >
                {l('reassign')}
              </Button>
            </>
          )}
        </form>
      )}
      {list.map((c) => {
        const i = live.indexOf(c);
        return (
          <div key={c.id} className="fin-row fin-line">
            <span className="tx-icon" style={{ backgroundColor: c.color }}>
              {c.systemKey?<CategoryMark name={c.systemKey}/>:c.icon}
            </span>
            <strong>
              {c.parentId ? data.catMap.get(c.parentId)?.label + ' / ' : ''}
              {c.label}
            </strong>
            <div className="tx-chips">
              {!c.archivedAt && (
                <>
                  <Button
                    aria-label={l('favorite')}
                    aria-pressed={!!c.favorite}
                    onClick={() => run(() => data.api.changeCategory(c, 'favorite'))}
                  >
                    {c.favorite ? '★' : '☆'}
                  </Button>
                  {[-1, 1].map((n) => (
                    <Button
                      key={n}
                      aria-label={l(n < 0 ? 'moveUp' : 'moveDown')}
                      disabled={!live[i + n]}
                      onClick={() => run(() => data.api.changeCategory(c, 'move', live[i + n]?.id))}
                    >
                      {n < 0 ? '↑' : '↓'}
                    </Button>
                  ))}
                  <Button
                    onClick={() => {
                      edit(c.id);
                      window.scrollTo(0, 0);
                    }}
                  >
                    {l('edit')}
                  </Button>
                </>
              )}
              <Button
                onClick={async () => {
                  if (c.archivedAt || await ask(l('confirm')))
                    void run(() => data.api.changeCategory(c, 'archive'), true);
                }}
              >
                {l(c.archivedAt ? 'restore' : 'archive')}
              </Button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
