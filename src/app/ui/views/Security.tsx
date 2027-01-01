import { feedback, savedFeedback, failedFeedback, reportSave, reloadAfterSuccess } from '../Feedback';
import { uuidv7 } from '../../../core/domain/ids';
import {ask,askText,ConfirmationHost} from '../Confirm';
import { Button, Input, NativeSelect } from '../Controls';
import {Loading} from '../Primitives';
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
  type FormEvent,
} from 'react';
import { liveQuery } from 'dexie';
import { useApp } from '../context';
import { useCal } from '../calendar/data';
import { useLiveData } from '../hooks';
import { LockManager } from '../../../core/crypto/lock';
import { makeLock, unlock, getLockRecord } from '../../../core/crypto/keys';
import { toBase64 } from '../../../core/crypto/cipher';
import { rwTransaction } from '../../../core/db/transaction';
import {addMonthsKey} from '../../../modules/finance/domain/debt-rules';
import {receiptUsage,receiptPrefix,oldReceipts,type ReceiptCleanup} from '../../../core/db/receipts';
import { exportBackupBlob } from '../../../core/backup/export';
import { importBackup } from '../../../core/backup/import';
import { schemaRegistry } from '../../data';

import { normalizeDigits } from '../../../core/domain/money';
import { FinanceEnhancedService } from '../../../modules/finance';

import { Card } from '../components';
import './security.css';

