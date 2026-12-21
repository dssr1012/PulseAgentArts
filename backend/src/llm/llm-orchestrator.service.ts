import { Injectable, Logger } from '@nestjs/common';
import { HuaweiCloudLlmService } from './huawei-cloud-llm.service';
import {
  LlmRequest,
  LlmResponse,
  LlmMessage,
  MODEL_ROUTING,
  ParsedExpenseFromLlm,
} from './llm.interface';
import { normalizePaymentMethod } from '../common/payment-method.util';

@Injectable()
export class LlmOrchestratorService {
  private readonly logger = new Logger(LlmOrchestratorService.name);

  constructor(private huaweiLlm: HuaweiCloudLlmService) {}

  async execute(request: LlmRequest): Promise<LlmResponse> {
    const modelConfig = MODEL_ROUTING[request.task];
    const startTime = Date.now();

    const { content, tokensUsed } = await this.huaweiLlm.chat(
      modelConfig,
      request.messages,
      { responseFormat: request.responseFormat },
    );

    const latencyMs = Date.now() - startTime;

    return {
      content,
      model: modelConfig.modelId,
      tokensUsed,
      latencyMs,
    };
  }

  /**
   * Parse a WhatsApp message into a structured expense using LLM.
   * Used as fallback when the regex parser can't handle the message.
   */
  async parseExpenseMessage(
    text: string,
    availableCategories: string[],
    availableCards: Array<{ tag?: string; lastFourDigits: string; bankName: string }>,
  ): Promise<ParsedExpenseFromLlm | null> {
    if (!this.huaweiLlm.isAvailable()) {
      this.logger.warn('LLM not available, skipping expense parsing');
      return null;
    }

    const systemPrompt = `You are a financial transaction parser for an Argentine personal-finance tracker. Extract the transaction from the user's message and return it as JSON. Decide the money-flow direction.

Rules:
- TransactionType: "income" when the message says the user RECEIVED or DEPOSITED money INTO their account (e.g. "deposité", "depósito", "ingreso", "me depositaron", "me transfirieron", "me pagaron", "cobré", "acreditación", "sueldo acreditado"). Otherwise "expense" (a purchase, payment, bill, or money sent out).
- Amount: extract the numerical amount. Handle comma as decimal separator and dots as thousands. If the amount is written in words (e.g. "cincuenta mil", "veinte mil"), convert it to a number.
- Currency: ARS (default), USD (if mentions dollars/usd), EUR (if mentions euros)
- Category: match to one of these exact category names: ${availableCategories.join(', ')}
- Description: a brief description of the transaction (what was spent, or the source of the income)
- MerchantName: the store/business name if mentioned
- PaymentMethod: must be exactly "card" or "cash". Use "card" if mentions tarjeta/credito/debito/visa/mastercard/amex; otherwise "cash". Never return values such as "transfer", "debit" or "credit".
- CardIdentifier: the card's last 4 digits, tag name, bank name, or card brand if mentioned
- TransactionDate: date only in YYYY-MM-DD format (no time, no timezone) if a date is mentioned (source usually DD/MM or DD/MM/YYYY), null if not
- Installments: If this is an EXPENSE purchase paid in installments ("cuotas", e.g. "en 6 cuotas", "seis cuotas", "6 cuotas de 20000"), set installments to the number of installments (integer). Set installmentAmount to the amount of each installment and totalAmount to the total purchase amount. If the message gives the total and count (e.g. "120000 en 6 cuotas"), compute installmentAmount = total / installments. If it gives per-installment amount and count (e.g. "6 cuotas de 20000"), compute totalAmount = installmentAmount * installments. For installment purchases set amount = installmentAmount and paymentMethod = "card". Otherwise set installments, installmentAmount and totalAmount to null.
- IMPORTANT: Do NOT set installments when the message has no "cuotas", when it is income, or when it is a card statement payment such as "pagué la tarjeta visa 50000".
- Confidence: 0-1 how confident you are in the parsing

Return ONLY valid JSON, no markdown:
{"amount": 0, "currency": "ARS", "transactionType": "expense", "category": "", "description": "", "merchantName": "", "paymentMethod": "cash", "cardIdentifier": "", "transactionDate": null, "installments": null, "installmentAmount": null, "totalAmount": null, "confidence": 0.9}`;

    const userPrompt = `Available cards: ${JSON.stringify(availableCards)}\n\nMessage to parse: "${text}"`;

    try {
      const response = await this.execute({
        task: 'expense_parsing_simple',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        responseFormat: 'json',
      });

      const parsed = JSON.parse(response.content);
      const transactionType = parsed.transactionType === 'income' ? 'income' : 'expense';
      const installmentData = this.normalizeLlmInstallments(parsed, transactionType);
      return {
        amount: installmentData?.installmentAmount ?? this.parseLlmAmount(parsed.amount),
        currency: parsed.currency || 'ARS',
        category: parsed.category || undefined,
        description: parsed.description || undefined,
        merchantName: parsed.merchantName || undefined,
        paymentMethod: installmentData ? 'card' : normalizePaymentMethod(parsed.paymentMethod),
        cardIdentifier: parsed.cardIdentifier || undefined,
        transactionDate: this.normalizeDate(parsed.transactionDate),
        transactionType,
        installments: installmentData?.installments,
        installmentAmount: installmentData?.installmentAmount,
        totalAmount: installmentData?.totalAmount,
        confidence: parseFloat(parsed.confidence) || 0,
      };
    } catch (err) {
      this.logger.error(`LLM expense parsing failed: ${err.message}`);
      return null;
    }
  }

