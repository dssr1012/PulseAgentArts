import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageParser } from './whatsapp-message.parser';

jest.mock('@whiskeysockets/baileys', () => ({
  normalizeMessageContent: (message: any) => message,
  downloadMediaMessage: jest.fn().mockResolvedValue(Buffer.from('image')),
}));

describe('WhatsappService category resolution', () => {
  let service: WhatsappService;
  let prisma: any;
  let suggestions: any;
  let parser: any;

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      category: { findFirst: jest.fn() },
    };
    suggestions = {
      suggestCategory: jest.fn().mockResolvedValue(null),
    };
    parser = {
      suggestCategory: jest.fn().mockReturnValue(null),
      extractExplicitCategory: jest.fn().mockReturnValue(undefined),
    };

    service = Object.create(WhatsappService.prototype);
    (service as any).prisma = prisma;
    (service as any).categorySuggestionService = suggestions;
    (service as any).messageParser = parser;
    (service as any).logger = {
      warn: jest.fn(),
      log: jest.fn(),
      error: jest.fn(),
    };
  });

  const resolveCategory = (
    keywordText: string,
    descriptor: { merchantName?: string; description?: string },
    options?: { explicitCategory?: string; fallbackCategory?: string },
  ) =>
    (service as any).resolveCategory(
      'user-1',
      'circle-1',
      keywordText,
      descriptor,
      options,
    );

  it('uses a learned rule for photos from the parsed merchant and description', async () => {
    const descriptor = {
      merchantName: 'MERPAGO*EBANXA',
      description: 'Pago a MERPAGO*EBANXA',
    };
    suggestions.suggestCategory.mockResolvedValue({
      categoryId: 'cat-transport',
      source: 'rule',
    });
    prisma.category.findFirst.mockResolvedValue({ id: 'cat-transport' });

    await expect(
      resolveCategory('', descriptor, { fallbackCategory: 'Servicios' }),
    ).resolves.toBe('cat-transport');

    expect(suggestions.suggestCategory).toHaveBeenCalledWith(
      'circle-1',
      descriptor,
    );
    expect(prisma.category.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.category.findFirst).toHaveBeenCalledWith({
      where: { id: 'cat-transport', groupId: 'circle-1' },
    });
  });

  it('falls back to the automatic vision/LLM category when nothing was learned', async () => {
    const descriptor = { merchantName: 'MERPAGO*EBANXA' };
    prisma.category.findFirst.mockResolvedValue({ id: 'cat-services' });

    await expect(
      resolveCategory('', descriptor, { fallbackCategory: 'Servicios' }),
    ).resolves.toBe('cat-services');

    expect(suggestions.suggestCategory).toHaveBeenCalledWith(
      'circle-1',
      descriptor,
    );
    expect(prisma.category.findFirst).toHaveBeenCalledWith({
      where: {
        groupId: 'circle-1',
        name: { equals: 'Servicios', mode: 'insensitive' },
      },
    });
  });

  it('lets an explicit user category override a learned rule', async () => {
    prisma.category.findFirst.mockResolvedValue({ id: 'cat-health' });

    await expect(
      resolveCategory(
        'cat: Salud',
        { description: 'Farmacia' },
        { explicitCategory: 'Salud', fallbackCategory: 'Servicios' },
      ),
    ).resolves.toBe('cat-health');

    expect(suggestions.suggestCategory).not.toHaveBeenCalled();
    expect(prisma.category.findFirst).toHaveBeenCalledWith({
      where: {
        groupId: 'circle-1',
        name: { equals: 'Salud', mode: 'insensitive' },
      },
    });
  });

  it('keeps the user WhatsApp default category ahead of learned rules', async () => {
    prisma.user.findUnique.mockResolvedValue({
      whatsappDefaultCategoryId: 'cat-default',
    });
    prisma.category.findFirst.mockResolvedValue({ id: 'cat-default' });

    await expect(
      resolveCategory('', { merchantName: 'MERPAGO*EBANXA' }),
    ).resolves.toBe('cat-default');

    expect(suggestions.suggestCategory).not.toHaveBeenCalled();
    expect(prisma.category.findFirst).toHaveBeenCalledWith({
      where: { id: 'cat-default', groupId: 'circle-1' },
    });
  });
});

