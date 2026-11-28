import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLocalDate } from '@platin/domain';
import {
  Data912Provider,
  fixedIncomeCurrency,
  marketDay,
  panelCatalog,
  parseHistory,
  parsePanel,
  tickerCurrency,
} from './data912.provider';
import type { PricedInstrument } from './price-provider';

/** Real answers of 2026-11-25 (a few rows of each panel). */
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const CEDEARS = fixture('data912-cedears.json');
const STOCKS = fixture('data912-stocks.json');
const HISTORY = fixture('data912-history-AAPL.json');
/** Real panels of bonds and ONs of 2026-11-28 (a few rows each) and AL30D's history. */
const BONDS = fixture('data912-bonds.json');
const CORP = fixture('data912-corp.json');
const AL30D_HISTORY = fixture('data912-history-AL30D.json');
const d = parseLocalDate;

describe('Data912 parsing', () => {
  const panel = new Map(parsePanel(CEDEARS).map((row) => [row.symbol, row]));
  const stocks = new Map(parsePanel(STOCKS).map((row) => [row.symbol, row]));

  it('keeps the last price as a string; an empty or zero price is null', () => {
    expect(panel.get('AAPL')?.last).toBe('31600');
    expect(panel.get('AAPLD')?.last).toBe('18.98');
    expect(panel.get('BMYC')?.last).toBeNull();
  });

  it('AAPL is in pesos, AAPLD in MEP dollars and AAPLC in cable dollars', () => {
    expect(tickerCurrency('AAPL', panel)).toBe('ARS');
    expect(tickerCurrency('AAPLD', panel)).toBe('USD');
    expect(tickerCurrency('AAPLC', panel)).toBe('USD');
  });

  it('real tickers that end in D stay in pesos (AMD, HD, GLD, BBD, YPFD)', () => {
    expect(tickerCurrency('AMD', panel)).toBe('ARS');
    expect(tickerCurrency('HD', panel)).toBe('ARS');
    expect(tickerCurrency('GLD', panel)).toBe('ARS');
    // BB exists, but BBD (Bradesco) is worth about the same: it is not BB in dollars.
    expect(tickerCurrency('BBD', panel)).toBe('ARS');
    expect(tickerCurrency('YPFD', stocks)).toBe('ARS');
    expect(tickerCurrency('YPFDD', stocks)).toBe('USD');
    expect(tickerCurrency('BMA.D', stocks)).toBe('USD');
    expect(tickerCurrency('GGALD', stocks)).toBe('USD');
  });

  it('the catalog names each version', () => {
    const catalog = panelCatalog('CEDEAR', parsePanel(CEDEARS));
    expect(catalog.find((c) => c.symbol === 'AAPL')).toEqual({
      externalId: 'AAPL',
      symbol: 'AAPL',
      name: 'AAPL · CEDEAR en pesos',
      type: 'CEDEAR',
      currency: 'ARS',
    });
    expect(catalog.find((c) => c.symbol === 'AAPLD')?.name).toBe('AAPL · CEDEAR en dólares MEP');
    expect(catalog.find((c) => c.symbol === 'AAPLC')?.name).toBe('AAPL · CEDEAR en dólares cable');
    expect(panelCatalog('STOCK', parsePanel(STOCKS)).find((c) => c.symbol === 'GGAL')?.name).toBe(
      'GGAL · Acción en pesos',
    );
  });

  it('the catalog carries the price of each row, dated on the market day (INV-15)', () => {
    const catalog = panelCatalog('CEDEAR', parsePanel(CEDEARS), d('2026-11-25'));
    expect(catalog.find((c) => c.symbol === 'AAPLD')?.price).toEqual({
      date: '2026-11-25',
      price: '18.98',
    });
    // A ticker without a price this time comes without one.
    expect(catalog.find((c) => c.symbol === 'BMYC')?.price).toBeUndefined();
  });

  it('history keeps the closing price of each day as a string', () => {
    expect(parseHistory(HISTORY).at(-1)).toEqual({ date: '2026-11-25', close: '31600' });
  });

  it('a live price on a weekend is from Friday', () => {
    expect(marketDay(d('2026-11-28'))).toBe('2026-11-27');
    expect(marketDay(d('2026-11-25'))).toBe('2026-11-25');
  });
});

