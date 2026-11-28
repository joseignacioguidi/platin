import { describe, expect, it } from 'vitest';
import {
  applyHoldingsMapping,
  headersFingerprint,
  type HoldingsMapping,
  parseCurrency,
  parseLocalNumber,
} from './holdings-import';

describe('parseLocalNumber', () => {
  it('reads both formats', () => {
    expect(parseLocalNumber('1.234,56', 'COMMA_DECIMAL')).toBe('1234.56');
    expect(parseLocalNumber('1,234.56', 'DOT_DECIMAL')).toBe('1234.56');
    expect(parseLocalNumber('1.234.567', 'COMMA_DECIMAL')).toBe('1234567');
    expect(parseLocalNumber('60', 'DOT_DECIMAL')).toBe('60');
  });

  it('removes symbols and reads negatives', () => {
    expect(parseLocalNumber('$ 1.625.000,00', 'COMMA_DECIMAL')).toBe('1625000.00');
    expect(parseLocalNumber('US$ 496,10', 'COMMA_DECIMAL')).toBe('496.10');
    expect(parseLocalNumber('(12,5)', 'COMMA_DECIMAL')).toBe('-12.5');
    expect(parseLocalNumber('-3,2 %', 'COMMA_DECIMAL')).toBe('-3.2');
  });

  it('anything else is not a number', () => {
    expect(parseLocalNumber('', 'COMMA_DECIMAL')).toBeNull();
    expect(parseLocalNumber('AL30', 'COMMA_DECIMAL')).toBeNull();
    expect(parseLocalNumber('1,2,3', 'COMMA_DECIMAL')).toBeNull();
  });
});

describe('parseCurrency', () => {
  it('pesos and dollars (MEP and cable are dollars)', () => {
    expect(parseCurrency('$')).toBe('ARS');
    expect(parseCurrency('Pesos')).toBe('ARS');
    expect(parseCurrency('USD')).toBe('USD');
    expect(parseCurrency('Dólar MEP')).toBe('USD');
    expect(parseCurrency('U$S')).toBe('USD');
    expect(parseCurrency('EUR')).toBeNull();
    expect(parseCurrency(null)).toBeNull();
  });
});

describe('headersFingerprint', () => {
  it('ignores case, accents and spaces, but not the order', () => {
    const a = headersFingerprint(['Especie', 'Cantidad', 'Precio', 'Valuación']);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(headersFingerprint(['  ESPECIE', 'cantidad ', 'Precio', 'valuacion'])).toBe(a);
    expect(headersFingerprint(['Cantidad', 'Especie', 'Precio', 'Valuación'])).not.toBe(a);
  });
});

describe('applyHoldingsMapping (IMP-06)', () => {
  const rows = [
    ['Tenencia al 28/11/2026', '', '', '', ''],
    ['Especie', 'Descripción', 'Cantidad', 'Precio', 'Moneda'],
    ['AL30', 'Bono Rep. Argentina 2030', '1.000', '49,61', 'USD'],
    ['spy', 'CEDEAR SPDR S&P 500', '60', '21.420,00', '$'],
    ['', '', '', '', ''],
    ['Subtotal Bonos', '', '', '', ''],
    ['GGAL', 'Grupo Galicia', '0', '7.100,00', '$'],
    ['Total', '', '', '1.285.200,00', ''],
  ];
  const mapping: HoldingsMapping = {
    fileType: 'HOLDINGS',
    headerRow: 1,
    columns: {
      ticker: 'Especie',
      description: 'descripcion',
      type: null,
      quantity: 'Cantidad',
      price: 'Precio',
      value: null,
      currency: 'Moneda',
      cost: null,
    },
    numberFormat: 'COMMA_DECIMAL',
  };

  it('reads each instrument and skips totals and zero quantities', () => {
    const { holdings, skipped } = applyHoldingsMapping(rows, mapping);
    expect(holdings).toEqual([
      {
        row: 2,
        ticker: 'AL30',
        description: 'Bono Rep. Argentina 2030',
        type: null,
        quantity: '1000',
        price: '49.61',
        value: null,
        currency: 'USD',
        cost: null,
      },
      {
        row: 3,
        ticker: 'SPY',
        description: 'CEDEAR SPDR S&P 500',
        type: null,
        quantity: '60',
        price: '21420.00',
        value: null,
        currency: 'ARS',
        cost: null,
      },
    ]);
    // Subtotal, the zero quantity and the total (empty rows are not counted).
    expect(skipped).toBe(3);
  });

  it('with the dot as decimal separator', () => {
    const dotted = [
      ['Ticker', 'Qty', 'Price'],
      ['AAPL', '1,500.5', '230.10'],
    ];
    const { holdings } = applyHoldingsMapping(dotted, {
      ...mapping,
      headerRow: 0,
      columns: { ...mapping.columns, ticker: 'Ticker', description: null, quantity: 'Qty', price: 'Price', currency: null },
      numberFormat: 'DOT_DECIMAL',
    });
    expect(holdings.map((h) => [h.ticker, h.quantity, h.price])).toEqual([['AAPL', '1500.5', '230.10']]);
  });
});
