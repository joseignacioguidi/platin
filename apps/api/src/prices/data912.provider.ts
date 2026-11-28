import type { Currency, LocalDate } from '@platin/domain';
import { compareDates, Decimal, isLocalDate, parseLocalDate } from '@platin/domain';
import { parseQuotedArray, parseQuotedJson } from '../common/quoted-json';
import type { InstrumentType } from '../generated/prisma/client';
import { isBusinessDay, previousBusinessDay } from './argentinadatos.provider';
import {
  CatalogItem,
  FetchedPrice,
  fetchText,
  PricedInstrument,
  type PriceProvider,
  StoredPrice,
} from './price-provider';

const HOUR_MS = 60 * 60_000;
/** A dollar version is worth around a thousandth of the peso one; never more than 1/100. */
const DOLLAR_RATIO = 100;

/** A bond or an ON quoted in dollars is worth below this per 100 of face value (ADR 0043). */
const FIXED_INCOME_DOLLAR_CEILING = 1000;

export type PanelType = 'CEDEAR' | 'STOCK' | 'BOND' | 'CORPORATE_BOND';

/** The panels: CEDEARs, Argentine stocks, sovereign bonds and ONs (no history for ONs). */
const PANELS: Record<PanelType, { live: string; history: string | null; label: string }> = {
  CEDEAR: { live: '/live/arg_cedears', history: '/historical/cedears', label: 'CEDEAR' },
  STOCK: { live: '/live/arg_stocks', history: '/historical/stocks', label: 'Acción' },
  BOND: { live: '/live/arg_bonds', history: '/historical/bonds', label: 'Bono' },
  CORPORATE_BOND: { live: '/live/arg_corp', history: null, label: 'ON' },
};

const PANEL_TYPES = Object.keys(PANELS) as PanelType[];

const panelOf = (type: InstrumentType): PanelType =>
  (PANEL_TYPES as string[]).includes(type) ? (type as PanelType) : 'CEDEAR';

export interface PanelRow {
  symbol: string;
  /** Last traded price as a decimal string, or null when it came empty or zero. */
  last: string | null;
}

/** Parses a panel keeping the last price ("c") as a string. */
export function parsePanel(body: string): PanelRow[] {
  return parseQuotedArray(body, ['c'], 'Data912').flatMap((item) => {
    const symbol = typeof item['symbol'] === 'string' ? item['symbol'].trim() : '';
    if (!symbol) return [];
    const c = item['c'];
    const last = typeof c === 'string' && /[1-9]/.test(c) && !c.startsWith('-') ? c : null;
    return [{ symbol, last }];
  });
}

/** "AAPLD" → "AAPL", "BMA.D" → "BMA", "AAPLC" → "AAPL". */
const baseOf = (symbol: string) => symbol.replace(/\.?[DC]$/, '');

/**
 * The currency of a ticker. Data912 lists each CEDEAR or stock in pesos (AAPL), in MEP dollars
 * (AAPLD) and in cable dollars (AAPLC), and does not say which is which. A ticker ending in D or
 * C is a dollar version only when the one without the letter is also in the panel and is worth
 * at least a hundred times more, because real tickers also end in D (AMD, HD, BBD, YPFD).
 * Without prices to compare, the base being there decides (ADR 0041).
 */
export function tickerCurrency(symbol: string, panel: ReadonlyMap<string, PanelRow>): Currency {
  const base = baseOf(symbol);
  if (base === symbol) return 'ARS';
  const baseRow = panel.get(base);
  if (!baseRow) return 'ARS';
  const row = panel.get(symbol);
  if (!row?.last || !baseRow.last) return 'USD';
  return new Decimal(row.last).times(DOLLAR_RATIO).lessThan(baseRow.last) ? 'USD' : 'ARS';
}

/**
 * The currency of a bond or an ON (ADR 0043). Sovereign bonds follow the CEDEAR rule (AL30,
 * AL30D, AL30C); ONs are listed in pesos with an O (PN35O) and in dollars with a D or a C
 * (PN35D), so their peso version is the ticker with an O. Some dollar versions have a shortened
 * ticker without a peso one in the panel (BA7DD for BA37D, BPA7D for BPOA7): a D or a C without a
 * peso version to compare with is in dollars when it is worth less than 1.000 per 100 of face
 * value, because the peso prices of those bonds are in the tens of thousands.
 */
export function fixedIncomeCurrency(
  symbol: string,
  panel: ReadonlyMap<string, PanelRow>,
  type: 'BOND' | 'CORPORATE_BOND',
): Currency {
  if (!/[DC]$/.test(symbol)) return 'ARS';
  const peso = type === 'CORPORATE_BOND' ? `${symbol.slice(0, -1)}O` : baseOf(symbol);
  const pesoRow = panel.get(peso);
  const last = panel.get(symbol)?.last;
  if (pesoRow?.last && last) {
    return new Decimal(last).times(DOLLAR_RATIO).lessThan(pesoRow.last) ? 'USD' : 'ARS';
  }
  if (pesoRow) return 'USD';
  return last && new Decimal(last).lessThan(FIXED_INCOME_DOLLAR_CEILING) ? 'USD' : 'ARS';
}

