import { LlmOrchestratorService } from './llm-orchestrator.service';

describe('LlmOrchestratorService.parseExpenseMessage installments', () => {
  const huaweiLlm = {
    isAvailable: jest.fn().mockReturnValue(true),
    chat: jest.fn(),
  } as any;
  let service: LlmOrchestratorService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LlmOrchestratorService(huaweiLlm);
  });

  it('returns installment fields from the LLM fallback', async () => {
    huaweiLlm.chat.mockResolvedValue({
      content: JSON.stringify({
        amount: 20000,
        currency: 'ARS',
        transactionType: 'expense',
        category: 'General',
        description: 'Zapatillas',
        merchantName: 'Tienda',
        paymentMethod: 'card',
        cardIdentifier: 'visa',
        transactionDate: '2026-11-03',
        installments: 6,
        installmentAmount: 20000,
        totalAmount: 120000,
        confidence: 0.95,
      }),
      tokensUsed: 100,
    });

    const parsed = await service.parseExpenseMessage(
      'zapatillas 120000 en 6 cuotas visa',
      ['General'],
      [{ bankName: 'Visa', lastFourDigits: '1234', tag: 'visa_dssr' }],
    );

    expect(parsed).toMatchObject({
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
    });

    const systemPrompt = huaweiLlm.chat.mock.calls[0][1][0].content;
    expect(systemPrompt).toContain('Installments:');
    expect(systemPrompt).toContain('"installments"');
    expect(systemPrompt).toContain('"totalAmount"');
  });

  it('computes the per-installment amount when the LLM only returns total and count', async () => {
    huaweiLlm.chat.mockResolvedValue({
      content: JSON.stringify({
        amount: 120000,
        currency: 'ARS',
        transactionType: 'expense',
        description: 'Zapatillas',
        paymentMethod: 'card',
        cardIdentifier: '1234',
        installments: 6,
        installmentAmount: null,
        totalAmount: 120000,
        confidence: 0.9,
      }),
      tokensUsed: 90,
    });

    const parsed = await service.parseExpenseMessage('zapatillas 120000 en 6 cuotas', [], []);

    expect(parsed).toMatchObject({
      amount: 20000,
      paymentMethod: 'card',
      installments: 6,
      installmentAmount: 20000,
      totalAmount: 120000,
    });
  });

  it('ignores installment fields on income transactions', async () => {
    huaweiLlm.chat.mockResolvedValue({
      content: JSON.stringify({
        amount: 120000,
        currency: 'ARS',
        transactionType: 'income',
        description: 'Depósito',
        paymentMethod: 'cash',
        installments: 6,
        installmentAmount: 20000,
        totalAmount: 120000,
        confidence: 0.9,
      }),
      tokensUsed: 80,
    });

    const parsed = await service.parseExpenseMessage('me depositaron 120000 en 6 cuotas', [], []);

    expect(parsed?.transactionType).toBe('income');
    expect(parsed?.amount).toBe(120000);
    expect(parsed?.installments).toBeUndefined();
    expect(parsed?.installmentAmount).toBeUndefined();
    expect(parsed?.totalAmount).toBeUndefined();
  });

  it.each(['transfer', 'debit', 'credit'])(
    'normalizes LLM payment method %p to cash',
    async (paymentMethod) => {
      huaweiLlm.chat.mockResolvedValue({
        content: JSON.stringify({
          amount: 16400,
          currency: 'ARS',
          transactionType: 'expense',
          description: 'Carnicería',
          paymentMethod,
          confidence: 0.95,
        }),
        tokensUsed: 80,
      });

      const parsed = await service.parseExpenseMessage('carniceria 16400', [], []);

      expect(parsed?.paymentMethod).toBe('cash');
    },
  );

  it.each(['transfer', 'debit', 'credit'])(
    'normalizes comprobante payment method %p to cash',
    async (paymentMethod) => {
      huaweiLlm.chat.mockResolvedValue({
        content: JSON.stringify({
          amount: 16400,
          currency: 'ARS',
          description: 'Carnicería',
          paymentMethod,
          confidence: 0.95,
        }),
        tokensUsed: 80,
      });

      const parsed = await service.parseComprobanteText('carniceria 16400', 'comprobante.pdf', [], []);

      expect(parsed?.paymentMethod).toBe('cash');
    },
  );
});