describe('Data912 bonds and ONs (INV-13, ADR 0043)', () => {
  const bonds = new Map(parsePanel(BONDS).map((row) => [row.symbol, row]));
  const corp = new Map(parsePanel(CORP).map((row) => [row.symbol, row]));

  it('sovereign bonds: AL30 and GD46 in pesos, their D in MEP dollars and their C in cable', () => {
    for (const base of ['AL30', 'GD46']) {
      expect(fixedIncomeCurrency(base, bonds, 'BOND')).toBe('ARS');
      expect(fixedIncomeCurrency(`${base}D`, bonds, 'BOND')).toBe('USD');
    }
    expect(fixedIncomeCurrency('AL30C', bonds, 'BOND')).toBe('USD');
    expect(fixedIncomeCurrency('GD46C', bonds, 'BOND')).toBe('USD');
    expect(fixedIncomeCurrency('GD35D', bonds, 'BOND')).toBe('USD');
    expect(fixedIncomeCurrency('AL29D', bonds, 'BOND')).toBe('USD');
  });

  it('peso bonds whose ticker ends in D stay in pesos (BA37D at 102.730)', () => {
    expect(fixedIncomeCurrency('BA37D', bonds, 'BOND')).toBe('ARS');
    // Its dollar version has a shortened ticker without a peso one in the panel.
    expect(fixedIncomeCurrency('BA7DD', bonds, 'BOND')).toBe('USD');
    expect(fixedIncomeCurrency('BPA7D', bonds, 'BOND')).toBe('USD');
    expect(fixedIncomeCurrency('BPOA7', bonds, 'BOND')).toBe('ARS');
  });

  it('peso bonds quoted near 100 without a D or a C stay in pesos (Lecaps, CER)', () => {
    expect(fixedIncomeCurrency('T15E7', bonds, 'BOND')).toBe('ARS');
    expect(fixedIncomeCurrency('TZX27', bonds, 'BOND')).toBe('ARS');
  });

  it('ONs: the O is in pesos, the D in dollars, also without a peso version or below 100', () => {
    expect(fixedIncomeCurrency('PN35O', corp, 'CORPORATE_BOND')).toBe('ARS');
    expect(fixedIncomeCurrency('PN35D', corp, 'CORPORATE_BOND')).toBe('USD');
    expect(fixedIncomeCurrency('AFCRD', corp, 'CORPORATE_BOND')).toBe('USD');
    // A peso ON quoted at 102 and its dollar version at 0,067.
    expect(fixedIncomeCurrency('RC3CO', corp, 'CORPORATE_BOND')).toBe('ARS');
    expect(fixedIncomeCurrency('RC3CD', corp, 'CORPORATE_BOND')).toBe('USD');
    expect(fixedIncomeCurrency('DEC3O', corp, 'CORPORATE_BOND')).toBe('ARS');
  });

  it('names: "AL30 · Bono en dólares MEP" and "PN35D · ON en dólares MEP"', () => {
    const catalog = panelCatalog('BOND', parsePanel(BONDS));
    expect(catalog.find((c) => c.symbol === 'AL30D')?.name).toBe('AL30 · Bono en dólares MEP');
    expect(catalog.find((c) => c.symbol === 'AL30C')?.name).toBe('AL30 · Bono en dólares cable');
    expect(catalog.find((c) => c.symbol === 'AL30')?.name).toBe('AL30 · Bono en pesos');
    const ons = panelCatalog('CORPORATE_BOND', parsePanel(CORP));
    expect(ons.find((c) => c.symbol === 'PN35D')).toMatchObject({
      name: 'PN35D · ON en dólares MEP',
      type: 'CORPORATE_BOND',
      currency: 'USD',
    });
    expect(ons.find((c) => c.symbol === 'PN35O')?.name).toBe('PN35O · ON en pesos');
  });
});

