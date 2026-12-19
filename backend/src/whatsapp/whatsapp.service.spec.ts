import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageParser } from './whatsapp-message.parser';

jest.mock('@whiskeysockets/baileys', () => ({
  normalizeMessageContent: (message: any) => message,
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
