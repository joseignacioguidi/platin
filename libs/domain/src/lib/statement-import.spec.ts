import { describe, expect, it } from 'vitest';
import { parseLocalDate } from './dates';
import {
  type ExistingCharge,
  matchStatementLines,
  redactStatementText,
  type StatementLine,
  statementChecksum,
} from './statement-import';

const d = parseLocalDate;
const line = (overrides: Partial<StatementLine>): StatementLine => ({
  date: d('2026-11-03'),
  description: 'Coto',
  amount: '100.00',
  currency: 'ARS',
  credit: false,
  installment: null,
  kind: 'CHARGE',
  ...overrides,
});
const charge = (overrides: Partial<ExistingCharge>): ExistingCharge => ({
  id: 'c1',
  date: d('2026-11-03'),
  description: 'Coto',
  totalAmount: '100.00',
  currency: 'ARS',
  installmentsCount: 1,
  ...overrides,
});

describe('matchStatementLines (IMP-02, IMP-03)', () => {
  it('the Visa example of docs/agente.md, literally', () => {
    const lines: StatementLine[] = [
      line({ date: d('2026-11-03'), description: 'COTO', amount: '45200.00' }),
      line({ date: d('2026-11-05'), description: 'SHELL', amount: '18000.00' }),
      line({ date: d('2026-11-10'), description: 'NETFLIX', amount: '12.99', currency: 'USD' }),
      line({
        date: d('2026-08-14'),
        description: 'FRAVEGA',
        amount: '33333.33',
        installment: { number: 4, count: 12 },
      }),
      line({
        date: d('2026-09-20'),
        description: 'GARBARINO',
        amount: '25000.00',
        installment: { number: 3, count: 6 },
      }),
      line({ date: null, description: 'Impuesto de sellos', amount: '1250.00', kind: 'ADJUSTMENT' }),
    ];
    const charges: ExistingCharge[] = [
      charge({ id: 'coto', date: d('2026-11-03'), description: 'Coto', totalAmount: '45200.00' }),
      charge({ id: 'shell', date: d('2026-11-07'), description: 'Nafta', totalAmount: '18000.00' }),
      charge({
        id: 'fravega',
        date: d('2026-08-14'),
        description: 'Heladera',
        totalAmount: '400000.00',
        installmentsCount: 12,
      }),
    ];
    expect(matchStatementLines(lines, charges)).toEqual([
      { status: 'ALREADY_LOADED', chargeId: 'coto' },
      { status: 'ALREADY_LOADED', chargeId: 'shell' },
      { status: 'NEW' },
      { status: 'ALREADY_LOADED', chargeId: 'fravega' },
      { status: 'NEW' },
      null,
    ]);
  });

  it('never uses the same charge twice: two equal lines and one charge', () => {
    const lines = [line({}), line({})];
    expect(matchStatementLines(lines, [charge({})])).toEqual([
      { status: 'ALREADY_LOADED', chargeId: 'c1' },
      { status: 'NEW' },
    ]);
  });

  it('picks the closest date; two equally close need review', () => {
    const lines = [line({ date: d('2026-11-05') })];
    const near = charge({ id: 'near', date: d('2026-11-06') });
    const far = charge({ id: 'far', date: d('2026-11-03') });
    expect(matchStatementLines(lines, [far, near])).toEqual([
      { status: 'ALREADY_LOADED', chargeId: 'near' },
    ]);
    const twin = charge({ id: 'twin', date: d('2026-11-04') });
    expect(matchStatementLines(lines, [near, twin])).toEqual([
      { status: 'REVIEW', reason: 'SEVERAL_CANDIDATES', chargeIds: ['near', 'twin'] },
    ]);
  });

  it('same amount 4 days away needs review', () => {
    expect(matchStatementLines([line({ date: d('2026-11-07') })], [charge({})])).toEqual([
      { status: 'REVIEW', reason: 'DATE_OUTSIDE_WINDOW', chargeIds: ['c1'] },
    ]);
  });

  it('same day and a similar description with another amount needs review', () => {
    const lines = [line({ description: 'COTO SUC 45', amount: '120.00' })];
    expect(matchStatementLines(lines, [charge({ description: 'coto' })])).toEqual([
      { status: 'REVIEW', reason: 'OTHER_AMOUNT', chargeIds: ['c1'] },
    ]);
  });

  it('the last installment may differ by one cent; two cents is another amount', () => {
    // 100 in 3: 33.33, 33.33, 33.34.
    const plan = charge({ totalAmount: '100.00', installmentsCount: 3 });
    const last = (amount: string) =>
      line({ amount, installment: { number: 3, count: 3 } });
    expect(matchStatementLines([last('33.33')], [plan])[0]).toEqual({
      status: 'ALREADY_LOADED',
      chargeId: 'c1',
    });
    // Same day and description with another amount is not new: it needs review.
    expect(matchStatementLines([last('33.36')], [plan])[0]).toMatchObject({
      status: 'REVIEW',
      reason: 'OTHER_AMOUNT',
    });
  });

  it('a one-payment line does not match a charge in installments, nor another currency', () => {
    expect(
      matchStatementLines([line({})], [charge({ installmentsCount: 3, totalAmount: '300.00', description: 'Heladera' })]),
    ).toEqual([{ status: 'NEW' }]);
    expect(matchStatementLines([line({ currency: 'USD' })], [charge({})])).toEqual([
      { status: 'NEW' },
    ]);
  });

  it('payment lines and credits are not charges', () => {
    expect(
      matchStatementLines(
        [line({ kind: 'PAYMENT' }), line({ credit: true })],
        [charge({})],
      ),
    ).toEqual([null, null]);
  });
});

