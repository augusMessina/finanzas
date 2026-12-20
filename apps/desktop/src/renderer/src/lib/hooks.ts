import { useMemo, useState } from 'react';
import { useApi } from './api.ts';
import { accountColor } from './categories.tsx';

/** First month with any transaction, or null when there is none yet. */
export function useHistoryStart(): { month: string | null; loading: boolean } {
  const head = useApi('transactions:list', [{ limit: 1 }]);
  const total = head.data?.total ?? 0;
  const last = useApi('transactions:list', [{ limit: 1, offset: Math.max(0, total - 1) }], { enabled: total > 0 });
  if (head.isLoading || (total > 0 && last.isLoading)) return { month: null, loading: true };
  return { month: last.data?.rows[0]?.date.slice(0, 7) ?? null, loading: false };
}

export interface Holding {
  key: string;
  name: string;
  color: string;
}

/** Short, recognisable account names: the user's own name, else the bank (plus "··1234" when it has several). */
export function useAccountLabels(): Map<string, { label: string; bank: string }> {
  const connections = useApi('connections:list', []);
  return useMemo(() => {
    const map = new Map<string, { label: string; bank: string }>();
    for (const c of connections.data ?? []) {
      const multi = c.accounts.length > 1;
      for (const a of c.accounts) {
        const tail = a.ibanMasked?.replace(/\D/g, '').slice(-4);
        const label = a.displayName ?? (multi ? `${c.aspspName}${tail ? ` ··${tail}` : ` ${a.name ?? ''}`}` : c.aspspName);
        map.set(a.id, { label: label.trim(), bank: c.aspspName });
      }
    }
    return map;
  }, [connections.data]);
}

/** Names and colours for net-worth series keys: account ids and `asset:<id>`. */
export function useHoldings(): { holdings: Holding[]; byKey: Map<string, Holding> } {
  const connections = useApi('connections:list', []);
  const assets = useApi('assets:list', []);
  const labels = useAccountLabels();
  return useMemo(() => {
    const list: Holding[] = [];
    for (const c of connections.data ?? []) {
      for (const a of c.accounts) {
        if (a.hidden) continue;
        list.push({ key: a.id, name: labels.get(a.id)?.label ?? c.aspspName, color: '' });
      }
    }
    for (const a of assets.data ?? []) if (!a.archived) list.push({ key: `asset:${a.id}`, name: a.name, color: '' });
    list.forEach((h, i) => (h.color = accountColor(i)));
    return { holdings: list, byKey: new Map(list.map((h) => [h.key, h])) };
  }, [connections.data, assets.data, labels]);
}

/** Banners dismissed this session stay dismissed while navigating. */
const dismissed = new Set<string>();
export function useDismissed(key: string): [boolean, () => void] {
  const [, force] = useState(0);
  return [
    dismissed.has(key),
    () => {
      dismissed.add(key);
      force((n) => n + 1);
    },
  ];
}
