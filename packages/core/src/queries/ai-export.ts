import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { accounts, categories, connections } from '../db/schema.ts';
import { listAssets, UNIT } from '../assets.ts';
import { normalizeText } from '../sync/normalize.ts';
import { localDate } from '../util/dates.ts';
import { maskIbans } from '../util/iban.ts';
import { addMonths, categoryByMonth, categoryTotals, currentNetWorth, monthBounds, monthlySummary, netWorthSeries, type MonthSummary } from './aggregates.ts';
import { reportText, type ExportLanguage, type ReportText } from './export-text.ts';
import { listTransactions, type TransactionRow } from './transactions.ts';

/**
 * One Markdown file with everything an AI assistant (ChatGPT, Claude, Gemini…) needs to give
 * financial advice: conventions, current position, monthly totals computed by the app (so the
 * assistant doesn't have to add up hundreds of rows), spending by category, recurring payments
 * and the full transaction list. No IBANs are included, not even those inside bank texts.
 */
export function financeReportMarkdown(db: Db, language: ExportLanguage, now = new Date()): { markdown: string; transactions: number } {
  const tx = reportText(language);
  const today = localDate(now);
  const current = today.slice(0, 7);
  const { rows } = listTransactions(db, { limit: Number.MAX_SAFE_INTEGER, offset: 0 });
  const accountRows = db
    .select({ a: accounts, bank: connections.aspspName })
    .from(accounts)
    .leftJoin(connections, eq(accounts.connectionId, connections.id))
    .all();
  const label = accountLabels(tx.account, accountRows.map((r) => ({ id: r.a.id, displayName: r.a.displayName, bank: r.bank, iban: r.a.iban, name: r.a.name })));
  const included = new Set(accountRows.filter((r) => r.a.includeInTotals).map((r) => r.a.id));
  const allCats = db.select().from(categories).all();
  const catNames = new Map(allCats.map((c) => [c.id, c.name]));
  const neutralCats = new Set(allCats.filter((c) => c.kind === 'neutral').map((c) => c.id));
  const catName = (id: number | null) => (id == null ? tx.uncategorized : (catNames.get(id) ?? tx.uncategorized));

  const out: string[] = [];
  const firstDate = rows.length ? rows[rows.length - 1]!.date : today;
  const firstMonth = firstDate.slice(0, 7);
  // History rarely starts on the 1st: the first month is incomplete, like the current one.
  const firstMonthPartial = firstDate.slice(8, 10) !== '01';
  const complete = (m: string) => m < current && !(m === firstMonth && firstMonthPartial);

  out.push(
    tx.title,
    '',
    tx.generated(today, firstDate, rows.length),
    '',
    tx.howToRead,
    '',
    ...tx.conventions.slice(0, -1),
    tx.currentMonthNote(current, firstMonthPartial ? firstMonth : null),
    ...tx.conventions.slice(-1),
    '',
  );

  // Current position
  const nw = currentNetWorth(db);
  out.push(tx.position, '', tx.positionHeader, '|---|---|---:|---|---|');
  for (const { a } of accountRows) {
    out.push(row([label(a.id), a.product ?? accountType(tx, a.cashAccountType), a.balanceCents == null ? '—' : money(a.balanceCents) + currencySuffix(a.currency), a.balanceAt?.slice(0, 10) ?? '—', a.includeInTotals ? tx.yes : tx.no]));
  }
  const assets = listAssets(db).filter((a) => !a.archived);
  if (assets.length) {
    out.push('', tx.assetsHeader, '|---|---:|---|---|');
    for (const a of assets) {
      out.push(row([a.isin == null ? a.name : tx.investment(a.name, a.isin, (a.unitsMicro ?? 0) / UNIT), a.latestValueCents == null ? '—' : money(a.latestValueCents) + (a.isin == null ? currencySuffix(a.currency) : ''), a.latestValueDate ?? '—', a.includeInTotals ? tx.yes : tx.no]));
    }
  }
  out.push('', tx.netWorth(money(nw.total), money(nw.accounts), money(nw.assets)), '');

  // Averages
  const months = monthlySummary(db, firstMonth, current);
  const completeMonths = months.filter((m) => complete(m.month));
  const avg = (ms: MonthSummary[]) => {
    const income = mean(ms.map((m) => m.income));
    const spending = mean(ms.map((m) => m.spending));
    return { income, spending, savings: income - spending, rate: income > 0 ? (income - spending) / income : null };
  };
  out.push(tx.averages, '', tx.averagesHeader, '|---|---:|---:|---:|---:|---:|');
  for (const n of [3, 6, 12]) {
    const ms = completeMonths.slice(-n);
    if (ms.length < n) continue;
    const a = avg(ms);
    out.push(row([tx.lastMonths(n), String(ms.length), money(a.income), money(a.spending), money(a.savings), pct(a.rate)]));
  }
  if (completeMonths.length) {
    const a = avg(completeMonths);
    out.push(row([tx.wholeHistory(completeMonths[0]!.month, completeMonths[completeMonths.length - 1]!.month), String(completeMonths.length), money(a.income), money(a.spending), money(a.savings), pct(a.rate)]));
  }
  out.push('');

  // Monthly table with net worth at month end
  const series = new Map(netWorthSeries(db, firstMonth, current, today).map((p) => [p.month, p.total]));
  out.push(tx.byMonth, '', tx.byMonthHeader, '|---|---:|---:|---:|---:|---:|');
  for (const m of months) {
    const note = m.month === current ? tx.inProgress : complete(m.month) ? '' : tx.partial;
    out.push(row([m.month + note, money(m.income), money(m.spending), money(m.savings), pct(m.savingsRate), series.has(m.month) ? money(series.get(m.month)!) : '—']));
  }
  out.push('');

  // Spending by category: 12-month summary, then a month × category grid
  const last12 = completeMonths.slice(-12).map((m) => m.month);
  if (last12.length) {
    const from = monthBounds(last12[0]!).from;
    const to = monthBounds(last12[last12.length - 1]!).to;
    const spend = categoryTotals(db, { from, to, side: 'spending' });
    const totalSpend = spend.reduce((s, c) => s + c.amount, 0);
    out.push(
      tx.spendingByCategory(last12[0]!, last12[last12.length - 1]!, last12.length),
      '',
      tx.spendingHeader,
      '|---|---:|---:|---:|---:|',
    );
    for (const c of spend) out.push(row([c.name, money(c.amount), money(Math.round(c.amount / last12.length)), pct(totalSpend > 0 ? c.amount / totalSpend : null), String(c.count)]));
    out.push(row([tx.total, money(totalSpend), money(Math.round(totalSpend / last12.length)), '100%', '']), '');

    const income = categoryTotals(db, { from, to, side: 'income' });
    if (income.length) {
      out.push(tx.incomeByCategory, '', tx.incomeHeader, '|---|---:|---:|---:|');
      for (const c of income) out.push(row([c.name, money(c.amount), money(Math.round(c.amount / last12.length)), String(c.count)]));
      out.push('');
    }
  }

  const gridMonths = months.slice(-13).map((m) => m.month);
  const cells = categoryByMonth(db, gridMonths[0]!, gridMonths[gridMonths.length - 1]!);
  if (cells.length) {
    const byCat = new Map<number | null, Map<string, number>>();
    for (const c of cells) {
      if (!byCat.has(c.categoryId)) byCat.set(c.categoryId, new Map());
      byCat.get(c.categoryId)!.set(c.month, c.amount);
    }
    const catOrder = [...byCat.entries()]
      .map(([id, m]) => ({ id, total: [...m.values()].reduce((s, v) => s + v, 0), m }))
      .sort((a, b) => b.total - a.total);
    out.push(tx.categoryByMonth, '', `| ${tx.category} | ${gridMonths.join(' | ')} |`, `|---|${gridMonths.map(() => '---:').join('|')}|`);
    for (const c of catOrder) out.push(row([catName(c.id), ...gridMonths.map((m) => (c.m.get(m) ? money(c.m.get(m)!) : '0'))]));
    out.push('');
  }

  // Merchants and recurring payments (included accounts, not transfers, money out)
  const spendRows = rows.filter((t) => !t.isTransfer && included.has(t.accountId) && t.amountCents < 0 && !(t.categoryId != null && neutralCats.has(t.categoryId)));
  const since12 = last12.length ? monthBounds(last12[0]!).from : firstDate;
  const merchants = groupByMerchant(spendRows.filter((t) => t.date >= since12));
  if (merchants.length) {
    out.push(tx.merchants(since12), '', tx.merchantsHeader, '|---|---:|---:|---|');
    for (const g of merchants.sort((a, b) => b.total - a.total).slice(0, 30)) out.push(row([g.name, money(g.total), String(g.rows.length), mostCommon(g.rows.map((t) => catName(t.categoryId)))]));
    out.push('');
  }

  const window = Array.from({ length: 6 }, (_, i) => addMonths(current, i - 6)).filter((m) => m >= firstMonth);
  if (window.length >= 3) {
    const recent = groupByMerchant(spendRows.filter((t) => t.date >= monthBounds(window[0]!).from));
    const recurring = recent
      .map((g) => {
        const ms = new Set(g.rows.map((t) => t.date.slice(0, 7)).filter((m) => window.includes(m)));
        const amounts = g.rows.map((t) => -t.amountCents);
        return { g, months: ms.size, typical: median(amounts), min: Math.min(...amounts), max: Math.max(...amounts), last: g.rows[0]!.date };
      })
      .filter((r) => r.months >= 3)
      .sort((a, b) => b.typical * b.months - a.typical * a.months);
    if (recurring.length) {
      out.push(
        tx.recurring(window.length, window[0]!, window[window.length - 1]!),
        '',
        tx.recurringIntro,
        '',
        tx.recurringHeader,
        '|---|---:|---:|---:|---|---|---|',
      );
      for (const r of recurring) {
        out.push(row([r.g.name, `${r.months}/${window.length}`, String(r.g.rows.length), money(r.typical), r.min === r.max ? tx.fixed : `${money(r.min)} – ${money(r.max)}`, r.last, mostCommon(r.g.rows.map((t) => catName(t.categoryId)))]));
      }
      out.push('');
    }
  }

  // Full list
  out.push(
    tx.allTransactions,
    '',
    tx.allTransactionsIntro,
    '',
    tx.allTransactionsHeader,
    '|---|---|---:|---|---|---|',
  );
  for (const t of rows) {
    const desc = t.counterpartyName && !normalizeText(t.description).includes(normalizeText(t.counterpartyName)) ? `${t.description} (${t.counterpartyName})` : t.description;
    const cat = t.isTransfer ? tx.transfer : catName(t.categoryId);
    out.push(row([t.date + (t.status === 'BOOK' ? '' : tx.pendingMark), label(t.accountId), money(t.amountCents) + currencySuffix(t.currency), cat, desc, t.notes ?? '']));
  }
  out.push('');

  return { markdown: out.join('\n'), transactions: rows.length };
}