describe('WhatsappService card payment amounts', () => {
  let service: WhatsappService;
  let prisma: any;
  let cardPaymentService: any;

  const card = {
    id: 'card-1',
    tag: 'icbc_dssr',
    bankName: 'ICBC',
    lastFourDigits: '8916',
    cardMode: 'credit',
  };

  beforeEach(() => {
    prisma = {
      creditCard: { findMany: jest.fn().mockResolvedValue([card]) },
    };
    cardPaymentService = { createPayment: jest.fn().mockResolvedValue({}) };

    service = Object.create(WhatsappService.prototype);
    (service as any).prisma = prisma;
    (service as any).cardPaymentService = cardPaymentService;
    (service as any).logger = {
      warn: jest.fn(),
      log: jest.fn(),
      error: jest.fn(),
    };
  });

  it.each([
    ['Pago icbc_dssr 1931508.44', 1931508.44],
    ['Pago icbc_dssr 1.931.508,44', 1931508.44],
    ['Pago icbc_dssr 4128957.45', 4128957.45],
    ['pago tarjeta icbc_dssr 50000', 50000],
    ['pagué la tarjeta visa 50000', 50000],
  ])('parses %s as %s', async (message, expected) => {
    await (service as any).tryHandleCardPayment('user-1', 'circle-1', message);

    expect(cardPaymentService.createPayment).toHaveBeenCalledWith(
      'user-1',
      'circle-1',
      'card-1',
      expect.objectContaining({ amount: expected, currency: 'ARS' }),
      'whatsapp',
    );
  });
});

