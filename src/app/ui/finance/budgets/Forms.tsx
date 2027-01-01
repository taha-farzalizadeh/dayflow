import { feedback } from '../../Feedback';
import { Button, Input } from '../../Controls';
import { useRef, useState, type ReactNode } from 'react';
import { parseDisplayAmount } from '../../../../core/domain/money';
import type { CurrencyCode } from '../../../../core/domain/types';
import { displayDate, readDate, decimal } from '../transactions/model';
import { Modal } from '../transactions/Transactions';
import { useLabels } from '../labels';
export function errorText(err: unknown, l: ReturnType<typeof useLabels>) {
  for (const k of [
    'duplicateLimit',
    'badThreshold',
    'changed',
    'insufficient',
    'overdrawn',
    'badDate',
  ] as const)
    if (err instanceof Error && err.message === k) return l(k);
  if (err instanceof Error && err.name !== 'Error' && !('code' in err)) return l('error');
  return l('invalidBudget');
}
export function Amount({
  label,
  name,
  currency,
  toman,
  value,
  required = false,
}: {
  label: string;
  name: string;
  currency: CurrencyCode;
  toman: boolean;
  value?: number;
  required?: boolean;
}) {
  const l = useLabels();
  return (
    <label>
      {label} · {currency === 'IRR' && toman ? l('toman') : currency}
      <Input
        name={name}
        inputMode="decimal"
        dir="ltr"
        required={required}
        defaultValue={value === undefined ? '' : decimal(value, currency, toman).replace(/\.0+$/, '')}
      />
    </label>
  );
}
export function DateField({
  label,
  name,
  j,
  value,
}: {
  label: string;
  name: string;
  j: boolean;
  value: string;
}) {
  return (
    <label>
      {label}
      <Input required name={name} dir="ltr" calendar={j} defaultValue={displayDate(value, j)} />
    </label>
  );
}
export function fields(f: FormData, currency: CurrencyCode, toman: boolean, j: boolean) {
  const get = (key: string) => String(f.get(key) ?? '').trim();
  return {
    get,
    amount: (k: string) => parseDisplayAmount(get(k), currency, toman),
    date: (k: string) => readDate(get(k), j),
  };
}
export function Form({
  title,
  children,
  save,
  close,
}: {
  title: string;
  children: ReactNode;
  save: (data: FormData) => Promise<unknown>;
  close: () => void;
}) {
  const [err, set] = useState(''),
    [busy, wait] = useState(false),
    guard = useRef(false),
    l = useLabels();
  return (
    <Modal title={title} close={close}>
      <form
        className="tx-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (guard.current) return;
          guard.current = true;
          wait(true);
          try {
            await save(new FormData(e.currentTarget));
          } catch (e) {
            feedback(errorText(e, l), true);
            set(errorText(e, l));
          } finally {
            guard.current = false;
            wait(false);
          }
        }}
      >
        {children}
        <footer>
          {err && <p role="alert">{err}</p>}
          <div className="fin-row">
            <Button className="btn btn-ghost" type="button" onClick={close}>
              {l('cancel')}
            </Button>
            <Button className="btn btn-primary" disabled={busy}>
              {l('save')}
            </Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}
