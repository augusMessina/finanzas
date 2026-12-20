#!/usr/bin/env tsx
/**
 * Development CLI: link banks and sync against real accounts using credentials from `.env`.
 *
 *   pnpm cli banks [--search caixa]
 *   pnpm cli link "CaixaBank"
 *   pnpm cli sync [--background] [--force] [--record]
 *   pnpm cli accounts
 *   pnpm cli status
 *   pnpm cli tx [--limit 30]
 *   pnpm cli categorize            re-apply rules to history + detect transfers
 *   pnpm cli summary [--months 12] income / spending / savings per month
 *   pnpm cli spending [--month YYYY-MM]
 *   pnpm cli uncategorized [--limit 30]
 *   pnpm cli transfers
 *   pnpm cli networth [--months 12]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { desc, eq } from 'drizzle-orm';
import {
  accounts,
  addMonths,
  applyRules,
  buildPsuHeaders,
  categoryTotals,
  detectTransfers,
  listTransactions,
  monthBounds,
  monthlySummary,
  netWorthSeries,
  completeLink,
  connections,
  detectPublicIp,
  EnableBankingClient,
  openDatabase,
  parseCallbackInput,
  redact,
  startLink,
  syncAll,
  syncLog,
  transactions,
  type ConnectionSyncResult,
  type Db,
} from '../index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const envPath = resolve(repoRoot, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const DEFAULT_REDIRECT = 'https://finanzas.augustomessina.dev/callback';
const recordDir = resolve(here, '../../test/fixtures/recorded');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    country: { type: 'string', default: 'ES' },
    search: { type: 'string' },
    background: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    record: { type: 'boolean', default: false },
    limit: { type: 'string', default: '30' },
    months: { type: 'string', default: '12' },
    month: { type: 'string' },
    redirect: { type: 'string' },
    'no-ip': { type: 'boolean', default: false },
  },
});

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const money = (cents: number | null | undefined) => (cents == null ? '—' : eur.format(cents / 100));

function env(name: string): string {
  const v = process.env[name];
  if (!v) fail(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  return v;
}

function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function makeClient(): EnableBankingClient {
  const keyPath = resolve(repoRoot, env('EB_PRIVATE_KEY_PATH').replace(/^~(?=$|\/)/, homedir()));
  if (!existsSync(keyPath)) fail(`Private key not found at ${keyPath}`);
  return new EnableBankingClient({
    applicationId: env('EB_APPLICATION_ID'),
    privateKeyPem: readFileSync(keyPath, 'utf8'),
    baseUrl: process.env.EB_BASE_URL,
    onResponse: values.record ? recordResponse : undefined,
  });
}

function makeDb(): Db {
  return openDatabase(resolve(repoRoot, process.env.FINANZAS_DB ?? 'data/finanzas.db'));
}

let recordSeq = 0;
function recordResponse({ method, path, body }: { method: string; path: string; body: unknown }) {
  mkdirSync(recordDir, { recursive: true });
  const slug = path.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_').replace(/_[0-9a-f-]{20,}/gi, '');
  const file = resolve(recordDir, `${Date.now()}-${String(recordSeq++).padStart(3, '0')}-${method}-${slug}.json`);
  writeFileSync(file, JSON.stringify(redact(body), null, 2));
}

async function psuHeaders() {
  const ip = values['no-ip'] ? undefined : await detectPublicIp();
  return buildPsuHeaders({ ip, userAgent: 'Finanzas/0.1 (CLI)' });
}

function printSync(results: ConnectionSyncResult[]) {
  for (const c of results) {
    const icon = c.status === 'ok' ? '✓' : c.status === 'skipped' ? '·' : '✗';
    console.log(`${icon} ${c.aspspName}: ${c.status}${c.message ? ` — ${c.message}` : ''}`);
    for (const a of c.accounts) {
      const range = a.dateFrom ? ` [${a.strategy} ${a.dateFrom} → ${a.dateTo}]` : '';
      console.log(
        `    ${a.status.padEnd(7)} ${a.accountName ?? a.accountId}: +${a.newCount} new, ${a.updatedCount} updated, ${a.pendingCount} pending${range}${a.message ? ` — ${a.message}` : ''}`,
      );
    }
  }
}

function openInBrowser(url: string) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch {
    /* user can open it manually */
  }
}