  private normalizeLlmInstallments(
    parsed: any,
    transactionType: 'income' | 'expense',
  ): { installments: number; installmentAmount: number; totalAmount: number } | null {
    if (transactionType !== 'expense') return null;
    if (parsed.installments === null || parsed.installments === undefined || parsed.installments === '') return null;

    const installments = Number(parsed.installments);
    if (!Number.isInteger(installments) || installments < 1 || installments > 360) return null;

    const optionalAmount = (raw: any): number | null => {
      if (raw === null || raw === undefined || raw === '') return null;
      const value = this.parseLlmAmount(raw);
      return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
    };

    const explicitInstallmentAmount = optionalAmount(parsed.installmentAmount);
    const explicitTotalAmount = optionalAmount(parsed.totalAmount);
    const baseAmount = optionalAmount(parsed.amount);

    let installmentAmount: number | null = null;
    let totalAmount: number | null = null;

    if (explicitInstallmentAmount !== null) {
      installmentAmount = explicitInstallmentAmount;
      totalAmount = explicitTotalAmount ?? Math.round(installmentAmount * installments * 100) / 100;
    } else if (explicitTotalAmount !== null) {
      totalAmount = explicitTotalAmount;
      installmentAmount = Math.round((totalAmount / installments) * 100) / 100;
    } else if (baseAmount !== null) {
      // Prompt contract: for installment purchases `amount` is the installment amount.
      installmentAmount = baseAmount;
      totalAmount = Math.round(baseAmount * installments * 100) / 100;
    }

    if (installmentAmount === null || totalAmount === null || installmentAmount <= 0) return null;
    return { installments, installmentAmount, totalAmount };
  }

