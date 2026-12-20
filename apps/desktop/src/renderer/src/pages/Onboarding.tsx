import { Check, CircleCheck, FileKey, ShieldCheck } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkResult } from '../../../shared/ipc.ts';
import { BankChooser, useLink, Waiting } from '../components/ConnectBank.tsx';
import type { BankRef } from '../lib/banks.ts';
import { ImportDatabaseButton } from '../components/ImportDatabase.tsx';
import { Logo } from '../components/Sidebar.tsx';
import { LanguageSelect } from '../components/LanguageSelect.tsx';
import { Button, InlineError } from '../components/ui.tsx';
import { api, useApi } from '../lib/api.ts';
import { date, integer, percent } from '../lib/format.ts';
import { CallbackUrlEditor } from '../components/CallbackUrl.tsx';

type Step = 'bienvenida' | 'credenciales' | 'banco' | 'listo';
const STEPS = [
  { key: 'bienvenida', label: 'onboarding.steps.welcome' },
  { key: 'credenciales', label: 'onboarding.steps.credentials' },
  { key: 'banco', label: 'onboarding.steps.bank' },
  { key: 'listo', label: 'onboarding.steps.done' },
] as const satisfies readonly { key: Step; label: string }[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** First run: welcome → Enable Banking credentials → first bank → done. */
export function Onboarding({ startAt, onDone }: { startAt: Step; onDone: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>(startAt);
  const [linked, setLinked] = useState<LinkResult | null>(null);
  // Imported data already has its banks linked: credentials are the only missing piece.
  const connections = useApi('connections:list', []);
  const hasBanks = (connections.data?.length ?? 0) > 0;
  const steps: readonly (typeof STEPS)[number][] = hasBanks ? STEPS.filter((s) => s.key !== 'banco' && s.key !== 'listo') : STEPS;
  const idx = steps.findIndex((s) => s.key === step);

  return (
    <div className="flex min-h-full items-center justify-center overflow-auto px-6 py-12">
      <div className="flex w-full max-w-[560px] flex-col gap-7">
        <Logo />
        <ol aria-label={t('onboarding.stepsLabel')} className="m-0 flex list-none items-center gap-2.5 p-0">
          {steps.map((s, i) => (
            <Fragment key={s.key}>
              {i > 0 && <li className="h-0.5 min-w-4 flex-1 rounded bg-line" aria-hidden="true" />}
              <li className={`step ${i < idx ? 'done' : i === idx ? 'cur' : ''}`} aria-current={i === idx ? 'step' : undefined}>
                <span className="n">{i < idx ? <Check size={14} strokeWidth={2.4} /> : i + 1}</span>
                {t(s.label)}
              </li>
            </Fragment>
          ))}
        </ol>
        {step === 'bienvenida' && <Welcome onNext={() => setStep('credenciales')} />}
        {step === 'credenciales' && <Credentials onBack={startAt === 'bienvenida' ? () => setStep('bienvenida') : undefined} onNext={() => (hasBanks ? onDone() : setStep('banco'))} />}
        {step === 'banco' && <FirstBank onLater={onDone} onLinked={(r) => (setLinked(r), setStep('listo'))} />}
        {step === 'listo' && <Done result={linked} onFinish={onDone} />}
      </div>
    </div>
  );
}

function Card({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section className="card flex flex-col gap-5" aria-label={label} style={{ padding: 32, borderRadius: 24 }}>
      {children}
    </section>
  );
}

function Title({ children, sub }: { children: ReactNode; sub: ReactNode }) {
  return (
    <div>
      <h1 className="h1" style={{ fontSize: 26 }}>{children}</h1>
      <p className="m-0 mt-2 text-[15px] text-muted" style={{ lineHeight: 1.55 }}>{sub}</p>
    </div>
  );
}

function Welcome({ onNext }: { onNext: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="card relative overflow-hidden" style={{ padding: 0, borderRadius: 24 }} aria-labelledby="w-t">
      {/* Before Start: the default categories follow this language too, while there's no history. */}
      <div className="absolute top-4 right-4 z-10">
        <LanguageSelect compact />
      </div>
      <div aria-hidden="true" className="relative h-[150px]" style={{ background: 'color-mix(in srgb, var(--accent) 10%, var(--panel))' }}>
        <svg viewBox="0 0 560 150" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
          <path d="M0,118 C47,114 70,108 93,104 C140,96 163,100 187,92 C233,78 257,84 280,74 C327,56 350,66 373,52 C420,36 443,44 467,32 C513,20 537,22 560,16 L560,150 L0,150 Z" fill="var(--accent)" fillOpacity={0.16} />
          <path d="M0,118 C47,114 70,108 93,104 C140,96 163,100 187,92 C233,78 257,84 280,74 C327,56 350,66 373,52 C420,36 443,44 467,32 C513,20 537,22 560,16" vectorEffect="non-scaling-stroke" fill="none" stroke="var(--accent)" strokeWidth={2.5} />
        </svg>
      </div>
      <div className="flex flex-col gap-3.5 px-8 pt-7 pb-8">
        <h1 id="w-t" className="h1" style={{ fontSize: 30 }}>{t('onboarding.welcome.title')}</h1>
        <p className="m-0 text-base text-muted" style={{ lineHeight: 1.55 }}>
          {t('onboarding.welcome.body')}
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[13px] text-muted">{t('onboarding.welcome.needAccount')}</p>
          <Button size="lg" variant="primary" onClick={onNext}>{t('onboarding.welcome.start')}</Button>
        </div>
        <hr className="hr" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[13px] text-muted">{t('onboarding.welcome.importHint')}</p>
          <ImportDatabaseButton label={t('onboarding.welcome.import')} variant="quiet" />
        </div>
      </div>
    </section>
  );
}

function Credentials({ onBack, onNext }: { onBack?: () => void; onNext: () => void }) {
  const { t } = useTranslation();
  const [appId, setAppId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  const valid = UUID.test(appId.trim());

  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      const status = await api['secrets:setup']({ applicationId: appId.trim() });
      if (status?.configured) setOk(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card label={t('onboarding.steps.credentials')}>
      <Title sub={t('onboarding.credentials.sub')}>{t('onboarding.credentials.title')}</Title>
      <label className="field">
        {t('onboarding.credentials.appId')}
        <input className="input num" style={{ height: 44 }} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value={appId} onChange={(e) => (setAppId(e.target.value), setOk(false))} spellCheck={false} autoFocus disabled={ok} />
        <span className="text-xs font-medium text-muted">{t('onboarding.credentials.appIdHint')}</span>
      </label>
      <div className="field">
        <span>{t('onboarding.credentials.key')}</span>
        <div className="flex h-[52px] items-center gap-3 rounded-xl bg-panel2 pr-2 pl-3.5">
          <FileKey size={18} className="text-muted" aria-hidden="true" />
          <span className="flex-1 text-sm font-semibold">{ok ? t('onboarding.credentials.keySaved') : <span className="text-muted">{t('onboarding.credentials.keyHint')}</span>}</span>
          {!ok && (
            <Button size="sm" style={{ background: 'var(--panel)' }} disabled={!valid || busy} onClick={() => void choose()}>
              {busy && <span className="spin" aria-hidden="true" />}
              {busy ? t('onboarding.credentials.checking') : t('onboarding.credentials.chooseFile')}
            </Button>
          )}
        </div>
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer font-semibold text-muted">{t('callbackUrl.advanced')}</summary>
        <div className="mt-2">
          <CallbackUrlEditor compact />
        </div>
      </details>
      <div className="flex items-start gap-3 rounded-[14px] bg-panel2 p-3.5">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <p className="m-0 text-[13px]" style={{ lineHeight: 1.55 }}>{t('onboarding.credentials.safety')}</p>
      </div>
      {ok && (
        <span role="status" className="inline-flex items-center gap-1.5 text-[13px] font-bold text-in">
          <CircleCheck size={16} /> {t('onboarding.credentials.ok')}
        </span>
      )}
      <InlineError error={error} />
      <hr className="hr" />
      <div className="flex justify-between">
        {onBack ? <Button variant="quiet" onClick={onBack}>{t('common.back')}</Button> : <span />}
        <Button size="lg" variant="primary" disabled={!ok} onClick={onNext}>{t('common.continue')}</Button>
      </div>
    </Card>
  );
}

function FirstBank({ onLater, onLinked }: { onLater: () => void; onLinked: (r: LinkResult) => void }) {
  const { t } = useTranslation();
  const [bank, setBank] = useState<BankRef | null>(null);
  const link = useLink(onLinked);
  if (link.step === 'waiting' && bank) {
    return (
      <Card label={t('onboarding.steps.bank')}>
        <Title sub={t('onboarding.bank.opened')}>{t('connect.connectTitle', { bank: bank.name })}</Title>
        <Waiting bank={bank.name} busy={link.busy} onReopen={() => void link.start(bank)} onPaste={(u) => void link.paste(u)} />
        <InlineError error={link.error} />
        <div className="flex justify-start">
          <Button variant="quiet" onClick={link.cancel}>{t('onboarding.bank.other')}</Button>
        </div>
      </Card>
    );
  }
  return (
    <Card label={t('onboarding.steps.bank')}>
      <Title sub={t('onboarding.bank.sub')}>{t('overview.firstBank')}</Title>
      <BankChooser value={bank} onChange={setBank} />
      <InlineError error={link.error} />
      <hr className="hr" />
      <div className="flex items-center justify-end gap-2">
        <Button variant="quiet" onClick={onLater}>{t('onboarding.bank.later')}</Button>
        <Button size="lg" variant="primary" disabled={!bank} onClick={() => void link.start(bank)}>{bank ? t('connect.open', { bank: bank.name }) : t('connect.chooseTitle')}</Button>
      </div>
    </Card>
  );
}

function Done({ result, onFinish }: { result: LinkResult | null; onFinish: () => void }) {
  const { t } = useTranslation();
  const all = useApi('transactions:list', [{ includeTransfers: false, limit: 1 }]);
  const none = useApi('transactions:list', [{ includeTransfers: false, categoryIds: [null], limit: 1 }]);
  const oldest = useApi('transactions:list', [{ limit: 1, offset: Math.max(0, (all.data?.total ?? 1) - 1) }], { enabled: !!all.data });
  const total = all.data?.total ?? 0;
  const uncategorized = none.data?.total ?? 0;
  const share = total ? (total - uncategorized) / total : 0;
  const since = oldest.data?.rows[0]?.date;
  return (
    <Card label={t('onboarding.steps.done')}>
      <span aria-hidden="true" className="grid h-[52px] w-[52px] place-items-center rounded-full bg-in-bg text-in"><Check size={24} /></span>
      <Title
        sub={
          result
            ? since
              ? t('onboarding.done.subSince', { bank: result.aspspName, date: date(since) })
              : t('onboarding.done.sub', { bank: result.aspspName })
            : t('onboarding.done.ready')
        }
      >
        {t('onboarding.done.title')}
      </Title>
      <div className="grid grid-cols-3 gap-2.5">
        <Stat v={integer(result?.accounts.length ?? 0)} l={t('onboarding.done.accounts', { count: result?.accounts.length ?? 0 })} />
        <Stat v={integer(total)} l={t('onboarding.done.transactions', { count: total })} />
        <Stat v={percent(share)} l={t('onboarding.done.categorized')} />
      </div>
      {uncategorized > 0 && (
        <p className="m-0 text-sm" style={{ lineHeight: 1.55 }}>
          {t('onboarding.done.uncategorized', { count: uncategorized })}
        </p>
      )}
      <hr className="hr" />
      <div className="flex items-center justify-end">
        <Button size="lg" variant="primary" onClick={onFinish}>{t('onboarding.done.goToOverview')}</Button>
      </div>
    </Card>
  );
}

function Stat({ v, l }: { v: string; l: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[14px] bg-panel2 px-4 py-3.5">
      <span className="num text-[22px] font-extrabold tracking-tight">{v}</span>
      <span className="text-xs font-semibold text-muted">{l}</span>
    </div>
  );
}