async function cmdBanks() {
  const list = await makeClient().getAspsps(values.country);
  const q = values.search?.toLowerCase();
  for (const a of list.filter((x) => !q || x.name.toLowerCase().includes(q))) {
    const days = a.maximum_consent_validity ? Math.round(a.maximum_consent_validity / 86400) : '?';
    const psu = a.required_psu_headers?.length ? ` psu-headers: ${a.required_psu_headers.join(',')}` : '';
    console.log(`${a.name.padEnd(40)} consent ${days} days${a.beta ? ' (beta)' : ''}${psu}`);
  }
}

async function cmdLink(name: string | undefined) {
  if (!name) fail('Usage: pnpm cli link "<bank name>"   (see `pnpm cli banks`)');
  const client = makeClient();
  const db = makeDb();
  const redirectUrl = values.redirect ?? process.env.EB_REDIRECT_URL ?? DEFAULT_REDIRECT;
  const { url, pending } = await startLink(client, { aspspName: name, country: values.country, redirectUrl, language: 'es' });

  console.log(`\nConsent valid until ${pending.validUntil}`);
  console.log(`Open this URL and log in to your bank:\n\n  ${url}\n`);
  openInBrowser(url);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const input = await rl.question('Paste the redirect URL (or just the code): ');
  rl.close();

  const result = await completeLink(db, client, pending, parseCallbackInput(input));
  console.log(`\n✓ ${result.reconnected ? 'Reconnected' : 'Linked'} ${result.connection.aspspName}`);
  if (result.accounts.length === 0) {
    console.log(
      '  ⚠ No accounts returned. In restricted mode only accounts linked in the Enable Banking Control Panel are visible.',
    );
    return;
  }
  for (const a of result.accounts) console.log(`  • ${a.name ?? '(no name)'} ${a.iban ?? ''}`);

  // Full history is often only available shortly after authorization: fetch it now.
  console.log('\nFetching full history (only possible right after linking)…');
  printSync(await syncAll(db, client, { mode: 'present', psuHeaders: await psuHeaders(), connectionIds: [result.connection.id] }));
}

async function cmdSync() {
  const db = makeDb();
  const mode = values.background ? 'background' : 'present';
  const results = await syncAll(db, makeClient(), {
    mode,
    psuHeaders: mode === 'present' ? await psuHeaders() : undefined,
    force: values.force,
  });
  if (results.length === 0) console.log('No banks linked yet. Run `pnpm cli link "<bank>"`.');
  printSync(results);
}

function cmdAccounts() {
  const db = makeDb();
  const rows = db
    .select({ a: accounts, c: connections })
    .from(accounts)
    .leftJoin(connections, eq(accounts.connectionId, connections.id))
    .all();
  if (rows.length === 0) console.log('No accounts yet.');
  let total = 0;
  for (const { a, c } of rows) {
    if (a.includeInTotals && a.balanceCents != null) total += a.balanceCents;
    console.log(
      `${(c?.aspspName ?? '?').padEnd(12)} ${(a.displayName ?? a.name ?? '').padEnd(28)} ${(a.iban ?? '').padEnd(26)} ${money(a.balanceCents).padStart(14)} ${a.balanceType ?? ''}`,
    );
  }
  if (rows.length) console.log(`${'Total'.padEnd(68)} ${money(total).padStart(14)}`);
}

function cmdStatus() {
  const db = makeDb();
  const now = Date.now();
  for (const c of db.select().from(connections).all()) {
    const days = c.validUntil ? Math.floor((new Date(c.validUntil).getTime() - now) / 86_400_000) : null;
    const warn = days != null && days <= 10 ? ' ⚠ reconnect soon' : '';
    console.log(
      `${c.aspspName}: ${c.status}, consent ${days != null ? `${days} days left` : 'unknown'}${warn}; last ok sync ${c.lastSuccessfulSyncAt ?? 'never'}${c.backoffUntil ? `; paused until ${c.backoffUntil}` : ''}`,
    );
  }
  console.log('\nRecent sync log:');
  for (const l of db.select().from(syncLog).orderBy(desc(syncLog.id)).limit(15).all()) {
    console.log(
      `  ${l.startedAt} ${l.mode.padEnd(10)} ${l.status.padEnd(7)} +${l.newCount}/${l.updatedCount}u/${l.pendingCount}p ${l.errorCode ?? ''} ${l.message ?? ''}`,
    );
  }
}

function cmdTx() {
  const db = makeDb();
  const rows = db
    .select()
    .from(transactions)
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(Number(values.limit))
    .all();
  for (const t of rows) {
    const who = t.counterpartyName ? ` [${t.counterpartyName}]` : '';
    console.log(
      `${t.date} ${t.status === 'BOOK' ? ' ' : 'P'} ${money(t.amountCents).padStart(13)}  ${t.description.slice(0, 70)}${who}`,
    );
  }
}