describe('WhatsappService installment purchases', () => {
  let service: WhatsappService;
  let prisma: any;
  let tx: any;
  let sendMessage: jest.Mock;

  const visaCard = {
    id: 'card-1',
    tag: 'visa_dssr',
    bankName: 'Visa',
    cardType: 'Visa',
    lastFourDigits: '1234',
    cardMode: 'credit',
  };
  const mastercard = {
    id: 'card-2',
    tag: 'master_icbc',
    bankName: 'ICBC',
    cardType: 'Mastercard',
    lastFourDigits: '5678',
    cardMode: 'credit',
  };

  const baseParsed = {
    amount: 20000,
    description: 'Zapatillas',
    currency: 'ARS',
    paymentMethod: 'card',
    cardIdentifier: 'visa',
    transactionType: 'expense',
    transactionDate: '2026-11-03T00:00:00.000Z',
    installments: 6,
    installmentAmount: 20000,
    totalAmount: 120000,
  };

  beforeEach(() => {
    tx = {
      recurringTransaction: {
        create: jest.fn().mockResolvedValue({ id: 'recurring-1' }),
      },
      transaction: {
        create: jest.fn().mockResolvedValue({ id: 'tx-1' }),
      },
    };
    prisma = {
      creditCard: {
        findMany: jest.fn().mockResolvedValue([visaCard]),
      },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    sendMessage = jest.fn().mockResolvedValue({});
    service = Object.create(WhatsappService.prototype);
    (service as any).prisma = prisma;
    (service as any).logger = {
      warn: jest.fn(),
      log: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
    (service as any).sessions = new Map([
      ['user-1', { status: 'connected', sock: { sendMessage } }],
    ]);
  });

  it('creates the recurring plan, first installment and reply', async () => {
    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: baseParsed,
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(true);
    expect(result.reply).toBe(
      'Compra en cuotas cargada: "Zapatillas" — 6 cuotas de $20.000 (total $120.000) con Visa •••• 1234. Cuota 1/6 pendiente de confirmación; las 5 restantes quedan programadas mensuales.',
    );

    expect(prisma.creditCard.findMany).toHaveBeenCalledWith({
      where: { groupId: 'circle-1', cardMode: 'credit' },
      select: { id: true, bankName: true, cardType: true, lastFourDigits: true, tag: true },
    });

    expect(tx.recurringTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        groupId: 'circle-1',
        userId: 'user-1',
        type: 'expense',
        description: 'Zapatillas',
        merchantName: null,
        amount: 20000,
        originalAmount: 120000,
        totalInstallments: 6,
        currentInstallment: 1,
        frequency: 'monthly',
        interval: 1,
        dayOfMonth: 3,
        startDate: new Date('2026-11-03T00:00:00.000Z'),
        lastExecutionDate: new Date('2026-11-03T00:00:00.000Z'),
        nextExecutionDate: new Date('2026-12-03T00:00:00.000Z'),
        isActive: true,
        paymentMethod: 'card',
        cardId: 'card-1',
        categoryId: 'cat-1',
        currency: 'ARS',
      }),
    });

    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        groupId: 'circle-1',
        userId: 'user-1',
        type: 'expense',
        amount: 20000,
        currency: 'ARS',
        categoryId: 'cat-1',
        description: 'Zapatillas',
        source: 'whatsapp',
        confirmationStatus: 'pending_confirmation',
        transactionDate: new Date('2026-11-03T00:00:00.000Z'),
        paymentMethod: 'card',
        cardId: 'card-1',
        recurringTransactionId: 'recurring-1',
        installmentNumber: 1,
      }),
    });
  });

  it('uses the only credit card when no card is mentioned', async () => {
    const { cardIdentifier, ...withoutCard } = baseParsed;
    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: { ...withoutCard, cardIdentifier: undefined },
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(true);
    expect(tx.recurringTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cardId: 'card-1', paymentMethod: 'card' }),
    });
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cardId: 'card-1', paymentMethod: 'card' }),
    });
  });

  it('asks which card to use without creating anything when several cards match', async () => {
    prisma.creditCard.findMany.mockResolvedValue([visaCard, mastercard]);

    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: { ...baseParsed, cardIdentifier: undefined },
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(false);
    expect(result.reply).toContain('varias tarjetas de crédito');
    expect(result.reply).toContain('Visa •••• 1234');
    expect(result.reply).toContain('ICBC •••• 5678');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.recurringTransaction.create).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it('asks which card to use as well when the mentioned brand matches several cards', async () => {
    prisma.creditCard.findMany.mockResolvedValue([
      visaCard,
      { ...mastercard, id: 'card-3', bankName: 'Galicia', cardType: 'Visa', tag: 'galicia_visa', lastFourDigits: '9999' },
    ]);

    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: baseParsed,
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(false);
    expect(result.reply).toContain('coinciden con "visa"');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reports a mentioned card that does not exist and creates nothing', async () => {
    prisma.creditCard.findMany.mockResolvedValue([visaCard]);

    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: { ...baseParsed, cardIdentifier: 'amex' },
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(false);
    expect(result.reply).toContain('No encontré la tarjeta "amex"');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.recurringTransaction.create).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it('creates an inactive single-installment plan and omits remaining installments in the reply', async () => {
    const result = await (service as any).handleInstallmentPurchase({
      userId: 'user-1',
      circleId: 'circle-1',
      parsed: {
        ...baseParsed,
        amount: 120000,
        installments: 1,
        installmentAmount: 120000,
        totalAmount: 120000,
      },
      categoryId: 'cat-1',
      description: 'Zapatillas',
    });

    expect(result.created).toBe(true);
    expect(result.reply).toBe(
      'Compra en cuotas cargada: "Zapatillas" — 1 cuota de $120.000 (total $120.000) con Visa •••• 1234. Cuota 1/1 pendiente de confirmación.',
    );
    expect(result.reply).not.toContain('restante');
    expect(tx.recurringTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        totalInstallments: 1,
        currentInstallment: 1,
        originalAmount: 120000,
        amount: 120000,
        nextExecutionDate: null,
        isActive: false,
      }),
    });
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: 120000,
        recurringTransactionId: 'recurring-1',
        installmentNumber: 1,
      }),
    });
  });

  it('matches tag, bank and last four digits when resolving the card', async () => {
    prisma.creditCard.findMany.mockResolvedValue([visaCard, mastercard]);

    for (const identifier of ['master_icbc', 'ICBC', '5678']) {
      const result = await (service as any).handleInstallmentPurchase({
        userId: 'user-1',
        circleId: 'circle-1',
        parsed: { ...baseParsed, cardIdentifier: identifier },
        categoryId: 'cat-1',
        description: 'Zapatillas',
      });
      expect(result.created).toBe(true);
    }
    expect(tx.recurringTransaction.create).toHaveBeenCalledTimes(3);
    expect(tx.recurringTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cardId: 'card-2' }),
    });
  });

  it('uses the LLM fallback for unclear installment text and still creates the plan', async () => {
    prisma.whatsappGroup = { findMany: jest.fn().mockResolvedValue([{ groupJid: 'group-1', groupName: 'Gastos' }]) };
    prisma.user = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'user-1',
        circleMemberships: [{ groupId: 'circle-1' }],
      }),
    };
    prisma.category = {
      findFirst: jest.fn().mockResolvedValue({ id: 'cat-1' }),
      findMany: jest.fn().mockResolvedValue([{ name: 'General' }]),
    };
    const llmOrchestrator = {
      parseExpenseMessage: jest.fn().mockResolvedValue({
        amount: 20000,
        currency: 'ARS',
        transactionType: 'expense',
        description: 'Zapatillas',
        paymentMethod: 'card',
        cardIdentifier: 'visa',
        installments: 6,
        installmentAmount: 20000,
        totalAmount: 120000,
        confidence: 0.95,
      }),
    };
    (service as any).messageParser = new WhatsappMessageParser();
    (service as any).resolveCategory = jest.fn().mockResolvedValue('cat-1');
    (service as any).llmOrchestrator = llmOrchestrator;

    await (service as any).handleMessage('user-1', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: 'group-1', fromMe: false },
          message: { conversation: 'zapatillas en cuotas visa' },
        },
      ],
    });

    expect(llmOrchestrator.parseExpenseMessage).toHaveBeenCalledWith(
      'zapatillas en cuotas visa',
      ['General'],
      [expect.objectContaining({ bankName: 'Visa', lastFourDigits: '1234', tag: 'visa_dssr' })],
    );
    expect(tx.recurringTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: 20000,
        totalInstallments: 6,
        originalAmount: 120000,
        paymentMethod: 'card',
        cardId: 'card-1',
      }),
    });
    expect(tx.transaction.create).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith('group-1', {
      text: expect.stringContaining('6 cuotas de $20.000 (total $120.000)'),
    });
  });

  it('routes installment text messages through the WhatsApp handler and replies', async () => {
    prisma.whatsappGroup = { findMany: jest.fn().mockResolvedValue([{ groupJid: 'group-1', groupName: 'Gastos' }]) };
    prisma.user = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'user-1',
        circleMemberships: [{ groupId: 'circle-1' }],
      }),
    };
    prisma.category = { findFirst: jest.fn().mockResolvedValue({ id: 'cat-1' }) };
    (service as any).messageParser = new WhatsappMessageParser();
    (service as any).resolveCategory = jest.fn().mockResolvedValue('cat-1');

    await (service as any).handleMessage('user-1', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: 'group-1', fromMe: false },
          message: { conversation: 'zapatillas 120000 en 6 cuotas visa' },
        },
      ],
    });

    expect(sendMessage).toHaveBeenCalledWith('group-1', {
      text: 'Compra en cuotas cargada: "Zapatillas" — 6 cuotas de $20.000 (total $120.000) con Visa •••• 1234. Cuota 1/6 pendiente de confirmación; las 5 restantes quedan programadas mensuales.',
    });
    expect(tx.recurringTransaction.create).toHaveBeenCalledTimes(1);
    expect(tx.transaction.create).toHaveBeenCalledTimes(1);
  });
});