const Access = createContext({
  enabled: false,
  activate: (_key: CryptoKey) => {},
  lock: () => {},
  sync: () => {},
});
const tabId=uuidv7(); function lockOtherTabs() {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('dayflow-lock');
  channel.postMessage(tabId);
  channel.close();
}
const random = () => crypto.getRandomValues(new Uint8Array(32));
async function platform(id: ArrayBuffer) {
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: random(),
      allowCredentials: [{ id, type: 'public-key' }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: new TextEncoder().encode('dayflow-local-v1') } } },
    },
  })) as PublicKeyCredential;
  if (!assertion) throw Error();
  const secret = assertion.getClientExtensionResults().prf?.results?.first;
  if (!secret) throw Error();
  return toBase64(
    ArrayBuffer.isView(secret)
      ? new Uint8Array(secret.buffer, secret.byteOffset, secret.byteLength)
      : new Uint8Array(secret),
  );
}
export function Gate({ children }: { children: ReactNode }) {
  const {
    services: { db },
    lang,
    t,
  } = useApp();
  const l = (a: string, b: string) => (lang === 'fa' ? b : a);
  const [state, set] = useState('loading'),
    [bio, B] = useState<ArrayBuffer>(),
    [error, E] = useState(false),
    [busy, P] = useState(false),
    [recover, R] = useState(false);
  const manager = useRef<LockManager | null>(null);
  const secure = db.table('secure');
  useEffect(() => {
    let live = true;
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('dayflow-lock');
    if (channel) channel.onmessage = e => {if(e.data!==tabId)location.reload()};

    Promise.all([getLockRecord(db), secure.get('platform'), secure.get('timeout')])
      .then(([record, device, idle]) => {
        if (!live) return;
        const m = new LockManager({ idleMs: (idle?.value ?? 300) * 1000 });
        manager.current = m;
        m.attach(window);
        m.onLock(() => set('locked'));
        B(device?.id);
        set(record ? 'locked' : 'off');
      })
      .catch(() => set('failed'));
    return () => {
      live = false;
      channel?.close();
      manager.current?.dispose();
    };
  }, [db]);
  async function enter(value: string, device = false) {
    if (busy) return;
    P(true);
    E(false);
    try {
      const key = await unlock(
        db,
        device ? await platform(bio!) : normalizeDigits(value.trim()),
        device ? 'platform' : recover ? 'recovery' : 'lock',
      );
      if (recover && !device) {
        if (
          !await ask(
            l(
              'Remove the PIN and device unlock? Set a new PIN in Settings.',
              'رمز و ورود دستگاه حذف شوند؟ رمز تازه را در تنظیمات بسازید.',
            ),
          )
        )
          return;
        await secure.bulkDelete(['lock', 'platform', 'recovery']);
        reloadAfterSuccess();
        return;
      }
      manager.current!.setKey(key);
      set('open');
      feedback(l('Unlocked', 'قفل باز شد'));
    } catch {
      failedFeedback();
      E(true);
    } finally {
      P(false);
    }
  }
  if (state === 'loading' || state === 'failed')
    return <Loading failed={state==='failed'} label={t(state==='loading'?'common.loading':'common.error')}/>;
  if (state === 'locked' && !crypto.subtle)
    return <main className="vault"><p>{l('Open Dayflow over HTTPS to unlock it.', 'برای باز کردن قفل، دی‌فلو را از طریق HTTPS باز کنید.')}</p></main>;
  if (state === 'locked')
    return (
      <main className="vault"><ConfirmationHost/>
        <form
          className="card col safe"
          onSubmit={(e) => {
            e.preventDefault();
            void enter(String(new FormData(e.currentTarget).get('secret')));
            e.currentTarget.reset();
          }}
        >
          <img width="40" src={import.meta.env.BASE_URL + 'icon.svg'} alt="" />
          <h1>{t('app.name')}</h1>
          <label>
            {recover ? l('Recovery code', 'کد بازیابی') : l('PIN', 'رمز ورود')}
            <Input
              key={String(recover)}
              type="password"
              autoComplete="off"
              name="secret"
              inputMode={recover ? 'text' : 'numeric'}
              required
              autoFocus
            />
          </label>
          {error && (
            <p role="alert">
              {l('Could not unlock. Check your credentials.', 'ورود ممکن نشد. رمز را بررسی کنید.')}
            </p>
          )}
          <Button className="btn btn-primary" disabled={busy}>
            {l('Unlock', 'ورود')}
          </Button>
          {bio && (
            <Button className="btn btn-subtle" type="button" onClick={() => enter('', true)}>
              {l('Use device verification', 'ورود با تأیید دستگاه')}
            </Button>
          )}
          <Button className="btn btn-ghost" type="button" onClick={() => R(!recover)}>
            {recover ? l('Use PIN', 'ورود با رمز') : l('Forgot PIN?', 'رمز را فراموش کرده‌اید؟')}
          </Button>
          {recover && (
            <small>
              {l(
                'Without the code or device verification there is no reset. Clearing browser storage erases local data. Restore only from a separate backup.',
                'بدون کد یا تأیید دستگاه بازیابی ممکن نیست. پاک کردن حافظه مرورگر داده‌ها را حذف می‌کند. فقط نسخه پشتیبان جداگانه قابل بازیابی است.',
              )}
            </small>
          )}
        </form>
      </main>
    );
  return (
    <Access.Provider
      value={{
        enabled: state === 'open',
        activate: (key) => {
          manager.current!.setKey(key);
          set('open');
        },
        lock: () => {
          lockOtherTabs();
          manager.current?.lock();
        },
        sync: reloadAfterSuccess,
      }}
    >
      <ConfirmationHost/>{children}
    </Access.Provider>
  );
}
function Security() {
  const {
      services: { db },
      t,
    } = useApp(),
    { l, num } = useCal(),
    { enabled, activate, lock, sync } = useContext(Access);
  const [code, C] = useState(''),
    [busy, P] = useState(false),
    [error, E] = useState(false),
    [supported, U] = useState(false);
  const secure = db.table('secure');
  const { data } = useLiveData(() => liveQuery(() => secure.bulkGet(['platform', 'timeout'])), [db]);
  useEffect(() => {
    if (window.PublicKeyCredential)
      void PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()
        .then(U)
        .catch(() => U(false));
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      f = new FormData(form),
      v = (k: string) => normalizeDigits(String(f.get(k) ?? '')),
      action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    E(false);
    P(true);
    try {
      if (enabled) await unlock(db, v('old'));
      else if (await getLockRecord(db)) throw Error();
      if (action === 'disable') {
        if (!await ask(l('Disable app lock?', 'قفل برنامه غیرفعال شود؟'))) return;
        await secure.bulkDelete(['lock', 'platform', 'recovery']);
        sync();
        return;
      }
      if (action === 'device') {
        if (data?.[0]) await secure.delete('platform');
        else {
          const cred = (await navigator.credentials.create({
            publicKey: {
              challenge: random(),
              rp: { name: 'Dayflow' },
              user: { id: random(), name: 'Dayflow', displayName: 'Dayflow' },
              pubKeyCredParams: [
                { type: 'public-key', alg: -7 },
                { type: 'public-key', alg: -257 },
              ],
              authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
              extensions: { prf: {} },
            },
          })) as PublicKeyCredential;
          const { record } = await makeLock(await platform(cred.rawId));
          await secure.put({ ...record, key: 'platform', id: cred.rawId });
        }
        form.reset();
        sync();
        return;
      }
      if (!/^\d{8,}$/.test(v('pin')) || v('pin') !== v('again')) throw Error();
      const recovery = Array.from(random().slice(0, 16), (x) => x.toString(16).padStart(2, '0')).join('');
      const [a, b] = await Promise.all([makeLock(v('pin')), makeLock(recovery)]);
      await rwTransaction(db, ['secure'], async () => {
        await secure.delete('platform');
        await secure.bulkPut([a.record, { ...b.record, key: 'recovery' }]);
      });
      form.reset();
      activate(a.sessionKey);
      lockOtherTabs();
      savedFeedback();
      C(recovery);
    } catch {
      failedFeedback();
      E(true);
    } finally {
      P(false);
    }
  }
  return (
    <Card className="safe col">
      <header>
        <h2>{l('App lock', 'قفل برنامه')}</h2>
        <b>{enabled || code ? l('Enabled', 'فعال') : l('Off', 'غیرفعال')}</b>
      </header>
      <small>
        {l(
          'Locks the interface only. Local database records are not encrypted by this PIN. Keep your recovery code separately.',
          'رمز فقط رابط برنامه را قفل می‌کند و پایگاه داده محلی را رمزگذاری نمی‌کند. کد بازیابی را جدا نگه دارید.',
        )}
      </small>
      {code ? (
        <>
          <p>
            {l(
              'Save this one-time recovery code now. It replaces any previous code.',
              'این کد بازیابی یک‌بارمصرف را ذخیره کنید. کد قبلی باطل شد.',
            )}
          </p>
          <code dir="ltr">{code}</code>
          <Button className="btn btn-primary" onClick={sync}>
            {l('Saved · lock now', 'ذخیره کردم؛ قفل شود')}
          </Button>
        </>
      ) : (
        <>
          {enabled && (
            <>
              <Button className="btn btn-primary" onClick={lock}>
                {l('Lock now', 'قفل فوری')}
              </Button>
              <label>
                {l('Lock after inactivity', 'قفل پس از بی‌فعالیتی')}
                <NativeSelect
                  value={data?.[1]?.value ?? 300}
                  onChange={async (e) => {
                    await secure.put({ key: 'timeout', value: +e.target.value }).then(sync, failedFeedback);
                  }}
                >
                  {[15, 60, 300, 900].map((x) => (
                    <option key={x} value={x}>
                      {num(x < 60 ? x : x / 60)} {x < 60 ? l('seconds', 'ثانیه') : l('minutes', 'دقیقه')}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </>
          )}
          <details>
            <summary>{enabled ? l('Manage PIN', 'مدیریت رمز') : l('Set PIN', 'تنظیم رمز')}</summary>
            <form onSubmit={submit} className="col">
              {enabled && (
                <label>
                  {l('Current PIN', 'رمز فعلی')}
                  <Input type="password" name="old" inputMode="numeric" required />
                </label>
              )}
              <label>
                {l('New PIN · 8+ digits', 'رمز جدید · حداقل ۸ رقم')}
                <Input name="pin" type="password" autoComplete="new-password" inputMode="numeric" />
              </label>
              <label>
                {l('Confirm PIN', 'تکرار رمز')}
                <Input name="again" type="password" autoComplete="new-password" inputMode="numeric" />
              </label>
              {error && (
                <p role="alert">
                  {l(
                    'Check PIN and confirmation or device support.',
                    'رمز، تکرار آن و پشتیبانی دستگاه را بررسی کنید.',
                  )}
                </p>
              )}
              <Button disabled={busy} className="btn btn-primary">
                {t('common.save')}
              </Button>
              {enabled && supported && (
                <Button disabled={busy} value="device" className="btn btn-subtle">
                  {data?.[0]
                    ? l('Remove device verification', 'حذف تأیید دستگاه')
                    : l('Set up device verification if supported', 'تنظیم تأیید دستگاه در صورت پشتیبانی')}
                </Button>
              )}
              {enabled && (
                <Button disabled={busy} value="disable" className="btn btn-ghost">
                  {l('Disable lock', 'حذف قفل')}
                </Button>
              )}
            </form>
          </details>
        </>
      )}
    </Card>
  );
}
export function Controls() {
  const {
      services: { db, finance },
      updatePrefs,
      t,
    } = useApp(),
    { l, weekday, pref, save, num, date, time, today } = useCal();
  const api = new FinanceEnhancedService(db);
  const { data } = useLiveData(
    () =>
      liveQuery(async () => ({
        accounts: (await finance.accounts.getAll()).filter((a) => !a.archivedAt),
        options: await api.preferences(),
        last: await db.table('secure').get('lastBackup'),
      })),
    [db],
  );
  const [storage,showUsage]=useState<Awaited<ReturnType<typeof receiptUsage>>>();
  const [months, setMonths] = useState('12');
  const [plan, setPlan] = useState<ReceiptCleanup>();
  const period = /^[0-9]{1,3}$/.test(months) ? Number(months) : 0;
  const cutoff = period ? addMonthsKey(today, -period, { calendar: pref.j ? 'jalali' : 'gregorian' }) : '';
  const boundary = cutoff && date(new Date(cutoff + 'T12:00:00'));
  const [remaining,showRemaining]=useState<number>();
  const [progress,setProgress]=useState<number>();
  const updateProgress=(done:number,total:number)=>setProgress(Math.round(done*100/total));
  const [bytes, Y] = useState(0),
    [message, M] = useState(''),
    [busy, B] = useState(false),
    [preview, V] = useState<{ file: File; count: number; at: number; partial:boolean; receipts:number }>(),
    [mode, A] = useState<'merge' | 'replace'>('merge');
  useEffect(() => {
    void (async () => {
      const usage=await receiptUsage(db);
      showUsage(usage);
      const estimate=await navigator.storage?.estimate?.().catch(()=>undefined);
      if(estimate?.quota && estimate.usage!==undefined)showRemaining(Math.max(0,estimate.quota-estimate.usage));
      let size = 0;
      for (const name of ['medications', 'notes', 'transactions', 'tasks','debts'])
        await db.table(name).each((row) => {
          for (const item of [row.image, ...(row.attachments ?? [])]) if (item && !String(item).startsWith(receiptPrefix)) size += new Blob([item]).size;
        });
      Y(size);
    })().catch(() => Y(-1));
  }, [db]);
  async function cleanByAge(review?: ReceiptCleanup) {
    if (busy || !cutoff) return;
    if (review && !await ask(l(
      `Permanently delete ${num(review.files)} receipt files before ${boundary}? Transactions will stay. Export a full backup first if you may need the files.`,
      `حذف دائمی ${num(review.files)} فایل رسید پیش از ${boundary}؟ تراکنش‌ها باقی می‌مانند. اگر به فایل‌ها نیاز دارید ابتدا پشتیبان کامل بگیرید.`
    ))) return;
    B(true);
    setProgress(undefined);
    try {
      const result = await oldReceipts(db, cutoff, review);
      if (!review) {
        setPlan(result);
        return;
      }
      setPlan(undefined);
      feedback(l(`Deleted ${num(result.files)} receipts`, `${num(result.files)} رسید حذف شد`));
      showUsage(await receiptUsage(db));
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
      if (estimate?.quota && estimate.usage !== undefined) showRemaining(Math.max(0, estimate.quota - estimate.usage));
    } catch (err) {
      setPlan(undefined);
      if (err instanceof Error && err.message === 'changed')
        feedback(l('Receipts changed. Preview again.', 'رسیدها تغییر کرده‌اند. دوباره پیش‌نمایش بگیرید.'), true);
      else failedFeedback();
    } finally {
      B(false);
    }
  }
  async function execute(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      f = new FormData(form),
      passphrase = String(f.get('password')),
      file = (form.elements.namedItem('file') as HTMLInputElement | null)?.files?.[0];
    B(true);
    M('');
    setProgress(undefined);
    try {
      if (!file) {
        if (passphrase.length < 12 || passphrase !== f.get('confirmation')) {
          M(
            l(
              'Enter matching passwords of 12 or more characters.',
              'دو رمز یکسان با حداقل ۱۲ نویسه وارد کنید.',
            ),
          );
          return;
        }
        const bytes = await exportBackupBlob(db, { passphrase,omitReceipts:f.has('omitReceipts'),progress:updateProgress });
        const a = document.createElement('a'),
          url = URL.createObjectURL(bytes);
        a.href = url;
        a.download = (f.has('omitReceipts')?'Dayflow-no-receipts-':'Dayflow-') + new Date().toISOString().slice(0, 10) + '.dayflow';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        await db.table('secure').put({ key: 'lastBackup', at: Date.now(), size: bytes.size, partial:f.has("omitReceipts") });
        form.reset();
        feedback(l('Backup created', 'نسخه پشتیبان ساخته شد'));
        M(
          l(
            'Encrypted file created. Check your downloads.',
            'فایل رمزگذاری‌شده ساخته شد. دانلودها را بررسی کنید.',
          ),
        );
        return;
      }
      const options = { registry: schemaRegistry, passphrase, mode,progress:updateProgress,blobSafetyCopy:true };
      if (!preview) {
        const result = await importBackup(db, file, { ...options, preview: true });
        feedback(l('Backup verified', 'نسخه پشتیبان بررسی شد'));
        V({ file, count: Object.values(result.counts).reduce((a, b) => a + b, 0), at: result.exportedAt!, partial:!!result.omittedReceipts,receipts:result.receiptCount??0 });
        return;
      }
      if (
        file !== preview.file ||
        !await ask(
          mode === 'replace'
            ? l(
                preview.partial ? 'This backup excludes receipts. Replace your data and remove local receipts?' : 'Replace existing tables? This cannot be undone.',
                preview.partial ? 'این نسخه بدون رسید است. داده‌ها جایگزین و رسیدهای محلی حذف شوند؟' : 'داده‌های فعلی جایگزین شوند؟ بازگشت ممکن نیست.',
              )
            : l('Merge and overwrite older matching records?', 'ادغام شود و رکوردهای قدیمی‌تر جایگزین شوند؟'),
        )
      )
        return;
      await importBackup(db, file, options);
      form.reset();
      reloadAfterSuccess();
    } catch {
      failedFeedback();
      V(undefined);
      M(
        l(
          'Operation failed. Check the file, password and available storage.',
          'عملیات ناموفق بود. فایل، رمز و فضای آزاد را بررسی کنید.',
        ),
      );
    } finally {
      B(false);
    }
  }
  const size = (n: number) => n<1024 ? num(n)+' '+l('bytes','بایت') : n<1048576 ? num(Math.ceil(n/1024))+' '+l('KB','کیلوبایت') : num(Math.ceil(n/1048576))+' '+l('MB','مگابایت');
  return (
    <>
      <Card className="safe col">
        <h2>{l('Planning & money', 'برنامه‌ریزی و امور مالی')}</h2>
        <label>
          {l('First day of week', 'شروع هفته')}
          <NativeSelect
            value={pref.first}
            onChange={(e) => {
              const first = +e.target.value;
              void reportSave(Promise.all([save({ first }, true), updatePrefs({ first }),
                rwTransaction(db, ['settings'], async () => {
                const settings = db.table('settings');
                const row = await settings.get('planner.ui');
                await settings.put({ key: 'planner.ui', value: { ...row?.value, first } });
              })]));
            }}
          >
            {Array.from({ length: 7 }, (_, i) => (
              <option key={i} value={i}>
                {weekday(new Date(2023, 0, 1 + i).getTime())}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label>
          {l('Currency unit', 'واحد پول')}
          <NativeSelect
            value={Number(!!data?.options.toman)}
            onChange={(e) => reportSave(api.setPreference('toman', !!+e.target.value))}
          >
            <option value={0}>{l('Rial', 'ریال')}</option>
            <option value={1}>{l('Toman', 'تومان')}</option>
          </NativeSelect>
        </label>
        <label>
          {l('Default card', 'کارت پیش‌فرض')}
          <NativeSelect
            value={data?.options.account ?? ''}
            onChange={(e) => reportSave(api.setPreference('account', e.target.value))}
          >
            <option value="">{l('Automatic', 'خودکار')}</option>
            {data?.accounts.filter(a=>a.currency==='IRR').map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      </Card>
      {crypto.subtle ? <>
      <Security />
      <Card className="safe col">
        <header>
          <h2>{l('Backup & restore', 'پشتیبان و بازیابی')}</h2>
          <b>AES-GCM</b>
        </header>
        <small>
          {l(
            'Device lock credentials stay here. Lost backup passwords cannot be recovered.',
            'اطلاعات قفل دستگاه منتقل نمی‌شود. رمز فراموش‌شده پشتیبان قابل بازیابی نیست.',
          )}
        </small>
        <p>
          {l('Last export', 'آخرین خروجی')} ·{' '}
          {data?.last ? date(data.last.at) + ' ' + time(data.last.at) + ' · ' + size(data.last.size) + (data.last.partial ? l(' · without receipts',' · بدون رسید') : '') : '—'}
        </p>
        <form className="col" onSubmit={execute}>
          <label>
            {l('Backup password · 12+ characters', 'رمز پشتیبان · حداقل ۱۲ نویسه')}
            <Input type="password" name="password" required autoComplete="new-password" />
          </label>
          <label>
            {l('Confirm password', 'تکرار رمز پشتیبان')}
            <Input type="password" name="confirmation" required autoComplete="new-password" />
          </label>
          <label><Input type="checkbox" name="omitReceipts"/>
            {l('Smaller backup without financial receipts','پشتیبان سبک بدون رسیدهای مالی')}
          </label>
          <small>{l('Replacing data from a smaller backup also removes local receipts.','بازیابی به روش جایگزینی از نسخه سبک، رسیدهای محلی را هم حذف می‌کند.')}</small>
          <Button className="btn btn-primary" disabled={busy}>
            {l('Export encrypted backup', 'ذخیره پشتیبان رمزگذاری‌شده')}
          </Button>
        </form>
        <details>
          <summary>{l('Restore from file', 'بازیابی از فایل')}</summary>
          <form className="col" onSubmit={execute}>
            <Input name="file" type="file" required accept=".dayflow" onChange={() => V(undefined)} />
            <label>
              {l('File password', 'رمز فایل')}
              <Input type="password" name="password" autoComplete="off" onChange={() => V(undefined)} />
            </label>
            {preview && (
              <>
                <p>
                  {date(preview.at)} · {size(preview.file.size)} · {num(preview.count)}{' '}
                  {l('records', 'رکورد')} · {preview.partial ? l('No receipts included','بدون رسید') : num(preview.receipts)+' '+l('receipt files','فایل رسید')}
                </p>
                <NativeSelect value={mode} onChange={(e) => A(e.target.value as typeof mode)}>
                  <option value="merge">
                    {l(
                      'Merge · keep newer records and local settings',
                      'ادغام · حفظ رکورد جدیدتر و تنظیمات محلی',
                    )}
                  </option>
                  <option value="replace">{l('Replace tables in file', 'جایگزینی جدول‌های فایل')}</option>
                </NativeSelect>
              </>
            )}
            <Button disabled={busy} className="btn btn-subtle">
              {preview ? l('Restore', 'بازیابی') : l('Validate & preview', 'اعتبارسنجی و پیش‌نمایش')}
            </Button>
          </form>
        </details>
        {busy && <progress max={100} value={progress} />}
        <p role="status">{message}</p>
      </Card>
      </> : <Card className="safe col">
        <p>{l('App lock, encrypted backups and offline launch require HTTPS or localhost.', 'قفل برنامه، پشتیبان رمزگذاری‌شده و اجرای آفلاین به HTTPS یا localhost نیاز دارند.')}</p>
      </Card>}
      <Card className="safe col">
        <header>
          <h2>{l('Local data', 'داده‌های محلی')}</h2>
          <b>IndexedDB · {db.isOpen() ? l('Open', 'فعال') : l('Closed', 'بسته')}</b>
        </header>
        <p>
          {l('Stored images and attachments', 'تصاویر و پیوست‌ها')} · {bytes < 0 || !storage ? '—' : size(bytes+storage.bytes)}
        </p>
        {storage && <p>{l('Financial receipts','رسیدهای مالی')} · {num(storage.count)} · {size(storage.bytes)}</p>}
        {remaining!==undefined && remaining<100*1024*1024 && <p role="alert">
          {l('Low browser storage. Export a backup before adding more receipts.','فضای مرورگر کم است. پیش از افزودن رسیدهای بیشتر پشتیبان بگیرید.')}
        </p>}
        <details className="receipt-cleanup">
          <summary>{l('Clean up older receipts', 'پاک‌سازی رسیدهای قدیمی')}</summary>
          <div className="col">
            <label>
              {l('Older than (months)', 'قدیمی‌تر از چند ماه؟')}
              <Input inputMode="numeric" dir="ltr" disabled={busy} maxLength={3}
                value={months} onChange={e => {
                  const value = e.target.value.replace(/[۰-۹٠-٩]/g,d=>normalizeDigits(d));
                  if (/^\d{0,3}$/.test(value)) { setMonths(value); setPlan(undefined); }
                }}/>
            </label>
            <small>{cutoff ? l(`Transaction dates before ${boundary}`, `تراکنش‌های پیش از ${boundary}`) :
              l('Enter a positive number of months.', 'تعداد ماه را بیشتر از صفر وارد کنید.')}</small>
            <small>{l('Keeps transactions, balances, contract files and receipts shared with newer records or schedules.',
              'تراکنش‌ها، موجودی، مدارک قرارداد و رسیدهای مشترک با تراکنش‌های جدیدتر یا برنامه‌های تکراری حفظ می‌شوند.')}</small>
            {plan && plan.cutoff === cutoff ? <>
              <p role="status">{plan.files ? l(
                `${num(plan.files)} files across ${num(plan.records)} transactions · ${size(plan.bytes)}`,
                `${num(plan.files)} فایل در ${num(plan.records)} تراکنش · ${size(plan.bytes)}`
              ) : l('No eligible receipts.', 'رسیدی برای حذف پیدا نشد.')}</p>
              {!!plan.files && <Button className="btn btn-danger" disabled={busy} onClick={() => cleanByAge(plan)}>
                {l('Delete older receipts', 'حذف رسیدهای قدیمی')}
              </Button>}
            </> : <Button variant="secondary" disabled={busy || !cutoff} onClick={() => cleanByAge()}>
              {l('Preview cleanup', 'پیش‌نمایش پاک‌سازی')}
            </Button>}
          </div>
        </details>
        {!!storage?.reclaimable && <Button disabled={busy} onClick={async()=>{
          if(!await ask(l('Delete only files no longer linked to any record?','فقط فایل‌های بدون پیوند به رکوردها حذف شوند؟')))return;
          B(true);
          try {showUsage(await receiptUsage(db,true));savedFeedback()}catch{failedFeedback()}finally{B(false)}
        }}>{l('Remove unused receipts','حذف رسیدهای بدون استفاده')} · {size(storage.reclaimable)}</Button>}
        <small>
          {l(
            'On this device only. No backend, analytics, external AI or automatic cloud sync.',
            'فقط روی این دستگاه؛ بدون سرور، تحلیل رفتار، هوش مصنوعی خارجی یا همگام‌سازی ابری خودکار.',
          )}
        </small>
        <Button
          className="btn btn-danger"
          disabled={busy}
          onClick={async () => {
            if (
              !await ask(
                l(
                  'Erase all local records, settings and credentials? Export a backup first.',
                  'همه داده‌ها، تنظیمات و قفل حذف شوند؟ ابتدا پشتیبان بگیرید.',
                ),
              )
            )
              return;
            const word = l('ERASE', 'حذف');
            if (await askText(l('Type ', 'بنویسید ') + word) !== word) return;
            try {
              await rwTransaction(
                db,
                db.tables.map((x) => x.name),
                async () => {
                  for (const x of db.tables) await x.clear();
                },
              );
              reloadAfterSuccess();
            } catch {
              failedFeedback();
              M(t('common.error'));
            }
          }}
        >
          {l('Clear all local data', 'پاک کردن همه داده‌ها')}
        </Button>
      </Card>
    </>
  );
}