const thisMonth = () => new Date().toISOString().slice(0, 7);
const pct = (r: number | null) => (r == null ? '' : `${Math.round(r * 100)}%`);

function cmdCategorize() {
  const db = makeDb();
  const changed = applyRules(db, { scope: 'all' });
  const t = detectTransfers(db);
  console.log(`Rules re-applied: ${changed} transactions changed. Transfers: ${t.pairs.length} pairs, ${t.singles.length} single-sided.`);
}

function cmdSummary() {
  const db = makeDb();
  const to = thisMonth();
  const from = addMonths(to, -(Number(values.months) - 1));
  console.log(`${'Month'.padEnd(8)} ${'Income'.padStart(13)} ${'Spending'.padStart(13)} ${'Savings'.padStart(13)}  Rate`);
  for (const m of monthlySummary(db, from, to)) {
    console.log(`${m.month.padEnd(8)} ${money(m.income).padStart(13)} ${money(m.spending).padStart(13)} ${money(m.savings).padStart(13)}  ${pct(m.savingsRate)}`);
  }
}

function cmdSpending() {
  const db = makeDb();
  const month = values.month ?? thisMonth();
  const rows = categoryTotals(db, monthBounds(month));
  console.log(`Spending ${month}`);
  for (const c of rows) console.log(`  ${c.name.padEnd(20)} ${money(c.amount).padStart(13)}  (${c.count})`);
  console.log(`  ${'Total'.padEnd(20)} ${money(rows.reduce((s, c) => s + c.amount, 0)).padStart(13)}`);
}

function cmdUncategorized() {
  const db = makeDb();
  const { rows, total } = listTransactions(db, { categoryIds: [null], includeTransfers: false, limit: 100_000 });
  const groups = new Map<string, { n: number; sum: number }>();
  for (const r of rows) {
    const key = `${r.amountCents < 0 ? 'out' : 'in '} ${r.description.slice(0, 40)}${r.counterpartyName ? ` [${r.counterpartyName.slice(0, 25)}]` : ''}`;
    const g = groups.get(key) ?? { n: 0, sum: 0 };
    g.n++;
    g.sum += r.amountCents;
    groups.set(key, g);
  }
  console.log(`${total} uncategorized (excluding transfers). Most frequent:`);
  for (const [k, g] of [...groups].sort((a, b) => b[1].n - a[1].n || a[1].sum - b[1].sum).slice(0, Number(values.limit))) {
    console.log(`  ${String(g.n).padStart(3)}x ${money(g.sum).padStart(12)}  ${k}`);
  }
}

function cmdTransfers() {
  const db = makeDb();
  const { rows } = listTransactions(db, { onlyTransfers: true, limit: 100_000 });
  for (const r of rows) {
    console.log(`${r.date} ${money(r.amountCents).padStart(13)}  ${(r.accountName ?? '').padEnd(20)} ${r.transferSource === 'manual' ? 'manual' : r.transferPairId ? 'pair  ' : 'single'}  ${r.description.slice(0, 50)}`);
  }
}

function cmdNetWorth() {
  const db = makeDb();
  const to = thisMonth();
  for (const p of netWorthSeries(db, addMonths(to, -(Number(values.months) - 1)), to)) {
    console.log(`${p.month}  ${money(p.total).padStart(14)}`);
  }
}

const [cmd, arg] = positionals;
try {
  switch (cmd) {
    case 'banks':
      await cmdBanks();
      break;
    case 'link':
      await cmdLink(arg);
      break;
    case 'sync':
      await cmdSync();
      break;
    case 'accounts':
      cmdAccounts();
      break;
    case 'status':
      cmdStatus();
      break;
    case 'tx':
      cmdTx();
      break;
    case 'categorize':
      cmdCategorize();
      break;
    case 'summary':
      cmdSummary();
      break;
    case 'spending':
      cmdSpending();
      break;
    case 'uncategorized':
      cmdUncategorized();
      break;
    case 'transfers':
      cmdTransfers();
      break;
    case 'networth':
      cmdNetWorth();
      break;
    default:
      console.log(
        'Commands: banks [--search x] | link "<bank>" | sync [--background] [--force] [--record] | accounts | status | tx [--limit n]\n' +
          '          categorize | summary [--months n] | spending [--month YYYY-MM] | uncategorized [--limit n] | transfers | networth [--months n]',
      );
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