describe('WhatsappService vision payment method normalization', () => {
  let service: WhatsappService;
  let prisma: any;
  let transactionService: any;
  let sendMessage: jest.Mock;

  const visionResult = (paymentMethod: unknown) => ({
    amount: 16400,
    currency: 'ARS',
    category: 'Alimentación',
    description: 'Carnicería',
    merchantName: 'Carnicería',
    paymentMethod,
    transactionDate: '2026-12-19T00:00:00.000Z',
    transactionType: 'expense',
    confidence: 0.95,
  });

  const sendImage = () =>
    (service as any).handleMessage('user-1', {
      type: 'notify',
      messages: [
        {
          key: { remoteJid: 'group-1', fromMe: false },
          message: { imageMessage: { mimetype: 'image/jpeg', caption: '' } },
        },
      ],
    });

  beforeEach(() => {
    prisma = {
      whatsappGroup: {
        findMany: jest.fn().mockResolvedValue([{ groupJid: 'group-1', groupName: 'Gastos' }]),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          circleMemberships: [{ groupId: 'circle-1' }],
        }),
      },
      category: { findMany: jest.fn().mockResolvedValue([{ name: 'Alimentación' }]) },
      creditCard: { findMany: jest.fn().mockResolvedValue([]) },
    };
    sendMessage = jest.fn().mockResolvedValue({});
    transactionService = { createExpense: jest.fn().mockResolvedValue({ id: 'tx-1' }) };

    service = Object.create(WhatsappService.prototype);
    (service as any).prisma = prisma;
    (service as any).logger = {
      warn: jest.fn(),
      log: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
    (service as any).sessions = new Map([
      ['user-1', { status: 'connected', sock: { sendMessage } }],
    ]);
    (service as any).transactionService = transactionService;
    (service as any).visionService = { extractExpense: jest.fn() };
    (service as any).messageParser = new WhatsappMessageParser();
    (service as any).resolveCategory = jest.fn().mockResolvedValue('cat-1');
  });

  it.each(['transfer', 'debit', 'credit'])(
    'persists vision payment method %p as cash without throwing',
    async (paymentMethod) => {
      (service as any).visionService.extractExpense.mockResolvedValue(visionResult(paymentMethod));

      await expect(sendImage()).resolves.toBeUndefined();

      expect(transactionService.createExpense).toHaveBeenCalledTimes(1);
      expect(transactionService.createExpense).toHaveBeenCalledWith(
        'user-1',
        'circle-1',
        expect.objectContaining({ amount: 16400, paymentMethod: 'cash' }),
      );
      expect(sendMessage).toHaveBeenCalledWith('group-1', {
        text: expect.stringContaining('Gasto cargado'),
      });
    },
  );

  it('persists vision card as card', async () => {
    prisma.creditCard.findMany.mockResolvedValue([{ id: 'card-1' }]);
    (service as any).visionService.extractExpense.mockResolvedValue(visionResult('card'));

    await expect(sendImage()).resolves.toBeUndefined();

    expect(transactionService.createExpense).toHaveBeenCalledWith(
      'user-1',
      'circle-1',
      expect.objectContaining({ paymentMethod: 'card', cardId: 'card-1' }),
    );
  });
});

describe('WhatsappMessageParser.extractExplicitCategory', () => {
  const parser = new WhatsappMessageParser();

  it('only extracts a category when the user wrote the category key', () => {
    expect(parser.extractExplicitCategory('categoria: Transporte')).toBe(
      'Transporte',
    );
    expect(
      parser.extractExplicitCategory('cat: Salud negocio: Farmacia'),
    ).toBe('Salud');
    expect(parser.extractExplicitCategory('pague 5000 de uber')).toBeUndefined();
    expect(parser.extractExplicitCategory('   ')).toBeUndefined();
  });
});
