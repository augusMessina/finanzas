import { ChevronDown, CircleCheck, Check as CheckIcon } from 'lucide-react';
import { DropdownMenu as M } from 'radix-ui';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BankOption, LinkResult } from '../../../shared/ipc.ts';
import { api, useApi, useEvent } from '../lib/api.ts';
import { localize } from '../../../shared/i18n/i18n.ts';
import { homeCountry, rankBanks, sameBank, type BankRef } from '../lib/banks.ts';
import { formatLocaleInUse } from '../lib/format.ts';
import type { Language } from '../../../shared/i18n/languages.ts';
import { Button, Dialog, InlineError, SearchInput, Skel } from './ui.tsx';

export type LinkStep = 'choose' | 'waiting' | 'done';

/** State machine for linking a bank: choose → log in in the browser → back via deep link or paste. */
export function useLink(onLinked?: (r: LinkResult) => void) {
  const [step, setStep] = useState<LinkStep>('choose');
  const [result, setResult] = useState<LinkResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const finished = useCallback(
    (r: LinkResult) => {
      setResult(r);
      setStep('done');
      setBusy(false);
      onLinked?.(r);
    },
    [onLinked],
  );
  useEvent('link:completed', finished);
  useEvent('link:failed', useCallback((e: { message: string }) => (setError(new Error(e.message)), setBusy(false)), []));

  const start = async (bank: BankRef | null) => {
    if (!bank) return;
    setError(null);
    try {
      await api['link:start']({ aspspName: bank.name, country: bank.country });
      setStep('waiting');
    } catch (e) {
      setError(e);
    }
  };
  const paste = async (url: string) => {
    setError(null);
    setBusy(true);
    try {
      finished(await api['link:complete'](url.trim()));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const cancel = () => {
    if (step === 'waiting') void api['link:cancel']().catch(() => undefined);
    setStep('choose');
    setError(null);
  };
  return { step, result, error, busy, start, paste, cancel };
}

export function Steps({ n }: { n: number }) {
  return (
    <div className="flex gap-1.5" aria-hidden="true">
      {[1, 2, 3].map((i) => <span key={i} className="h-1 flex-1 rounded" style={{ background: i <= n ? 'var(--accent)' : 'var(--line)' }} />)}
    </div>
  );
}

export function BankChooser({ value, onChange, connected = [] }: { value: BankRef | null; onChange: (bank: BankRef) => void; connected?: BankRef[] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as Language;
  const [query, setQuery] = useState('');
  // null: every country, the user's own first.
  const [country, setCountry] = useState<string | null>(null);
  const banks = useApi('banks:list', [], { staleTime: 3_600_000 });
  const info = useApi('app:info', []);
  const home = useMemo(() => homeCountry(info.data?.systemLocale ?? '', language, new Set((banks.data ?? []).map((b) => b.country))), [banks.data, info.data, language]);
  const collator = useMemo(() => new Intl.Collator(formatLocaleInUse()), []);
  const shown = useMemo(() => {
    const pool = country ? (banks.data ?? []).filter((b) => b.country === country) : (banks.data ?? []);
    return rankBanks(pool, query, country ?? home, collator.compare);
  }, [banks.data, query, home, country, collator]);
  const countryName = useMemo(() => {
    const names = new Intl.DisplayNames([formatLocaleInUse()], { type: 'region' });
    return (code: string) => names.of(code) ?? code;
  }, []);
  const countries = useMemo(
    () => [...new Set((banks.data ?? []).map((b) => b.country))].sort((a, b) => collator.compare(countryName(a), countryName(b))),
    [banks.data, collator, countryName],
  );
  return (
    <>
      <div className="flex gap-2">
        <SearchInput inset className="min-w-0 flex-1" placeholder={t('connect.search')} aria-label={t('connect.search')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        {/* While loading: the same button, disabled, so the search box doesn't jump when it arrives. */}
        {banks.isLoading && (
          <button type="button" className="btn h-10 flex-none" disabled aria-hidden="true" tabIndex={-1} style={{ opacity: 0.5 }}>
            {t('connect.allCountries')}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        )}
        {countries.length > 1 && (
          <M.Root>
            <M.Trigger asChild>
              <button type="button" className="btn h-10 max-w-[44%] flex-none" aria-label={`${t('connect.country')}: ${country ? countryName(country) : t('connect.allCountries')}`}>
                <span className="truncate">{country ? countryName(country) : t('connect.allCountries')}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </M.Trigger>
            <M.Portal>
              <M.Content className="pop scroll-list flex max-h-[320px] w-[240px] flex-col gap-0.5 p-1.5 pr-0" align="end" sideOffset={6}>
                <M.RadioGroup value={country ?? ''} onValueChange={(v) => setCountry(v || null)}>
                  {['', ...countries].map((c) => (
                    <M.RadioItem key={c} value={c} className="opt justify-between">
                      <span className="truncate">{c ? countryName(c) : t('connect.allCountries')}</span>
                      <M.ItemIndicator><CheckIcon size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" /></M.ItemIndicator>
                    </M.RadioItem>
                  ))}
                </M.RadioGroup>
              </M.Content>
            </M.Portal>
          </M.Root>
        )}
      </div>
      <div className="scroll-list -mr-[18px] flex max-h-[312px] min-h-[120px] flex-col gap-0.5 pr-2" aria-busy={banks.isLoading}>
        {banks.isLoading && <BankSkeleton />}
        <InlineError error={banks.error} />
        {shown.map((b) => {
          const already = connected.some((c) => sameBank(c, b));
          const sel = sameBank(value, b);
          return (
            <button key={`${b.country}:${b.name}`} type="button" className={`bank ${sel ? 'sel' : ''}`} aria-pressed={sel} disabled={already} onClick={() => onChange({ name: b.name, country: b.country })}>
              <BankLogo bank={b} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate" title={b.name}>{b.name}</span>
                <span className="truncate text-xs font-medium text-muted">{countryName(b.country)}</span>
              </span>
              {b.beta && <span className="badge">{t('connect.beta')}</span>}
              {already ? <span className="badge">{t('connect.alreadyConnected')}</span> : sel && <CheckIcon size={18} style={{ color: 'var(--accent)' }} />}
            </button>
          );
        })}
        {banks.data && shown.length === 0 && <p className="m-0 px-3 py-2 text-[13px] text-muted">{t('connect.noMatch')}</p>}
      </div>
    </>
  );
}

/** Rows shaped like the bank list while it loads. */
function BankSkeleton() {
  const { t } = useTranslation();
  const widths = ['46%', '30%', '58%', '38%', '50%'];
  return (
    <>
      <span role="status" className="sr-only">{t('connect.loading')}</span>
      {widths.map((w, i) => (
        <div key={i} className="flex h-[52px] flex-none items-center gap-3 px-3" aria-hidden="true">
          <Skel w={32} h={32} r={10} />
          <Skel w={w} h={12} />
        </div>
      ))}
    </>
  );
}

function BankLogo({ bank }: { bank: BankOption }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="lg" aria-hidden="true">
      {bank.logo && !broken ? <img src={bank.logo} alt="" loading="lazy" className="h-6 w-6 object-contain" onError={() => setBroken(true)} /> : bank.name.charAt(0)}
    </span>
  );
}

export function Waiting({ bank, onReopen, onPaste, busy }: { bank: string; onReopen: () => void; onPaste: (url: string) => void; busy: boolean }) {
  const { t } = useTranslation();
  const [pasted, setPasted] = useState('');
  return (
    <>
      <div className="flex flex-col items-center gap-2.5 pt-4 pb-1.5 text-center">
        <span aria-hidden="true" className="spin" style={{ width: 56, height: 56, borderWidth: 3 }} />
        <p role="status" className="m-0 mt-1.5 text-[17px] font-bold">{busy ? t('connect.downloading') : t('connect.finishInBrowser')}</p>
        <p className="m-0 max-w-[360px] text-[13px] text-muted">
          {busy ? t('connect.takesAMinute') : t('connect.logIn', { bank })}
        </p>
        {!busy && <Button size="sm" variant="quiet" onClick={onReopen}>{t('connect.reopen')}</Button>}
      </div>
      <hr className="hr" />
      <label className="field">
        {t('connect.pasteLabel')}
        <span className="flex gap-2">
          <input className="input" placeholder={t('connect.pastePlaceholder')} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <Button style={{ height: 40, borderRadius: 12 }} disabled={!pasted.trim() || busy} onClick={() => onPaste(pasted)}>{t('common.continue')}</Button>
        </span>
      </label>
      <p className="m-0 text-xs text-muted">{t('connect.linkValid')}</p>
    </>
  );
}

export function LinkDone({ result }: { result: LinkResult }) {
  const { t } = useTranslation();
  const counts = new Map((result.sync?.accounts ?? []).map((a) => [a.accountName, a]));
  const total = (result.sync?.accounts ?? []).reduce((s, a) => s + a.newCount, 0);
  const failed = (result.sync?.accounts ?? []).filter((a) => a.status === 'error');
  return (
    <>
      <div>
        <p className="label mb-2">{t('connect.accountsFound', { count: result.accounts.length })}</p>
        {result.accounts.length === 0 && <p className="m-0 text-[13px] text-warn">{t('connect.noAccounts')}</p>}
        <div className="flex flex-col gap-1.5">
          {result.accounts.map((a, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-panel2 p-3">
              <CircleCheck size={18} style={{ color: 'var(--in)' }} aria-hidden="true" />
              <div className="flex-1">
                <div className="font-bold">{a.name ?? t('connect.account')}</div>
                {a.ibanMasked && <div className="num text-xs font-semibold text-muted">{a.ibanMasked}</div>}
              </div>
              {counts.get(a.name)?.status === 'ok' && <span className="num text-[13px] font-semibold text-muted">{t('common.transactions', { count: counts.get(a.name)!.newCount })}</span>}
            </div>
          ))}
        </div>
      </div>
      {result.sync && (
        <p role="status" className="m-0 text-[13px] font-semibold">
          {failed.length ? <span className="text-danger">{failed.map((f) => localize(f.message ?? '')).filter(Boolean).join(' · ') || t('connect.historyFailed')}</span> : t('connect.historyDone', { count: total })}
        </p>
      )}
    </>
  );
}

/** "Conectar banco" dialog used from Cuentas and the Resumen empty state. */
export function ConnectBankDialog({ open, onOpenChange, reconnect, connected }: { open: boolean; onOpenChange: (o: boolean) => void; reconnect?: BankRef; connected: BankRef[] }) {
  return (
    <>{open && <DialogBody onOpenChange={onOpenChange} reconnect={reconnect} connected={connected.filter((c) => !sameBank(c, reconnect))} />}</>
  );
}

function DialogBody({ onOpenChange, reconnect, connected }: { onOpenChange: (o: boolean) => void; reconnect?: BankRef; connected: BankRef[] }) {
  const { t } = useTranslation();
  const link = useLink();
  const [bank, setBank] = useState<BankRef | null>(reconnect ?? null);
  const close = () => {
    link.cancel();
    onOpenChange(false);
  };
  const done = link.result?.aspspName ?? bank?.name;
  const title =
    link.step === 'choose'
      ? reconnect
        ? t('connect.reconnectTitle', { bank: reconnect.name })
        : t('connect.chooseTitle')
      : link.step === 'waiting'
        ? t('connect.connectTitle', { bank: bank?.name })
        : link.result?.reconnected
          ? t('connect.reconnected', { bank: done })
          : t('connect.connected', { bank: done });
  return (
    <Dialog open onOpenChange={(o) => !o && (link.step === 'done' ? onOpenChange(false) : close())} title={title}>
      <Steps n={link.step === 'choose' ? 1 : link.step === 'waiting' ? 2 : 3} />
      {link.step === 'choose' && (
        <>
          {reconnect ? (
            <p className="m-0 text-muted" style={{ lineHeight: 1.55 }}>{t('connect.reconnectBody', { bank: reconnect.name })}</p>
          ) : (
            <BankChooser value={bank} onChange={setBank} connected={connected} />
          )}
          <InlineError error={link.error} />
          <div className="mt-auto flex justify-end gap-2">
            <Button variant="quiet" onClick={close}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={!bank} onClick={() => void link.start(bank)}>{bank ? t('connect.open', { bank: bank.name }) : t('connect.chooseOne')}</Button>
          </div>
        </>
      )}
      {link.step === 'waiting' && bank && (
        <>
          <Waiting bank={bank.name} busy={link.busy} onReopen={() => void link.start(bank)} onPaste={(u) => void link.paste(u)} />
          <InlineError error={link.error} />
        </>
      )}
      {link.step === 'done' && link.result && (
        <>
          <LinkDone result={link.result} />
          <div className="mt-auto flex justify-end">
            <Button variant="primary" onClick={() => onOpenChange(false)}>{t('common.done')}</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
