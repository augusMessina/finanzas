import { csvText, type ExportLanguage } from './export-text.ts';
import type { TransactionRow } from './transactions.ts';

export interface CsvOptions {
  language: ExportLanguage;
  /**
   * Regions that write "1,5" (es-ES, fr-FR…): semicolon-separated, decimal comma, dd/mm/yyyy,
   * which is what their Excel opens on double-click. Otherwise comma-separated, decimal point
   * and ISO dates.
   */
  decimalComma: boolean;
}

/** CSV for Excel/LibreOffice, with CRLF and a UTF-8 BOM so accents show correctly when the file is double-clicked. */
export function transactionsToCsv(rows: TransactionRow[], { language, decimalComma }: CsvOptions): string {
  const tx = csvText(language);
  const sep = decimalComma ? ';' : ',';
  const lines = rows.map((t) =>
    [
      decimalComma ? `${t.date.slice(8, 10)}/${t.date.slice(5, 7)}/${t.date.slice(0, 4)}` : t.date,
      t.description,
      t.counterpartyName ?? '',
      t.isTransfer ? tx.transfer : (t.categoryName ?? tx.uncategorized),
      t.accountName ?? '',
      decimalComma ? centsToDecimalComma(t.amountCents) : centsToDecimalPoint(t.amountCents),
      t.currency,
      t.status === 'BOOK' ? tx.booked : tx.pending,
      t.isTransfer ? tx.yes : tx.no,
      t.notes ?? '',
    ]
      .map((v) => cell(v, sep))
      .join(sep),
  );
  return `﻿${[tx.header.map((v) => cell(v, sep)).join(sep), ...lines].join('\r\n')}\r\n`;
}

/** -123456 → "-1234,56" (no thousands separator: spreadsheets parse it as a number). */
export function centsToDecimalComma(cents: number): string {
  return centsToDecimalPoint(cents).replace('.', ',');
}

/** -123456 → "-1234.56". */
export function centsToDecimalPoint(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function cell(v: string, sep: string): string {
  // Neutralize spreadsheet formulas from bank text ("=…", "+…", "-…", "@…"), also after a separator:
  // a spreadsheet from another region may split there. Then quote if needed.
  let s = /^-?\d+([.,]\d+)?$/.test(v) ? v : v.replace(/(^|[,;\t\r\n])(\s*)(?=[=+\-@])/g, "$1$2'").replace(/^[\t\r]/, "'$&");
  if (s.includes(sep) || /["\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}
