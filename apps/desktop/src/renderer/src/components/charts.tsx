import type { ReactNode } from 'react';

/** Tooltip body shared by all charts: panel, pop shadow, radius 12. */
export function TipBox({ title, rows }: { title: ReactNode; rows: { label: ReactNode; value: ReactNode; color?: string }[] }) {
  return (
    <div className="pop flex max-w-[300px] min-w-[180px] flex-col gap-1 px-3 py-2.5 text-[13px]" style={{ borderRadius: 12 }}>
      <div className="font-bold">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          {r.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />}
          <span className="min-w-0 flex-1 truncate font-semibold text-muted">{r.label}</span>
          <span className="num font-bold">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; line?: boolean; opacity?: number }[] }) {
  return (
    <div className="flex flex-wrap gap-4">
      {items.map((l) => (
        <span key={l.label} className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
          {l.line ? (
            <span className="inline-block h-[2.5px] w-4 rounded-sm" style={{ background: l.color }} />
          ) : (
            <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: l.color, opacity: l.opacity }} />
          )}
          {l.label}
        </span>
      ))}
    </div>
  );
}

export const axisTick = { fontSize: 11, fontWeight: 600, fill: 'var(--muted)' };
