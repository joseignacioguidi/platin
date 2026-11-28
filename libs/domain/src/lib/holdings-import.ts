import { Currency } from './enums';
import { normalizeText } from './text-entry';

/** `1.234,56` (Argentina) or `1,234.56`. */
export type NumberFormat = 'COMMA_DECIMAL' | 'DOT_DECIMAL';

/** The columns of a broker's file, by header name (IMP-06, "Mapeo de archivos"). */
export interface HoldingsColumns {
  ticker: string | null;
  description: string | null;
  type: string | null;
  quantity: string;
  price: string | null;
  value: string | null;
  currency: string | null;
  cost: string | null;
}

export interface HoldingsMapping {
  /** A holding (what you have now) or a list of operations (IMP-09). */
  fileType: 'HOLDINGS' | 'OPERATIONS';
  /** 0-based row of the headers. */
  headerRow: number;
  columns: HoldingsColumns;
  numberFormat: NumberFormat;
}

/** One instrument of the file, as read. */
export interface ParsedHolding {
  /** 0-based row of the file. */
  row: number;
  ticker: string | null;
  description: string | null;
  type: string | null;
  quantity: string;
  price: string | null;
  value: string | null;
  currency: Currency | null;
  cost: string | null;
}

/**
 * A number as brokers write it: `1.234,56`, `1,234.56`, `$ 1.234`, `(12,5)` (negative), `12%`.
 * Returns a plain decimal (`"1234.56"`) or null when it is not a number.
 */
export function parseLocalNumber(text: string, format: NumberFormat): string | null {
  let value = text.trim().replace(/\u00a0/g, ' ');
  if (!value) return null;
  let negative = false;
  if (/^\(.*\)$/.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }
  value = value.replace(/^(US\$|U\$S|USD|ARS|\$)\s*/i, '').replace(/\s*%$/, '').replace(/\s/g, '');
  if (value.startsWith('-')) {
    negative = !negative;
    value = value.slice(1);
  }
  const [thousands, decimal] = format === 'COMMA_DECIMAL' ? ['.', ','] : [',', '.'];
  value = value.split(thousands).join('');
  if (decimal === ',') value = value.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const normalized = value.replace(/^0+(?=\d)/, '');
  return negative && !/^0(\.0+)?$/.test(normalized) ? `-${normalized}` : normalized;
}

/** The currency of a cell: pesos or dollars (MEP and cable are dollars), or null. */
export function parseCurrency(text: string | null): Currency | null {
  if (!text) return null;
  const value = normalizeText(text).replace(/[.\s]/g, '');
  if (['ars', '$', 'pesos', 'peso', '$ars'].includes(value)) return 'ARS';
  if (/^(usd|us\$|u\$s|dolar(es)?|dolarmep|dolarcable|mep|ccl|cable|usdmep|usdccl|usdc|usdb)$/.test(value)) {
    return 'USD';
  }
  return null;
}

/** The headers normalized (no case, accents or extra spaces), in order. */
export function normalizeHeaders(headers: readonly string[]): string[] {
  return headers.map((header) => normalizeText(header));
}

/** FNV-1a, 32 bits, as 8 hex characters. */
function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * IMP-06: the fingerprint of a file's format, from its normalized headers in order. A file with
 * the same headers reuses the saved mapping without calling the model.
 */
export function headersFingerprint(headers: readonly string[]): string {
  const canonical = normalizeHeaders(headers).join('\u001f');
  return fnv1a(canonical, 0x811c9dc5) + fnv1a(canonical, 0x01000193);
}

/** Lines that are not instruments: totals and subtotals. */
const TOTAL = /^(sub)?total(es)?\b/;

/**
 * IMP-06: applies a mapping to every row after the headers. Rows without a readable positive
 * quantity, without ticker and description, or that are totals are skipped and counted.
 */
export function applyHoldingsMapping(
  rows: readonly (readonly string[])[],
  mapping: HoldingsMapping,
): { holdings: ParsedHolding[]; skipped: number } {
  const headers = normalizeHeaders(rows[mapping.headerRow] ?? []);
  const indexOf = (name: string | null): number => {
    if (!name) return -1;
    return headers.indexOf(normalizeText(name));
  };
  const columns = {
    ticker: indexOf(mapping.columns.ticker),
    description: indexOf(mapping.columns.description),
    type: indexOf(mapping.columns.type),
    quantity: indexOf(mapping.columns.quantity),
    price: indexOf(mapping.columns.price),
    value: indexOf(mapping.columns.value),
    currency: indexOf(mapping.columns.currency),
    cost: indexOf(mapping.columns.cost),
  };
  const holdings: ParsedHolding[] = [];
  let skipped = 0;
  for (let index = mapping.headerRow + 1; index < rows.length; index++) {
    const row = rows[index];
    const cell = (column: number): string | null => {
      if (column < 0) return null;
      const value = (row[column] ?? '').trim();
      return value ? value : null;
    };
    const number = (column: number) => {
      const value = cell(column);
      return value === null ? null : parseLocalNumber(value, mapping.numberFormat);
    };
    if (row.every((value) => !value.trim())) continue;
    const ticker = cell(columns.ticker);
    const description = cell(columns.description);
    const first = normalizeText(row.find((value) => value.trim()) ?? '');
    const quantity = number(columns.quantity);
    if (
      TOTAL.test(first) ||
      (!ticker && !description) ||
      quantity === null ||
      quantity.startsWith('-') ||
      /^0(\.0+)?$/.test(quantity)
    ) {
      skipped++;
      continue;
    }
    holdings.push({
      row: index,
      ticker: ticker ? ticker.toUpperCase() : null,
      description,
      type: cell(columns.type),
      quantity,
      price: number(columns.price),
      value: number(columns.value),
      currency: parseCurrency(cell(columns.currency)),
      cost: number(columns.cost),
    });
  }
  return { holdings, skipped };
}
