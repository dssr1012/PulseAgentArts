import { normalizePaymentMethod } from './payment-method.util';

describe('normalizePaymentMethod', () => {
  it.each([
    ['card', 'card'],
    ['cash', 'cash'],
    ['transfer', 'cash'],
    ['debit', 'cash'],
    ['credit', 'cash'],
    ['', 'cash'],
    [undefined, 'cash'],
    [null, 'cash'],
    [123, 'cash'],
  ])('normalizes %p to %p', (value, expected) => {
    expect(normalizePaymentMethod(value)).toBe(expected);
  });
});
