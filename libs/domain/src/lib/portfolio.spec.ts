import { portfolioBreakdown, portfolioHistory, PortfolioPosition } from './portfolio';
import { ars, usd } from './test-helpers';
import { Money } from './money';

const position = (
  id: string,
  value: Money,
  instrument: PortfolioPosition['instrument'] = 'CEDEAR',
  accountId = 'santander',
): PortfolioPosition => ({ id, accountId, instrument, value });

describe('portfolioBreakdown (INV-17, rule "Cartera")', () => {
  // A dollar at 1.200 pesos.
  const rates = { USD: '1200' };

  it('a portfolio in pesos and dollars: weights in the base currency, biggest first', () => {
    const result = portfolioBreakdown(
      [
        position('spy', ars('1285200'), 'CEDEAR'),
        position('al30', usd('496.10'), 'BOND'),
        position('fund', ars('1200000'), 'MUTUAL_FUND', 'mp'),
      ],
      'ARS',
      rates,
    );
    // 496,10 × 1.200 = 595.320; total 1.285.200 + 595.320 + 1.200.000 = 3.080.520.
    expect(result.total.toString()).toBe('3080520.00');
    expect(result.positions.map((p) => [p.key, p.value.toString(), p.weight])).toEqual([
      ['spy', '1285200.00', '0.4172'],
      ['al30', '595320.00', '0.1933'],
      ['fund', '1200000.00', '0.3895'],
    ]);
    expect(result.byInstrument.map((p) => [p.key, p.weight])).toEqual([
      ['CEDEAR', '0.4172'],
      ['MUTUAL_FUND', '0.3895'],
      ['BOND', '0.1933'],
    ]);
    expect(result.byCurrency.map((p) => [p.key, p.value.toString(), p.weight])).toEqual([
      ['ARS', '2485200.00', '0.8067'],
      ['USD', '595320.00', '0.1933'],
    ]);
    expect(result.byAccount.map((p) => [p.key, p.weight])).toEqual([
      ['santander', '0.6105'],
      ['mp', '0.3895'],
    ]);
    expect(result.unvalued).toEqual([]);
  });

  it('a currency without a rate adds zero and is reported', () => {
    const result = portfolioBreakdown(
      [position('spy', ars('1000')), position('eu', Money.of('100', 'EUR'))],
      'ARS',
      rates,
    );
    expect(result.total.toString()).toBe('1000.00');
    expect(result.positions.map((p) => p.weight)).toEqual(['1.0000', '0.0000']);
    expect(result.byCurrency.map((p) => p.key)).toEqual(['ARS']);
    expect(result.unvalued).toEqual(['EUR']);
  });

  it('a single position weighs 100 %', () => {
    const result = portfolioBreakdown([position('al30', usd('496.10'), 'BOND')], 'USD', null);
    expect(result.positions[0].weight).toBe('1.0000');
    expect(result.byInstrument).toEqual([{ key: 'BOND', value: usd('496.10'), weight: '1.0000' }]);
  });

  it('an empty portfolio is worth zero, with nothing to split', () => {
    expect(portfolioBreakdown([], 'ARS', rates)).toEqual({
      total: ars('0'),
      positions: [],
      byInstrument: [],
      byCurrency: [],
      byAccount: [],
      unvalued: [],
    });
  });
});

describe('portfolioHistory (INV-17)', () => {
  it('values each month with its own rates; without rates only the base currency counts', () => {
    const points = portfolioHistory(
      [
        {
          period: '2026-09',
          values: [ars('1000'), usd('10')],
          invested: [ars('900'), usd('10')],
          rates: null,
        },
        {
          period: '2026-10',
          values: [ars('1000'), usd('10')],
          invested: [ars('900'), usd('10')],
          rates: { USD: '1100' },
        },
        {
          period: '2026-11',
          values: [ars('1100'), usd('11')],
          invested: [ars('900'), usd('10')],
          rates: { USD: '1200' },
        },
      ],
      'ARS',
    );
    expect(points.map((p) => [p.period, p.value.toString(), p.invested.toString()])).toEqual([
      ['2026-09', '1000.00', '900.00'],
      ['2026-10', '12000.00', '11900.00'],
      ['2026-11', '14300.00', '12900.00'],
    ]);
  });
});
