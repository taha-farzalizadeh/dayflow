import { Button, Input, NativeSelect, Dialog } from '../Controls';
import { useState } from 'react';

import { normalizeDigits, parseDisplayAmount } from '../../../core/domain/money';
import type { Account, Card, FinanceEnhancedService } from '../../../modules/finance';
import {useApp} from '../context';
import {currencyLabel} from '../format';
import { useLabels } from './labels';

export type Edit = { kind: 'account'; item?: Account } | { kind: 'card'; item?: Card };
export const symbols = { bank: '▥', wallet: '◫', cash: '¤', savings: '◆' };
export function Editor({
  edit,
  accounts,
  selected,
  service,
  toman,
  close,
  done,
}: {
  edit: Edit;
  accounts: Account[];
  selected?: string;
  service: FinanceEnhancedService;
  toman: boolean;
  close: () => void;
  done: () => void;
}) {
  const {lang} = useApp();
  const l = useLabels();
  const a = edit.kind === 'account' ? edit.item : undefined,
    c = edit.kind === 'card' ? edit.item : undefined;
  const currency = a?.currency ?? 'IRR';
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');

  async function save(data: FormData) {
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const name = get('name'),
      bankName = get('bankName') || undefined,
      color = get('color');
    if (!name || [name, bankName ?? ''].some((s) => /\d{12}/.test(normalizeDigits(s).replace(/\D/g, ''))))
      return setError(l('safe'));
    setBusy(true);
    try {
      if (edit.kind === 'account') {
        const fields = {
          name,
          bankName,
          color,
          icon: get('icon'),
          kind: a?.kind === 'credit' ? a.kind : (get('kind') as Account['kind']),
        };
        if (a) await service.updateAccount(a.id, fields);
        else {
          let openingBalanceMinor;
          try {
            openingBalanceMinor = parseDisplayAmount(get('opening'), currency, toman);
          } catch {
            return setError(l('invalid'));
          }
          await service.createAccount({
            ...fields,
            currency,

            openingBalanceMinor,
          });
        }
      } else {
        const last4 = normalizeDigits(get('last4')),
          expiry = normalizeDigits(get('expiry')).match(/^(0?[1-9]|1[012])\/(\d{4})$/);
        if (!/^\d{4}$/.test(last4) || !expiry || Number(expiry[2]) < 2024) return setError(l('badCard'));
        const fields = {
          nickname: name,
          bankName,
          color,
          last4,
          expiryMonth: Number(expiry[1]),
          expiryYear: Number(expiry[2]),
          accountId: get('accountId'),
          status: get('status') as Card['status'],
        };
        if (c) await service.updateCard(c.id, fields);
        else await service.createCard(fields);
      }
      done();
    } catch (e) {
      setError(e instanceof Error && 'code' in e && e.code === 'CARD_EXPIRED' ? l('badCard') : l('error'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      
      className="fin-editor"
      title={edit.kind === 'account' ? l(a ? 'editAccount' : 'newAccount') : l(c ? 'editCard' : 'newCard')}
      close={()=>{if(!busy)close()}}
    >
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <h2 id="fin-title">
          {edit.kind === 'account' ? l(a ? 'editAccount' : 'newAccount') : l(c ? 'editCard' : 'newCard')}
        </h2>
        <label>
          {l(edit.kind === 'account' ? 'name' : 'nickname')}
          <Input name="name" autoFocus required maxLength={60} defaultValue={a?.name ?? c?.nickname} />
        </label>
        <label>
          {l('bankName')}
          <Input name="bankName" maxLength={60} defaultValue={edit.item?.bankName} />
        </label>
        {edit.kind === 'account' ? (
          <>
            {a?.kind !== 'credit' && (
              <label>
                {l('kind')}
                <NativeSelect name="kind" defaultValue={a?.kind}>
                  {(['bank', 'cash', 'wallet', 'savings'] as const).map((k) => (
                    <option key={k} value={k}>
                      {l(k)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            {!a && (
              <>
                <label>
                  {l('opening')} · {currency === 'IRR' ? l(toman ? 'toman' : 'IRR') : currencyLabel(currency,lang)}
                  <Input name="opening" dir="ltr" inputMode="decimal" />
                </label>
              </>
            )}
            <label>
              {l('icon')}
              <NativeSelect name="icon" defaultValue={a?.icon ?? symbols.bank}>
                {a && !Object.values(symbols).includes(a.icon) && <option>{a.icon}</option>}
                {(Object.keys(symbols) as (keyof typeof symbols)[]).map((k) => (
                  <option key={k} value={symbols[k]}>
                    {symbols[k]} {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </>
        ) : (
          <>
            <label>
              {l('account')}
              <NativeSelect name="accountId" required defaultValue={c?.accountId ?? selected}>
                {accounts.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name} · {row.currency}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('last')}
              <Input
                required
                dir="ltr"
                name="last4"
                inputMode="numeric"
                maxLength={4}
                defaultValue={c?.last4}
              />
            </label>
            <label>
              {l('expiry')}
              <Input
                name="expiry"
                required
                dir="ltr"
                maxLength={7}
                defaultValue={
                  c?.expiryYear ? String(c.expiryMonth).padStart(2, '0') + '/' + c.expiryYear : ''
                }
              />
            </label>
            <label>
              {l('status')}
              <NativeSelect name="status" defaultValue={c?.status}>
                {(['active', 'blocked', 'expired', 'cancelled'] as const).map((k) => (
                  <option key={k} value={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </>
        )}
        <label>
          {l('color')}
          <Input name="color" type="color" defaultValue={edit.item?.color ?? '#5042b9'} />
        </label>
        <small>{l('safe')}</small>
        {error && <strong role="alert">{error}</strong>}
        <footer>
          <Button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>
            {l('cancel')}
          </Button>
          <Button className="btn btn-primary" disabled={busy}>
            {l('save')}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