/** Readable, IBAN-free account names: the user's label, else "Bank ···1234". */
function accountLabels(fallback: string, list: { id: string; displayName: string | null; bank: string | null; iban: string | null; name: string | null }[]): (id: string) => string {
  const labels = new Map<string, string>();
  for (const a of list) {
    const base = a.displayName?.trim() || [a.bank ?? a.name ?? fallback, a.iban ? `···${a.iban.replace(/\s/g, '').slice(-4)}` : ''].filter(Boolean).join(' ');
    labels.set(a.id, base);
  }
  // Disambiguate identical labels (same bank, no IBAN).
  const seen = new Map<string, number>();
  for (const [id, l] of labels) {
    const n = (seen.get(l) ?? 0) + 1;
    seen.set(l, n);
    if (n > 1) labels.set(id, `${l} (${n})`);
  }
  return (id) => labels.get(id) ?? fallback;
}

function accountType(tx: ReportText, t: string | null): string {
  return t === 'CACC' || t === 'SVGS' || t === 'CARD' ? tx.accountType[t] : (t ?? '—');
}

interface MerchantGroup {
  name: string;
  total: number;
  /** Newest first. */
  rows: TransactionRow[];
}

/** Groups payments by counterparty, else by description, ignoring numbers, punctuation and company suffixes. */
export function groupByMerchant(rows: TransactionRow[]): MerchantGroup[] {
  const groups = new Map<string, MerchantGroup>();
  for (const t of rows) {
    const raw = t.counterpartyName?.trim() || t.description;
    const key = merchantKey(raw) || normalizeText(raw);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { name: raw.trim(), total: 0, rows: [] }));
    g.total += -t.amountCents;
    g.rows.push(t);
  }
  return [...groups.values()];
}

/** "AGENCIA X, S.L." and "Agencia X" → "agencia x"; card/terminal numbers dropped. */
function merchantKey(s: string): string {
  return normalizeText(s)
    .replace(/[^a-z\s]+/g, ' ')
    .replace(/\b(s ?l ?u?|s ?a ?u?)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cents → "-1234.56". */
export function money(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function currencySuffix(c: string): string {
  return c === 'EUR' ? '' : ` ${c}`;
}

function pct(r: number | null): string {
  return r == null ? '—' : `${(r * 100).toFixed(1)}%`;
}

function mean(xs: number[]): number {
  return xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

function mostCommon(xs: string[]): string {
  const counts = new Map<string, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** A table row. Cells hold text that others write (payers, shops), so it stays plain text: no links, images or HTML. */
function row(cells: string[]): string {
  return `| ${cells.map((c) => maskIbans(c).replace(/[\\|[\]<>`]/g, '\\$&').replace(/[\r\n]+/g, ' ').trim()).join(' | ')} |`;
}