function displayName(symbol: string, type: PanelType, currency: Currency) {
  const label = PANELS[type].label;
  // ONs keep their whole ticker: the panel has no company name (ADR 0042).
  const shown = type === 'CORPORATE_BOND' ? symbol : baseOf(symbol);
  if (currency === 'ARS') return `${symbol} · ${label} en pesos`;
  const cable = symbol.endsWith('C');
  return `${shown} · ${label} en dólares ${cable ? 'cable' : 'MEP'}`;
}

/**
 * The catalog of one panel: every ticker with its currency, a readable name and the price it
 * came with (INV-15), dated on the market day.
 */
export function panelCatalog(
  type: PanelType,
  rows: readonly PanelRow[],
  day?: LocalDate,
): CatalogItem[] {
  const panel = new Map(rows.map((row) => [row.symbol, row]));
  return rows.map((row) => {
    const currency =
      type === 'BOND' || type === 'CORPORATE_BOND'
        ? fixedIncomeCurrency(row.symbol, panel, type)
        : tickerCurrency(row.symbol, panel);
    return {
      externalId: row.symbol,
      symbol: row.symbol,
      name: displayName(row.symbol, type, currency),
      type: type as InstrumentType,
      currency,
      ...(day && row.last ? { price: { date: day, price: row.last } } : {}),
    };
  });
}

/** The day a live price is from: today, or the last business day on a weekend. */
export function marketDay(today: LocalDate): LocalDate {
  return isBusinessDay(today) ? today : previousBusinessDay(today);
}

/** Parses a ticker's history: [{ date, c }] with the closing price as a string. */
export function parseHistory(body: string): { date: LocalDate; close: string }[] {
  const parsed = parseQuotedJson(body, ['c']);
  if (!Array.isArray(parsed)) return [];
  return (parsed as Record<string, unknown>[]).flatMap((item) => {
    const date = item['date'];
    const close = item['c'];
    return typeof date === 'string' &&
      isLocalDate(date) &&
      typeof close === 'string' &&
      /[1-9]/.test(close)
      ? [{ date: parseLocalDate(date), close }]
      : [];
  });
}

/**
 * CEDEARs, Argentine stocks, bonds and ONs from Data912 (a hobby project, with prices cached about
 * two hours): one request per panel, the last traded price of each ticker, and the daily history
 * of a ticker for the month-end valuation. CEDEARs and stocks have history only for the peso
 * tickers, bonds for every version, and ONs none (ADR 0043).
 */
export class Data912Provider implements PriceProvider {
  readonly source = 'DATA912' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly today: () => LocalDate,
  ) {}

  /** Every panel; one that fails leaves its type as it was stored (only if all fail it throws). */
  async catalog(): Promise<CatalogItem[]> {
    const day = marketDay(this.today());
    const panels = await Promise.allSettled(PANEL_TYPES.map((type) => this.panel(type)));
    if (panels.every((panel) => panel.status === 'rejected')) {
      throw (panels[0] as PromiseRejectedResult).reason;
    }
    return PANEL_TYPES.flatMap((type, index) => {
      const panel = panels[index];
      return panel.status === 'fulfilled' ? panelCatalog(type, panel.value, day) : [];
    });
  }

  async latest(instruments: readonly PricedInstrument[]): Promise<FetchedPrice[]> {
    const types = [...new Set(instruments.map((i) => panelOf(i.type)))];
    const wanted = new Set(instruments.map((i) => i.externalId));
    const day = marketDay(this.today());
    const panels = await Promise.all(types.map((type) => this.panel(type)));
    // A ticker without a price this time (empty or zero) keeps its last one.
    return panels
      .flat()
      .flatMap((row) =>
        wanted.has(row.symbol) && row.last
          ? [{ externalId: row.symbol, date: day, price: row.last }]
          : [],
      );
  }

  async at(instrument: PricedInstrument, date: LocalDate): Promise<FetchedPrice | null> {
    const panel = PANELS[panelOf(instrument.type)];
    // ONs have no history: the stored price is used.
    if (!panel.history) return null;
    const body = await fetchText(
      `${this.baseUrl}${panel.history}/${encodeURIComponent(instrument.externalId)}`,
      'Data912',
    );
    const closes = parseHistory(body).filter((row) => compareDates(row.date, date) <= 0);
    const last = closes.reduce<(typeof closes)[number] | null>(
      (best, row) => (!best || compareDates(row.date, best.date) > 0 ? row : best),
      null,
    );
    return last ? { externalId: instrument.externalId, date: last.date, price: last.close } : null;
  }

  /** More than an hour old (the source itself caches about two). */
  isStale(last: StoredPrice, now: Date): boolean {
    return now.getTime() - last.fetchedAt.getTime() > HOUR_MS;
  }

  private async panel(type: PanelType): Promise<PanelRow[]> {
    return parsePanel(await fetchText(`${this.baseUrl}${PANELS[type].live}`, 'Data912'));
  }
}
