import type { InvestmentPocket } from '@platin/contracts';
import { byValue, compositionOf, formatWeight, valueByCurrency } from './portfolio-format';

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
      { label: 'CEDEARs', amount: '1285200.00', tone: 'transfer' },
      { label: 'FCI', amount: '1200000.00', tone: 'savings' },
      { label: 'Bonos', amount: '715320.00', tone: 'ink' },
    ]);
  });

  it('orders positions by their value in the base currency', () => {
    expect(byValue(pockets).map((p) => p.id)).toEqual(['spy', 'fund', 'al30', 'gd46']);
  });
});