  /**
   * Normalize a model-provided date to a canonical calendar date at UTC midnight.
   * Ignores any time/timezone component so values like "2026-11-03T00:00:00+03:00"
   * or "03/11/2026" become "2026-11-03T00:00:00.000Z" — preventing off-by-one-day
   * shifts when the model returns a shifted/offset date string.
   */
  private normalizeDate(raw: any): string | undefined {
    if (!raw || raw === 'null') return undefined;
    const str = String(raw).trim();
    const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3])).toISOString();
    }
    const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (dmy) {
      let year = parseInt(dmy[3], 10);
      if (year < 100) year += 2000;
      return new Date(Date.UTC(year, parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10))).toISOString();
    }
    return undefined;
  }

  /**
   * Parse text extracted from a PDF comprobante (receipt/invoice/utility bill)
   * into a structured expense using LLM.
   */
  async parseComprobanteText(
    text: string,
    fileName: string,
    availableCategories: string[],
    availableCards: Array<{ tag?: string; lastFourDigits: string; bankName: string }>,
  ): Promise<ParsedExpenseFromLlm | null> {
    if (!this.huaweiLlm.isAvailable()) {
      this.logger.warn('LLM not available, skipping comprobante parsing');
      return null;
    }

    const systemPrompt = `You are a financial document parser. The user provides text extracted from a PDF comprobante (receipt, invoice, utility bill, or bank transfer receipt, usually from Argentina). Extract the information and return it as JSON.

Rules:
- Amount: the TOTAL amount paid (the total/final line, not subtotal or per-item prices). Handle Argentine format: dot as thousands separator, comma as decimals (e.g. 12.345,67 = 12345.67)
- Currency: ARS (default), USD if the document is in dollars
- Category: match the vendor/service to one of these exact category names: ${availableCategories.join(', ')}
- Description: short description of what was paid (e.g. "Factura Edesur noviembre", "Compra MercadoLibre")
- MerchantName: the company/service name (e.g. Edesur, Movistar, Coto, MercadoLibre)
- PaymentMethod: must be exactly "card" or "cash". Use "card" only if the document clearly indicates card payment; otherwise "cash". A bank/wire transfer receipt must NOT use "transfer" (or debit/credit/other values); use "cash".
- CardIdentifier: card last 4 digits or tag if the document mentions it
- TransactionDate: payment/invoice date as date-only YYYY-MM-DD (no time, no timezone), source format usually DD/MM/YYYY, null if not found
- IsBankTransfer: true ONLY if this is a bank/wire transfer receipt (mentions "transferencia", CBU/CVU, alias, cuenta destino, importe transferido). Otherwise false
- DestinationCbu: if IsBankTransfer, the destination CBU/CVU as digits only (strip spaces/dashes), else ""
- DestinationAlias: if IsBankTransfer, the destination alias if present, else ""
- BeneficiaryName: if IsBankTransfer, the destination holder/beneficiary name if present, else ""
- Confidence: 0-1 how confident you are in the extraction

Return ONLY valid JSON, no markdown:
{"amount": 0, "currency": "ARS", "category": "", "description": "", "merchantName": "", "paymentMethod": "cash", "cardIdentifier": "", "transactionDate": null, "isBankTransfer": false, "destinationCbu": "", "destinationAlias": "", "beneficiaryName": "", "confidence": 0.9}`;

    const truncated = text.length > 6000 ? text.substring(0, 6000) : text;
    const userPrompt = `File name: ${fileName || 'comprobante.pdf'}\nAvailable cards: ${JSON.stringify(availableCards)}\n\nPDF text:\n${truncated}`;

    try {
      const response = await this.execute({
        task: 'expense_parsing_simple',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        responseFormat: 'json',
      });

      const parsed = JSON.parse(response.content);
      return {
        amount: this.parseLlmAmount(parsed.amount),
        currency: parsed.currency || 'ARS',
        category: parsed.category || undefined,
        description: parsed.description || undefined,
        merchantName: parsed.merchantName || undefined,
        paymentMethod: normalizePaymentMethod(parsed.paymentMethod),
        cardIdentifier: parsed.cardIdentifier || undefined,
        transactionDate: this.normalizeDate(parsed.transactionDate),
        isBankTransfer: parsed.isBankTransfer === true,
        destinationCbu: parsed.destinationCbu || undefined,
        destinationAlias: parsed.destinationAlias || undefined,
        beneficiaryName: parsed.beneficiaryName || undefined,
        confidence: parseFloat(parsed.confidence) || 0,
      };
    } catch (err) {
      this.logger.error(`LLM comprobante parsing failed: ${err.message}`);
      return null;
    }
  }

  private parseLlmAmount(raw: any): number {
    if (typeof raw === 'number') return raw;
    const str = String(raw).trim();
    if (str.includes('.') && str.includes(',')) {
      return parseFloat(str.replace(/\./g, '').replace(',', '.')) || 0;
    } else if (str.includes(',')) {
      const parts = str.split(',');
      if (parts.length === 2 && parts[1].length <= 2) return parseFloat(str.replace(',', '.')) || 0;
      return parseFloat(str.replace(/,/g, '')) || 0;
    } else if (str.includes('.')) {
      const parts = str.split('.');
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) return parseFloat(str.replace(/\./g, '')) || 0;
    }
    return parseFloat(str) || 0;
  }

  /**
   * Generate a natural language explanation of the payment strategy.
   */
  async explainPaymentStrategy(
    strategyData: any,
    userLanguage: 'es' | 'en' = 'es',
  ): Promise<string> {
    if (!this.huaweiLlm.isAvailable()) {
      return JSON.stringify(strategyData, null, 2);
    }

    const systemPrompt = userLanguage === 'es'
      ? `Eres un asesor financiero. Explica la estrategia de pago de tarjetas de crédito de forma clara y actionable en español. Usa lenguaje sencillo, no técnico. Incluye: qué tarjetas pagar, cuánto, y por qué esa estrategia ahorra más dinero. Sé conciso.`
      : `You are a financial advisor. Explain the credit card payment strategy clearly and actionable in English. Use simple, non-technical language. Include: which cards to pay, how much, and why this strategy saves the most money. Be concise.`;

    try {
      const response = await this.execute({
        task: 'payment_strategy',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Strategy data:\n${JSON.stringify(strategyData, null, 2)}` },
        ],
      });
      return response.content;
    } catch (err) {
      this.logger.error(`LLM strategy explanation failed: ${err.message}`);
      return JSON.stringify(strategyData, null, 2);
    }
  }

  /**
   * Generate a natural language summary of the 12-month projection.
   */
  async explainProjection(
    projectionData: any,
    userLanguage: 'es' | 'en' = 'es',
  ): Promise<string> {
    if (!this.huaweiLlm.isAvailable()) {
      return JSON.stringify(projectionData, null, 2);
    }

    const systemPrompt = userLanguage === 'es'
      ? `Eres un asesor financiero. Resume la proyección financiera de 12 meses de forma clara en español. Destaca: cuándo se pagan las tarjetas, el superávit mensual, y cuándo se puede empezar a invertir. Sé conciso y actionable.`
      : `You are a financial advisor. Summarize the 12-month financial projection clearly in English. Highlight: when cards will be paid off, monthly surplus, and when investment can begin. Be concise and actionable.`;

    try {
      const response = await this.execute({
        task: 'projection_explanation',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Projection data:\n${JSON.stringify(projectionData, null, 2)}` },
        ],
      });
      return response.content;
    } catch (err) {
      this.logger.error(`LLM projection explanation failed: ${err.message}`);
      return JSON.stringify(projectionData, null, 2);
    }
  }

  /**
   * Generate investment suggestions based on surplus and current investments.
   */
  async suggestInvestments(
    surplusData: any,
    currentInvestments: string[],
    userLanguage: 'es' | 'en' = 'es',
  ): Promise<string> {
    if (!this.huaweiLlm.isAvailable()) {
      return 'LLM not available for investment suggestions';
    }

    const systemPrompt = userLanguage === 'es'
      ? `Eres un asesor financiero argentino. Sugiere opciones de inversión basadas en el superávit disponible. El usuario ya tiene: ${currentInvestments.join(', ')}. Considera opciones como: CDR (Certificados de Depósito Argentinos), plazos fijos, bonos, fondos comunes, MERVAL. Sé específico sobre montos sugeridos y por qué.`
      : `You are an Argentine financial advisor. Suggest investment options based on available surplus. The user already has: ${currentInvestments.join(', ')}. Consider options like: CDR, term deposits, bonds, mutual funds, MERVAL. Be specific about suggested amounts and why.`;

    try {
      const response = await this.execute({
        task: 'investment_advice',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Financial data:\n${JSON.stringify(surplusData, null, 2)}` },
        ],
      });
      return response.content;
    } catch (err) {
      this.logger.error(`LLM investment advice failed: ${err.message}`);
      return 'Unable to generate investment suggestions at this time';
    }
  }
}
