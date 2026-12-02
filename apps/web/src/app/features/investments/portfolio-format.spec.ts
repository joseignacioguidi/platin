import type { InvestmentPocket } from '@platin/contracts';
import {
  byValue,
  compositionOf,
  filterPositions,
  formatWeight,
  isFiltering,
  NO_POSITION_FILTER,
  parsePositionFilter,
  valueByCurrency,
} from './portfolio-format';

const pocket = (
  id: string,
  currency: 'ARS' | 'USD',
  instrument: InvestmentPocket['instrument'],
  marketValue: string,
  baseValue: string,
): InvestmentPocket =>
  ({
    id,
    currency,
    instrument,
    baseValue,
    weight: '0',
    pricing: { marketValue },
  }) as unknown as InvestmentPocket;

describe('portfolio format (INV-17)', () => {
  const pockets = [
    pocket('spy', 'ARS', 'CEDEAR', '1285200.00', '1285200.00'),
    pocket('al30', 'USD', 'BOND', '496.10', '595320.00'),
    pocket('fund', 'ARS', 'MUTUAL_FUND', '1200000.00', '1200000.00'),
    pocket('gd46', 'USD', 'BOND', '100.00', '120000.00'),
  ];

  it('weights read with one decimal', () => {
    expect(formatWeight('0.4172')).toBe('41,7 %');
    expect(formatWeight('1.0000')).toBe('100,0 %');
  });

  it('adds the value in each currency, pesos first', () => {
    expect(valueByCurrency(pockets).map((m) => m.toString())).toEqual(['2485200.00', '596.10']);
    expect(valueByCurrency(pockets).map((m) => m.currency)).toEqual(['ARS', 'USD']);
  });

  it('groups by type in the base currency, biggest first', () => {
    expect(compositionOf(pockets, 'ARS')).toEqual([
      { key: 'CEDEAR', label: 'CEDEARs', amount: '1285200.00', tone: 'transfer' },
      { key: 'MUTUAL_FUND', label: 'FCI', amount: '1200000.00', tone: 'savings' },
      { key: 'BOND', label: 'Bonos', amount: '715320.00', tone: 'ink' },
    ]);
  });

  it('orders positions by their value in the base currency', () => {
    expect(byValue(pockets).map((p) => p.id)).toEqual(['spy', 'fund', 'al30', 'gd46']);
  });
});

describe('filterPositions (issue #28)', () => {
  const position = (
    id: string,
    name: string,
    currency: 'ARS' | 'USD',
    instrument: InvestmentPocket['instrument'],
    baseValue: string,
    weight: string,
    rate: string | null,
    symbol?: string,
  ): InvestmentPocket =>
    ({
      id,
      name,
      currency,
      instrument,
      baseValue,
      weight,
      summary: { yieldRate: null },
      pricing: {
        liveYieldRate: rate,
        listing: symbol ? { symbol, name: `${symbol} - Clase A` } : null,
      },
    }) as unknown as InvestmentPocket;
  const santander = [
    position(
      'mix',
      'Supergestión MIX VI',
      'ARS',
      'MUTUAL_FUND',
      '52764.22',
      '0.1000',
      '0.0500',
      'Supergestion Mix VI',
    ),
    position(
      'rf',
      'Superfondo Renta Fija',
      'ARS',
      'MUTUAL_FUND',
      '226.70',
      '0.0004',
      null,
      'Superfondo Renta Fija',
    ),
    position('spy', 'SPY', 'ARS', 'CEDEAR', '300000.00', '0.5700', '0.1200', 'SPY'),
    position('gd35', 'Bonos', 'USD', 'BOND', '174000.00', '0.3296', '-0.0200', 'GD35'),
  ];
  const ids = (list: InvestmentPocket[]) => list.map((p) => p.id);

  it('searches by name or ticker, without case or accents', () => {
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, query: 'mix' }))).toEqual([
      'mix',
    ]);
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, query: 'GD35' }))).toEqual([
      'gd35',
    ]);
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, query: 'superfondo' }))).toEqual(
      ['rf'],
    );
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, query: 'gestion' }))).toEqual([
      'mix',
    ]);
  });

  it('filters by type and by currency', () => {
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, type: 'MUTUAL_FUND' }))).toEqual(
      ['mix', 'rf'],
    );
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, currency: 'USD' }))).toEqual([
      'gd35',
    ]);
  });

  it('orders by value by default, or by yield %, weight or name', () => {
    expect(ids(filterPositions(santander, NO_POSITION_FILTER))).toEqual([
      'spy',
      'gd35',
      'mix',
      'rf',
    ]);
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, sort: 'yield' }))).toEqual([
      'spy',
      'mix',
      'gd35',
      'rf',
    ]);
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, sort: 'weight' }))).toEqual([
      'spy',
      'gd35',
      'mix',
      'rf',
    ]);
    expect(ids(filterPositions(santander, { ...NO_POSITION_FILTER, sort: 'name' }))).toEqual([
      'gd35',
      'spy',
      'rf',
      'mix',
    ]);
  });

  it('knows when it is filtering, and reads back a remembered filter safely', () => {
    expect(isFiltering(NO_POSITION_FILTER)).toBe(false);
    expect(isFiltering({ ...NO_POSITION_FILTER, query: '  ' })).toBe(false);
    expect(isFiltering({ ...NO_POSITION_FILTER, sort: 'name' })).toBe(true);
    expect(
      parsePositionFilter('{"type":"CEDEAR","currency":"USD","sort":"name","query":"x"}'),
    ).toEqual({
      query: 'x',
      type: 'CEDEAR',
      currency: 'USD',
      sort: 'name',
    });
    expect(parsePositionFilter('{"currency":"XXX","sort":"nope"}')).toEqual(NO_POSITION_FILTER);
    expect(parsePositionFilter('not json')).toEqual(NO_POSITION_FILTER);
    expect(parsePositionFilter(null)).toEqual(NO_POSITION_FILTER);
  });
});
