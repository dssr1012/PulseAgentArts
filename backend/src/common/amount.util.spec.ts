import { extractLastAmount, parseAmount } from './amount.util';

describe('parseAmount', () => {
  it.each([
    ['1931508.44', 1931508.44],
    ['1.931.508,44', 1931508.44],
    ['1,931,508.44', 1931508.44],
    ['1.931.508', 1931508],
    ['193.150', 193150],
    ['50000', 50000],
    ['50.000', 50000],
    ['50,000', 50000],
    ['0,50', 0.5],
    ['0.50', 0.5],
    ['$ 1.931.508,44', 1931508.44],
  ])('parses %s as %s', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });

  it('returns null for text without a number', () => {
    expect(parseAmount('sin monto')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount(null)).toBeNull();
  });
});

describe('extractLastAmount', () => {
  it('extracts the last amount from a card payment message', () => {
    expect(extractLastAmount('Pago icbc_dssr 1931508.44')).toBe(1931508.44);
    expect(extractLastAmount('Pago bbva_fer 1.931.508,44')).toBe(1931508.44);
    expect(extractLastAmount('pago tarjeta visa 50000')).toBe(50000);
  });

  it('returns null when the message has no number', () => {
    expect(extractLastAmount('pago tarjeta visa')).toBeNull();
  });
});
