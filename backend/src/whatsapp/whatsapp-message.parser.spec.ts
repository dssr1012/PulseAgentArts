import { WhatsappMessageParser } from './whatsapp-message.parser';

describe('WhatsappMessageParser installment purchases', () => {
  const parser = new WhatsappMessageParser();

  it.each([
    ['zapatillas 120000 en 6 cuotas visa', 'visa'],
    ['zapatillas 120.000 en 6 cuotas con la visa', 'visa'],
    ['zapatillas 120000 en 6 cuotas con tarjeta visa', 'visa'],
  ])('parses total + installments: %s', (message, cardIdentifier) => {
    expect(parser.parse(message)).toMatchObject({
      amount: 20000,
      installments: 6,
      installmentAmount: 20000,
      totalAmount: 120000,
      paymentMethod: 'card',
      cardIdentifier,
      description: 'Zapatillas',
      transactionType: 'expense',
    });
  });

  it.each([
    ['zapatillas 6 cuotas de 20000 visa', 'visa'],
    ['zapatillas en 6 cuotas de $20.000 con la visa', 'visa'],
  ])('parses per-installment amount + count: %s', (message, cardIdentifier) => {
    expect(parser.parse(message)).toMatchObject({
      amount: 20000,
      installments: 6,
      installmentAmount: 20000,
      totalAmount: 120000,
      paymentMethod: 'card',
      cardIdentifier,
      description: 'Zapatillas',
      transactionType: 'expense',
    });
  });

  it.each([
    'zapatillas ciento veinte mil en seis cuotas con la visa',
    'zapatillas seis cuotas de veinte mil con la visa',
    'zapatillas 120 mil en 6 cuotas con tarjeta visa',
  ])('parses spoken numbers in installments: %s', (message) => {
    expect(parser.parse(message)).toMatchObject({
      installments: 6,
      paymentMethod: 'card',
      cardIdentifier: 'visa',
      description: 'Zapatillas',
      transactionType: 'expense',
    });
  });

  it('parses spoken amount in words with a three-installment plan', () => {
    const parsed = parser.parse('zapatillas ciento veinte mil en tres cuotas con la visa');
    expect(parsed).toMatchObject({
      amount: 40000,
      installments: 3,
      installmentAmount: 40000,
      totalAmount: 120000,
      cardIdentifier: 'visa',
      description: 'Zapatillas',
    });
  });

  it('extracts last four digits and bank/tag card identifiers', () => {
    expect(
      parser.parse('zapatillas 120000 en 6 cuotas con la visa 1234'),
    ).toMatchObject({
      installments: 6,
      cardIdentifier: '1234',
      description: 'Zapatillas',
    });
    expect(
      parser.parse('zapatillas 120000 en 6 cuotas con la tarjeta icbc_dssr'),
    ).toMatchObject({
      installments: 6,
      cardIdentifier: 'icbc_dssr',
      description: 'Zapatillas',
    });
    expect(
      parser.parse('zapatillas 120000 en 6 cuotas con la visa terminada en 1234'),
    ).toMatchObject({
      installments: 6,
      cardIdentifier: '1234',
      description: 'Zapatillas',
    });
    expect(
      parser.parse('zapatillas 120000 en 6 cuotas con la tarjeta del banco icbc'),
    ).toMatchObject({
      installments: 6,
      cardIdentifier: 'icbc',
      description: 'Zapatillas',
    });
    expect(
      parser.parse('zapatillas 120000 en 6 cuotas con el banco ICBC'),
    ).toMatchObject({
      installments: 6,
      cardIdentifier: 'ICBC',
      description: 'Zapatillas',
    });
  });

  it('keeps category, merchant and date metadata on installment purchases', () => {
    const parsed = parser.parse(
      'zapatillas 120000 en 6 cuotas visa categoria: Transporte negocio: Tienda fecha: 2026-11-03',
    );
    expect(parsed).toMatchObject({
      installments: 6,
      installmentAmount: 20000,
      totalAmount: 120000,
      categoryName: 'Transporte',
      merchantName: 'Tienda',
      transactionDate: '2026-11-03T00:00:00.000Z',
      description: 'Zapatillas',
    });
  });

  it('leaves normal expenses without cuotas unchanged', () => {
    const parsed = parser.parse('gaste 15000 en supermercado');
    expect(parsed).toMatchObject({
      amount: 15000,
      paymentMethod: 'cash',
      transactionType: 'expense',
    });
    expect(parsed?.installments).toBeUndefined();
    expect(parsed?.installmentAmount).toBeUndefined();
    expect(parsed?.totalAmount).toBeUndefined();
  });

  it('does not create installment fields for card expenses without cuotas', () => {
    const parsed = parser.parse('gaste 15000 en supermercado con la visa');
    expect(parsed).toMatchObject({
      amount: 15000,
      paymentMethod: 'card',
      transactionType: 'expense',
    });
    expect(parsed?.installments).toBeUndefined();
  });

  it('returns null for unclear installment phrasing so the LLM fallback can parse it', () => {
    expect(parser.parse('zapatillas en cuotas visa')).toBeNull();
  });
});
