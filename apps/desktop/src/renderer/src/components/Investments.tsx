import type { AssetWithValue } from '@finanzas/core';
import { FX_CURRENCIES } from '@finanzas/core/currencies';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { ChannelResults } from '../../../shared/ipc.ts';
import { api, useApiMutation } from '../lib/api.ts';
import { currencyLabel, date, decimal, localDate, parseDecimal, unitPrice } from '../lib/format.ts';
import { Button, Dialog, InlineError, Seg } from './ui.tsx';

const UNIT = 1_000_000;
/** Typed units → millionths; undefined if empty, zero or invalid. */
const parseUnits = (s: string) => {
  const n = parseDecimal(s);
  return n ? Math.round(n * UNIT) || undefined : undefined;
};
export const units = (micro: number) => decimal(micro / UNIT, 6);
/** "174,08 US$ (161,90 €)" */
export const quoted = (price: number, currency: string, eur: number | null) => (currency === 'EUR' || eur == null ? unitPrice(price, currency) : `${unitPrice(price, currency)} (${unitPrice(Math.round(eur * 100) / 100)})`);
/** Funds publish a price every working day; older than this, something is off. */
const STALE_DAYS = 10;
export const isStale = (day: string) => Date.now() - new Date(`${day}T12:00:00`).getTime() > STALE_DAYS * 86_400_000;

function UnitsField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const { t } = useTranslation();
  return <label className="field flex-1">{t('investments.unitsLabel')}<input className="input num" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={decimal(12.345678, 6)} autoFocus={autoFocus} /></label>;
}

function DayField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="field flex-1">{label}<input className="input num" type="date" value={value} max={localDate()} onChange={(e) => onChange(e.target.value)} /></label>;
}

const validDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= localDate();

/** "12,5 × 62,33 € = 779,13 €": shows how the typed units were read before saving. */
function Preview({ micro, price, currency = 'EUR', priceEur = null }: { micro: number | undefined; price: number | null | undefined; currency?: string; priceEur?: number | null }) {
  if (!micro || !price) return null;
  const total = (p: number) => Math.round((micro / UNIT) * p * 100) / 100;
  const euros = currency === 'EUR' ? price : priceEur;
  return (
    <p className="num m-0 text-[13px] font-semibold text-muted">
      {units(micro)} × {unitPrice(price, currency)} = <span className="text-text">{euros == null ? unitPrice(total(price), currency) : unitPrice(total(euros))}</span>
    </p>
  );
}

/** A typed price and its currency; GBX is how London quotes many funds and shares. */
function PriceFields({ price, onPrice, currency, onCurrency, autoFocus }: { price: string; onPrice: (v: string) => void; currency: string; onCurrency: (v: string) => void; autoFocus?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <label className="field flex-1">{t('investments.priceLabel')}<input className="input num" inputMode="decimal" value={price} onChange={(e) => onPrice(e.target.value)} autoFocus={autoFocus} /></label>
      <label className="field flex-1">
        {t('investments.currency')}
        <select className="input" value={currency} onChange={(e) => onCurrency(e.target.value)}>
          {['EUR', ...FX_CURRENCIES].flatMap((c) => [
            <option key={c} value={c}>{currencyLabel(c)}</option>,
            ...(c === 'GBP' ? [<option key="GBX" value="GBX">{t('investments.pence')}</option>] : []),
          ])}
        </select>
      </label>
    </div>
  );
}

