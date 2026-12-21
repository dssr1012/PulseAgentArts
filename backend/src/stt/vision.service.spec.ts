import { VisionService } from './vision.service';

describe('VisionService payment method normalization', () => {
  let service: any;
  let fetchMock: jest.Mock;
  const originalFetch = (global as any).fetch;

  const makeService = () => {
    const instance: any = Object.create(VisionService.prototype);
    instance.apiKey = 'test-key';
    instance.model = 'test-model';
    instance.apiUrl = 'https://vision.test/chat';
    instance.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
    return instance;
  };

  const mockVisionResponse = (paymentMethod: unknown) => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                amount: 16400,
                currency: 'ARS',
                category: 'Alimentación',
                description: 'Carnicería',
                merchantName: 'Carnicería',
                paymentMethod,
                cardIdentifier: '',
                transactionDate: '2026-12-19',
                isBankTransfer: false,
                confidence: 0.95,
              }),
            },
          },
        ],
      }),
    });
  };

  beforeEach(() => {
    service = makeService();
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  afterAll(() => {
    (global as any).fetch = originalFetch;
  });

  it.each(['transfer', 'debit', 'credit'])(
    'stores vision payment method %p as cash',
    async (paymentMethod) => {
      mockVisionResponse(paymentMethod);

      const parsed = await service.extractExpense(
        Buffer.from('image'),
        'image/jpeg',
        ['Alimentación'],
        [],
      );

      expect(parsed?.paymentMethod).toBe('cash');
    },
  );

  it('keeps card as card', async () => {
    mockVisionResponse('card');

    const parsed = await service.extractExpense(
      Buffer.from('image'),
      'image/jpeg',
      ['Alimentación'],
      [],
    );

    expect(parsed?.paymentMethod).toBe('card');
  });

  it('asks the model for exactly card or cash', async () => {
    mockVisionResponse('cash');

    await service.extractExpense(Buffer.from('image'), 'image/jpeg', ['Alimentación'], []);

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = requestBody.messages[0].content;
    expect(systemPrompt).toContain('PaymentMethod: must be exactly "card" or "cash"');
    expect(systemPrompt).toContain('must NOT use "transfer"');
  });
});