describe('Data912Provider', () => {
  const urls: string[] = [];
  const aapl: PricedInstrument = {
    id: 'i1',
    source: 'DATA912',
    externalId: 'AAPL',
    symbol: 'AAPL',
    type: 'CEDEAR',
    currency: 'ARS',
    category: null,
  };
  const provider = new Data912Provider('https://d912.test', () => d('2026-11-25'));

  beforeEach(() => {
    urls.length = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/live/arg_cedears')) return new Response(CEDEARS);
      if (url.endsWith('/live/arg_stocks')) return new Response(STOCKS);
      if (url.endsWith('/live/arg_bonds')) return new Response(BONDS);
      if (url.endsWith('/live/arg_corp')) return new Response(CORP);
      if (url.endsWith('/historical/cedears/AAPL')) return new Response(HISTORY);
      if (url.endsWith('/historical/bonds/AL30D')) return new Response(AL30D_HISTORY);
      return new Response('{"Error":"Nahh no tengo ese ticker loko"}');
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('latest asks each panel once and skips a ticker without price', async () => {
    const prices = await provider.latest([
      aapl,
      { ...aapl, id: 'i2', externalId: 'AAPLD', currency: 'USD' },
      { ...aapl, id: 'i3', externalId: 'BMYC', currency: 'USD' },
      { ...aapl, id: 'i4', externalId: 'GGAL', type: 'STOCK' },
    ]);
    expect(urls.sort()).toEqual([
      'https://d912.test/live/arg_cedears',
      'https://d912.test/live/arg_stocks',
    ]);
    expect(prices).toEqual([
      { externalId: 'AAPL', date: '2026-11-25', price: '31600' },
      { externalId: 'AAPLD', date: '2026-11-25', price: '18.98' },
      { externalId: 'GGAL', date: '2026-11-25', price: '4747.5' },
    ]);
  });

  it('at a date takes the close of that day or the closest previous one', async () => {
    // 23/11 was a holiday (no row): the close of Friday 20/11.
    expect(await provider.at(aapl, d('2026-11-23'))).toEqual({
      externalId: 'AAPL',
      date: '2026-11-20',
      price: '30880',
    });
    expect(await provider.at(aapl, d('2026-11-24'))).toMatchObject({ price: '31920' });
    // A ticker without history (the dollar ones) gives nothing: the stored price is used.
    expect(await provider.at({ ...aapl, externalId: 'AAPLD' }, d('2026-11-23'))).toBeNull();
  });

  it('the catalog has the four panels; one that fails leaves only the others', async () => {
    const catalog = await provider.catalog();
    expect(new Set(catalog.map((c) => c.type))).toEqual(
      new Set(['CEDEAR', 'STOCK', 'BOND', 'CORPORATE_BOND']),
    );
    vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
      String(input).endsWith('/live/arg_corp')
        ? new Response('down', { status: 502 })
        : new Response(String(input).endsWith('/live/arg_bonds') ? BONDS : CEDEARS),
    );
    const partial = await provider.catalog();
    expect(partial.some((c) => c.type === 'CORPORATE_BOND')).toBe(false);
    expect(partial.some((c) => c.type === 'BOND')).toBe(true);
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response('', { status: 502 }));
    await expect(provider.catalog()).rejects.toThrow();
  });

  it('bonds have history in dollars too; ONs have none (the stored price is used)', async () => {
    const al30d = { ...aapl, externalId: 'AL30D', type: 'BOND' as const, currency: 'USD' as const };
    expect(await provider.at(al30d, d('2026-11-01'))).toEqual({
      externalId: 'AL30D',
      date: '2026-10-30',
      price: '53.45',
    });
    urls.length = 0;
    const pn35d = { ...al30d, externalId: 'PN35D', type: 'CORPORATE_BOND' as const };
    expect(await provider.at(pn35d, d('2026-11-01'))).toBeNull();
    expect(urls).toEqual([]);
    const prices = await provider.latest([al30d, pn35d]);
    expect(prices).toEqual([
      { externalId: 'AL30D', date: '2026-11-25', price: '49.61' },
      { externalId: 'PN35D', date: '2026-11-25', price: '104.05' },
    ]);
  });

  it('is stale after an hour', () => {
    const now = new Date('2026-11-25T15:00:00Z');
    expect(
      provider.isStale({ date: d('2026-11-25'), fetchedAt: new Date('2026-11-25T14:30:00Z') }, now),
    ).toBe(false);
    expect(
      provider.isStale({ date: d('2026-11-25'), fetchedAt: new Date('2026-11-25T13:30:00Z') }, now),
    ).toBe(true);
  });
});