/** Step 1: the ISIN, looked up with the user's key. Step 2: name, units and date (and price, without a key). */
export function AddInvestmentDialog({ automatic, onClose }: { automatic: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [isin, setIsin] = useState('');
  const [listing, setListing] = useState<ChannelResults['assets:lookup'] | null>(null);
  /** Filled in by hand: there's no key, or the lookup found nothing. */
  const [manual, setManual] = useState(!automatic);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(localDate());
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const micro = parseUnits(amount);
  const typedPrice = parseDecimal(price) || undefined;
  const details = manual || !!listing;

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  // An explicit button, not a query: each lookup spends one of the user's daily requests.
  const lookup = () =>
    run(async () => {
      const l = await api['assets:lookup'](isin);
      setListing(l);
      setName(l.name.slice(0, 100));
    });
  const save = () =>
    run(async () => {
      await api['assets:createInvestment']({
        name: name.trim(),
        isin,
        symbol: listing?.symbol ?? null,
        currency: listing?.currency ?? currency,
        date: day,
        unitsMicro: micro!,
        price: manual && typedPrice ? { date: localDate(), price: typedPrice } : null,
      });
      await qc.invalidateQueries();
      onClose();
    });
  const ready = !!name.trim() && !!micro && validDay(day) && (!price.trim() || !!typedPrice);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('investments.add')} width={480}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (!details) void (isin.trim() && lookup());
          else if (ready) void save();
        }}
      >
        <label className="field">
          ISIN
          <input className="input num" value={isin} readOnly={!!listing} onChange={(e) => setIsin(e.target.value)} placeholder="IE00B03HD191" maxLength={20} spellCheck={false} autoFocus />
          <span className="text-xs font-medium text-muted">{t('investments.isinHint')}</span>
        </label>
        {!automatic && (
          <p className="m-0 text-[13px] text-muted">{t('investments.noKey')} <Link className="link" to="/ajustes/datos">{t('investments.setUpPrices')}</Link></p>
        )}
        {listing?.price != null && listing.date && <p className="num m-0 text-[13px] font-semibold text-muted">{t('investments.priceOf', { price: quoted(listing.price, listing.currency, listing.priceEur), date: date(listing.date) })}</p>}
        {details && (
          <>
            <label className="field">{t('accounts.name')}<input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
            <div className="flex gap-2">
              <UnitsField value={amount} onChange={setAmount} autoFocus={!!listing} />
              <DayField label={t('investments.heldSince')} value={day} onChange={setDay} />
            </div>
            {manual && <PriceFields price={price} onPrice={setPrice} currency={currency} onCurrency={setCurrency} />}
            <Preview micro={micro} price={manual ? typedPrice : listing?.price} currency={manual ? currency : listing?.currency} priceEur={manual ? null : listing?.priceEur} />
          </>
        )}
        <InlineError error={error} />
        <div className="flex justify-end gap-2">
          {!!error && !details && <Button variant="quiet" onClick={() => (setManual(true), setError(null))}>{t('investments.byHand')}</Button>}
          <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" disabled={busy || (details ? !ready : !isin.trim())}>
            {busy && <span className="spin" aria-hidden="true" />}
            {details ? t('investments.add') : t('investments.lookUp')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function AddTradeDialog({ a, onClose }: { a: AssetWithValue; onClose: () => void }) {
  const { t } = useTranslation();
  const add = useApiMutation('assets:addTrade');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(localDate());
  const micro = parseUnits(amount);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('investments.addBuyOrSell')} width={440}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (micro && validDay(day) && !add.isPending) add.mutate([a.id, day, side === 'buy' ? micro : -micro], { onSuccess: onClose });
        }}
      >
        <div className="self-start">
          <Seg label={t('investments.side')} value={side} onChange={setSide} options={[{ value: 'buy', label: t('investments.buy') }, { value: 'sell', label: t('investments.sell') }]} />
        </div>
        <div className="flex gap-2">
          <UnitsField value={amount} onChange={setAmount} autoFocus />
          <DayField label={t('investments.date')} value={day} onChange={setDay} />
        </div>
        <Preview micro={micro} price={a.latestPrice} currency={a.latestPriceCurrency ?? 'EUR'} priceEur={a.latestPriceEur} />
        <InlineError error={add.error} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!micro || !validDay(day) || add.isPending}>{t('investments.addTrade')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function PriceDialog({ a, onClose }: { a: AssetWithValue; onClose: () => void }) {
  const { t } = useTranslation();
  const save = useApiMutation('assets:setPrice');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState(a.latestPriceCurrency ?? a.currency);
  const [day, setDay] = useState(localDate());
  const n = parseDecimal(price) || undefined;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('investments.setPrice')} width={440}>
      <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), n && validDay(day) && save.mutate([a.id, day, n, currency], { onSuccess: onClose }))}>
        <PriceFields price={price} onPrice={setPrice} currency={currency} onCurrency={setCurrency} autoFocus />
        <DayField label={t('accounts.asOf')} value={day} onChange={setDay} />
        <Preview micro={a.unitsMicro ?? undefined} price={n} currency={currency} />
        <InlineError error={save.error} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!n || !validDay(day) || save.isPending}>{t('common.save')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function RenameDialog({ a, onClose }: { a: AssetWithValue; onClose: () => void }) {
  const { t } = useTranslation();
  const save = useApiMutation('assets:update');
  const [name, setName] = useState(a.name);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('accounts.rename')} width={440}>
      <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), name.trim() && save.mutate([a.id, { name: name.trim() }], { onSuccess: onClose }))}>
        <label className="field">{t('accounts.name')}<input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <InlineError error={save.error} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || save.isPending}>{t('common.save')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