describe('statementChecksum (control de suma)', () => {
  const lines: StatementLine[] = [
    line({ amount: '45200.00' }),
    line({ amount: '18000.00' }),
    line({ amount: '12.99', currency: 'USD' }),
    line({ date: null, amount: '1250.00', kind: 'ADJUSTMENT' }),
    line({ date: null, amount: '200.00', kind: 'ADJUSTMENT', credit: true }),
    line({ amount: '90000.00', kind: 'PAYMENT' }),
  ];

  it('charges plus adjustments give the bank total, per currency, within $ 1', () => {
    const result = statementChecksum(lines, [
      { currency: 'ARS', amount: '64250.50' },
      { currency: 'USD', amount: '12.99' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.byCurrency.map((c) => [c.currency, c.lines.toString(), c.ok])).toEqual([
      ['ARS', '64250.00', true],
      ['USD', '12.99', true],
    ]);
  });

  it('more than $ 1 of difference does not add up (a line may be missing)', () => {
    const result = statementChecksum(lines, [
      { currency: 'ARS', amount: '64251.01' },
      { currency: 'USD', amount: '12.99' },
    ]);
    expect(result.ok).toBe(false);
    expect(result.byCurrency[0].ok).toBe(false);
  });

  it('a currency with lines but no bank total does not add up', () => {
    expect(statementChecksum(lines, [{ currency: 'ARS', amount: '64250.00' }]).ok).toBe(false);
  });
});

describe('redactStatementText (privacidad)', () => {
  it('keeps the last 4 digits of the card and hides the holder and the address', () => {
    const text = [
      'VISA SIGNATURE 4509 9535 6623 3704',
      'Titular: JOSE PEREZ',
      'Domicilio: Av. Siempre Viva 742',
      'CUIT 20-12345678-9',
      '03/11 COTO 45.200,00',
    ].join('\n');
    expect(redactStatementText(text)).toBe(
      [
        'VISA SIGNATURE XXXX XXXX XXXX 3704',
        'Titular: [oculto]',
        'Domicilio: [oculto]',
        'CUIT [oculto]',
        '03/11 COTO 45.200,00',
      ].join('\n'),
    );
  });

  it('leaves amounts and short numbers alone', () => {
    expect(redactStatementText('Total a pagar $ 1.285.200,00 · cuota 3/6')).toBe(
      'Total a pagar $ 1.285.200,00 · cuota 3/6',
    );
  });
});
