import { fundScaleCorrections, StoredValuation } from './fund-scale';
import { ars, d } from './test-helpers';

const valuation = (
  id: string,
  date: string,
  value: string,
  yieldAmount: string,
  balanceAt: string,
  inflated = true,
): StoredValuation => ({
  id,
  date: d(date),
  value: ars(value),
  yieldAmount: ars(yieldAmount),
  balanceAt: ars(balanceAt),
  inflated,
});

describe('fundScaleCorrections (ADR 0052)', () => {
  // Issue #27: Supergestión MIX VI showed $ 52.764.219,65 after a yield of + $ 52.360.818,65.
  const inflated = valuation('v1', '2026-12-02', '52764219.65', '52360818.65', '52764219.65');

  it('divides an inflated valuation by 1.000 and recomputes its yield', () => {
    expect(fundScaleCorrections([inflated], ars('0'))).toEqual([
      {
        id: 'v1',
        date: d('2026-12-02'),
        value: ars('52764.22'),
        yieldAmount: ars('-350636.78'),
        rescaled: true,
      },
    ]);
  });

  it('a later valuation keeps its value and gets the yield over the corrected balance', () => {
    const manual = valuation('v2', '2026-12-10', '410000', '-52354219.65', '410000', false);
    const [, second] = fundScaleCorrections([manual, inflated], ars('0'));
    expect(second).toEqual({
      id: 'v2',
      date: d('2026-12-10'),
      value: ars('410000'),
      yieldAmount: ars('357235.78'),
      rescaled: false,
    });
  });

  it('a valuation that is not inflated, with nothing before it changing, stays as it is', () => {
    const fixed = valuation('v1', '2026-12-02', '52764.22', '-350636.78', '52764.22', false);
    expect(fundScaleCorrections([fixed], ars('0'))).toEqual([]);
  });

  it('a corrected initial balance moves the yield of the valuations after it', () => {
    // 1 unit linked without what was paid: it started at 184.310,88 instead of 184,31.
    const month = valuation('v1', '2026-12-31', '185', '-184125.88', '185', false);
    expect(fundScaleCorrections([month], ars('-184126.57'))).toEqual([
      {
        id: 'v1',
        date: d('2026-12-31'),
        value: ars('185'),
        yieldAmount: ars('0.69'),
        rescaled: false,
      },
    ]);
  });

  it('the first valuation of an investment that started at zero', () => {
    const first = valuation('v1', '2026-12-02', '184310.88', '184310.88', '184310.88');
    expect(fundScaleCorrections([first], ars('0'))).toEqual([
      {
        id: 'v1',
        date: d('2026-12-02'),
        value: ars('184.31'),
        yieldAmount: ars('184.31'),
        rescaled: true,
      },
    ]);
  });
});
