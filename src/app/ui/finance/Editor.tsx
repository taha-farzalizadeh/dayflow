import { feedback } from '../Feedback';
import { Button, Input, NativeSelect, Dialog, BottomSheet } from '../Controls';
import { useState } from 'react';

import { normalizeDigits, parseDisplayAmount } from '../../../core/domain/money';
import type { Account, FinanceEnhancedService } from '../../../modules/finance';
import {useApp} from '../context';
import {currencyLabel} from '../format';
import { banks, bankKey, findBank } from './banks';
import { IconCheckCircle, IconSearch, IconX } from '../icons';
import { useLabels } from './labels';

export type Edit = { kind: 'account'; item?: Account };
export const symbols = { bank: '▥', wallet: '◫', cash: '¤', savings: '◆' };
export function Editor({
  edit,
  previousDigits,
  service,
  toman,
  close,
  done,
}: {
  edit: Edit;
  previousDigits?: string;
  service: FinanceEnhancedService;
  toman: boolean;
  close: () => void;
  done: () => void;
}) {
  const {lang} = useApp();
  const l = useLabels();
  const a = edit.item;
  const currency = a?.currency ?? 'IRR';
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');

  const [bank, setBank] = useState(a?.bankName ?? '');
  const [name, setName] = useState(a?.name ?? '');
  const [color, setColor] = useState(a?.color ?? '#5042b9');
  const [choosing, choose] = useState(false);
  const [query, search] = useState('');
  const preset = findBank(bank);
  const fa = lang === 'fa';
  function selectBank(value: string) {
    const match = findBank(value);
    if (!name.trim() || name === bank) setName(value);
    setBank(value);
    if (match) setColor(match[2]);
    choose(false);
  }

  function invalid(message: string) {
    feedback(message, true);
    setError(message);
  }
  async function save(data: FormData) {
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const name = get('name'),
      bankName = get('bankName') || undefined,
      color = get('color');
    if (!name || [name, bankName ?? ''].some((s) => /\d{12}/.test(normalizeDigits(s).replace(/\D/g, ''))))
      return invalid(l('safe'));
    setBusy(true);
    try {
      const last4 = normalizeDigits(get('last4'));
      if (last4 && !/^\d{4}$/.test(last4)) return invalid(l('last'));

        const fields = {
          name, last4: last4 || undefined,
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
            return invalid(l('invalid'));
          }
          await service.createAccount({
            ...fields,
            currency,

            openingBalanceMinor,
          });
        }
      done();
    } catch (e) {
      invalid(l('error'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      
      className="fin-editor"
      title={l(a ? 'editAccount' : 'newAccount')}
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
          {l(a ? 'editAccount' : 'newAccount')}
        </h2>
        <input type="hidden" name="bankName" value={bank} />
        <Button type="button" className="bank-choice" onClick={() => { search(''); choose(true); }}>
          <i style={{background:color}}/>
          <span>{bank || l('bankName')}</span>
          <IconSearch size={18}/>
        </Button>
        <label>
          {l('name')}
          <Input name="name" required maxLength={60} value={name} onChange={e=>setName(e.target.value)} />
        </label>
        <label>{l('last')}
          <Input dir="ltr" name="last4" inputMode="numeric" autoComplete="off" maxLength={4} defaultValue={a?.last4 ?? previousDigits} placeholder="••••"/>
        </label>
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
        <label>
          {l('color')}
          <Input name="color" type="color" value={color} onChange={e=>setColor(e.target.value)} />
        </label>
        {preset && color !== preset[2] && (
          <Button type="button" className="btn btn-ghost" onClick={()=>setColor(preset[2])}>
            {fa ? 'بازگرداندن رنگ بانک' : 'Restore bank color'}
          </Button>
        )}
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
      {choosing && (
        <BottomSheet title={l('bankName')} className="picker bank-picker" close={()=>choose(false)}>
          <section>
            <header>
              <strong>{l('bankName')}</strong>
              <Button type="button" aria-label={l('cancel')} onClick={()=>choose(false)}><IconX/></Button>
            </header>
            <label>
              <IconSearch size={17}/>
              <Input type="search" maxLength={60} value={query} onChange={e=>search(e.target.value)}
                placeholder={fa?'جستجو یا نوشتن نام بانک':'Search or type a bank name'}
                onKeyDown={e=>{
                  if(e.key==='Enter'){e.preventDefault();if(query.trim())selectBank(query.trim())}
                }}/>
            </label>
            <div className="pick-options">
              {query.trim() && !findBank(query) && (
                <Button type="button" onClick={()=>selectBank(query.trim())}>
                  {fa?'استفاده از':'Use'} «{query.trim()}»
                </Button>
              )}
              {bank && !query && <Button type="button" onClick={()=>{setBank('');choose(false)}}>
                {fa?'حذف نام بانک':'Clear bank name'}
              </Button>}
              {banks.filter(([f,e])=>[f,e].some(v=>bankKey(v).includes(bankKey(query)))).map(b=>(
                <Button key={b[1]} type="button" aria-pressed={preset===b} onClick={()=>selectBank(b[fa?0:1])}>
                  <i style={{background:b[2]}}/><span>{b[fa?0:1]}</span>
                  {preset===b && <IconCheckCircle size={18}/>}
                </Button>
              ))}
            </div>
          </section>
        </BottomSheet>
      )}
    </Dialog>
  );
}
