import { CircleAlert, MoreVertical, Search, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { AlertDialog as A, Dialog as D, DropdownMenu as M, Popover as P } from 'radix-ui';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { i18n } from '../../../shared/i18n/i18n.ts';
import { moneyNumberParts } from '../lib/format.ts';
import { Odometer } from './Odometer.tsx';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'quiet' | 'danger' | 'destructive'; size?: 'sm' | 'md' | 'lg' };

export function Button({ variant = 'default', size = 'md', className, type = 'button', ...props }: BtnProps) {
  return <button type={type} className={cx('btn', variant !== 'default' && variant, size !== 'md' && size, className)} {...props} />;
}

export function IconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={cx('iconbtn', className)} aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

/** Segmented control: one pill sits behind the buttons and glides to the one you pick. */
export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const index = options.findIndex((o) => o.value === value);
  const at = useRef(index);
  at.current = index;
  const place = () => {
    const p = pill.current;
    const b = root.current?.querySelectorAll('button')[at.current];
    if (!p) return;
    p.style.opacity = b ? '1' : '0';
    if (!b) return;
    p.style.width = `${b.offsetWidth}px`;
    p.style.transform = `translateX(${b.offsetLeft}px)`;
  };
  // A new pick glides (once the first placement has landed).
  useLayoutEffect(place, [index, options.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // The first placement, and later size changes (the font loading, labels changing), land in place.
  useLayoutEffect(() => {
    const el = root.current;
    const p = pill.current;
    if (!el || !p) return;
    let width = el.offsetWidth;
    const snap = () => {
      delete p.dataset.ready;
      place();
      void p.offsetWidth; // commit the jump before the transition comes back
      p.dataset.ready = '1';
    };
    snap();
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      snap();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} className="seg" role="group" aria-label={label}>
      <span ref={pill} className="seg-pill" aria-hidden="true" />
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ className, inset, ...props }: InputHTMLAttributes<HTMLInputElement> & { inset?: boolean }) {
  return (
    <div className={cx('searchbox', inset && 'inset', className)}>
      <Search size={18} strokeWidth={1.9} aria-hidden="true" />
      <input className="input" {...props} />
    </div>
  );
}

/** "30.850" + small ",42 €", rolling to each new value. */
export function BigMoney({ cents, className, style, small = true }: { cents: number; className?: string; style?: CSSProperties; small?: boolean }) {
  return (
    <div className={className} style={style}>
      <Odometer parts={moneyNumberParts(cents)} small={small} />
    </div>
  );
}

export function Skel({ w, h, r, className, style }: { w?: number | string; h?: number | string; r?: number | string; className?: string; style?: CSSProperties }) {
  return <span className={cx('skel', className)} style={{ width: w, height: h ?? 12, borderRadius: r, ...style }} aria-hidden="true" />;
}

export function Empty({ icon, title, children, actions, big }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; big?: boolean }) {
  return (
    <div className="empty">
      {icon && <span className="empty-ic">{icon}</span>}
      {big ? <h2 className="h1" style={{ fontSize: 24 }}>{title}</h2> : <p style={{ fontWeight: 700, fontSize: 16 }}>{title}</p>}
      {children && <p className="text-muted" style={{ lineHeight: 1.55 }}>{children}</p>}
      {actions && <div className="mt-3 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * Banners that arrive with their page (BannerGroup's first render) are there at once: easing
 * them in on every visit would shove the page down each time. Ones that turn up later — a
 * failed sync, an update, a reminder that loaded late — ease open, and dismissing one eases it shut.
 */
const BannerGroupCtx = createContext<{ current: boolean } | null>(null);
export function BannerGroup({ children }: { children: ReactNode }) {
  const ready = useRef(false);
  useEffect(() => void (ready.current = true), []);
  return <BannerGroupCtx.Provider value={ready}>{children}</BannerGroupCtx.Provider>;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Banner({ tone = 'warn', icon, title, children, actions, onDismiss, progress, progressLabel }: { tone?: 'warn' | 'bad' | 'plain'; icon?: LucideIcon; title: ReactNode; children?: ReactNode; actions?: ReactNode; onDismiss?: () => void; /** 0–1: a thin bar along the bottom edge. */ progress?: number; progressLabel?: string }) {
  const Icon = icon ?? (tone === 'bad' ? CircleAlert : TriangleAlert);
  const group = useContext(BannerGroupCtx);
  const [enter] = useState(() => !group || group.current);
  const [closing, setClosing] = useState(false);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDismiss?.();
  };
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(finish, 300); // in case transitionend never comes
    return () => clearTimeout(t);
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps
  const dismiss = () => (reducedMotion() ? finish() : setClosing(true));
  return (
    <div className="reveal" data-enter={enter || undefined} data-closing={closing || undefined} onTransitionEnd={(e) => closing && e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && finish()}>
      <div>
        <div className={cx('banner', tone === 'bad' && 'bad', progress != null && 'relative overflow-hidden')} role={tone === 'bad' ? 'alert' : 'status'} style={tone === 'plain' ? { background: 'var(--panel)' } : undefined}>
          <Icon size={18} strokeWidth={1.9} aria-hidden="true" style={{ color: tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : 'var(--muted)', flex: 'none' }} />
          <p className="m-0 min-w-0 flex-1">
            <strong style={{ fontWeight: 700 }}>{title}</strong> {children && <span className="text-muted">{children}</span>}
          </p>
          {actions}
          {onDismiss && (
            <IconButton label={i18n.t('ui.dismiss')} onClick={dismiss} disabled={closing}>
              <X size={18} />
            </IconButton>
          )}
          {progress != null && (
            <span className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: 'var(--track)' }} role="progressbar" aria-label={progressLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
              <span className="meter" style={{ transform: `scaleX(${progress})` }} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <Banner tone="bad" title={i18n.t('ui.loadFailed')} actions={onRetry && <Button size="sm" onClick={onRetry}>{i18n.t('sync.retry')}</Button>}>
      {msg}
    </Banner>
  );
}

export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="m-0 text-[13px] font-semibold text-danger">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}

export function PageHeader({ title, children, sub }: { title: ReactNode; children?: ReactNode; sub?: ReactNode }) {
  return (
    <header className="flex min-h-11 flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="h1">{title}</h1>
        {sub && <p className="m-0 mt-0.5 font-semibold text-muted">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

/* Radix wrappers styled with the design tokens. */

export function Popover({ trigger, children, open, onOpenChange, align = 'start', width }: { trigger: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void; align?: 'start' | 'end' | 'center'; width?: number }) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content className="pop flex flex-col gap-2.5 p-3" align={align} sideOffset={6} style={{ width, maxHeight: 'var(--radix-popover-content-available-height)', overflowY: 'auto' }} collisionPadding={16}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

export function Dialog({ open, onOpenChange, title, children, width = 500, hideClose }: { open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; children: ReactNode; width?: number; hideClose?: boolean }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="dlg-backdrop fixed inset-0 z-40" style={{ background: 'color-mix(in srgb, #000 45%, transparent)' }} />
        <D.Content
          className="dlg fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-auto p-6"
          style={{ width, maxWidth: 'calc(100vw - 32px)', background: 'var(--panel)', borderRadius: 24, boxShadow: 'var(--pop-shadow)' }}
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between gap-3">
            <D.Title className="h2" style={{ fontSize: 18 }}>{title}</D.Title>
            {!hideClose && (
              <D.Close asChild>
                <IconButton label={i18n.t('ui.close')}><X size={18} /></IconButton>
              </D.Close>
            )}
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/**
 * Asks before something that can't be undone; Cancel has the focus. Keep it mounted and toggle
 * `open`, so it can fade out.
 */
export function Confirm({ open, onOpenChange, title, children, action, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; children: ReactNode; /** The button's label: what will happen, not "OK". */ action: string; onConfirm: () => void }) {
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <A.Overlay className="dlg-backdrop fixed inset-0 z-40" style={{ background: 'color-mix(in srgb, #000 45%, transparent)' }} />
        <A.Content
          className="dlg fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] -translate-x-1/2 -translate-y-1/2 flex-col gap-2.5 overflow-auto p-6"
          style={{ width: 440, maxWidth: 'calc(100vw - 32px)', background: 'var(--panel)', borderRadius: 24, boxShadow: 'var(--pop-shadow)' }}
        >
          <A.Title className="h2" style={{ fontSize: 18 }}>{title}</A.Title>
          <A.Description className="m-0 text-muted" style={{ lineHeight: 1.5 }}>{children}</A.Description>
          <div className="mt-3 flex justify-end gap-2">
            <A.Cancel asChild><Button>{i18n.t('common.cancel')}</Button></A.Cancel>
            <A.Action asChild><Button variant="destructive" onClick={onConfirm}>{action}</Button></A.Action>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export function Menu({ label, items, trigger }: { label: string; items: MenuItem[]; trigger?: ReactNode }) {
  return (
    <M.Root>
      <M.Trigger asChild>
        {trigger ?? (
          <IconButton label={label}>
            <MoreVertical size={18} />
          </IconButton>
        )}
      </M.Trigger>
      <M.Portal>
        <M.Content className="pop flex min-w-[220px] flex-col gap-0.5 p-1.5" align="end" sideOffset={4}>
          {items.map((it) => (
            <M.Item key={it.label} className={cx('opt', it.danger && 'danger')} disabled={it.disabled} onSelect={it.onSelect}>
              {it.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** Checkbox styled with the accent colour. */
export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 font-bold">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)', margin: 0 }} />
      {children}
    </label>
  );
}

export { cx };
