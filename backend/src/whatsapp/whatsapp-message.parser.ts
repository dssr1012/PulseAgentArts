import { Injectable, Logger } from '@nestjs/common';
import { parseAmount } from '../common/amount.util';

export interface ParsedExpenseMessage {
  amount: number;
  description: string;
  currency: 'ARS' | 'USD' | 'EUR';
  paymentMethod: 'cash' | 'card';
  cardIdentifier?: string;
  categoryName?: string;
  merchantName?: string;
  transactionDate?: string;
  transactionType: 'income' | 'expense';
  // Installment purchases: `amount` above is the per-installment amount.
  installments?: number;
  installmentAmount?: number;
  totalAmount?: number;
}

interface InstallmentDetails {
  installments: number;
  installmentAmount: number;
  totalAmount: number;
  cardIdentifier?: string;
  matchStart: number;
  matchEnd: number;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const SPANISH_NUMBER_WORDS = [
  'cero', 'un', 'uno', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez',
  'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte',
  'veintiuno', 'veintiún', 'veintiun', 'veintiuna', 'veintidos', 'veintidós', 'veintitres', 'veintitrés', 'veinticuatro',
  'veinticinco', 'veintiseis', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
  'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa',
  'cien', 'ciento', 'doscientos', 'doscientas', 'trescientos', 'trescientas', 'cuatrocientos', 'cuatrocientas',
  'quinientos', 'quinientas', 'seiscientos', 'seiscientas', 'setecientos', 'setecientas', 'ochocientos', 'ochocientas',
  'novecientos', 'novecientas', 'mil', 'millon', 'millón', 'millones',
];

const SPANISH_NUMBER_WORD = `(?:${[...new Set(SPANISH_NUMBER_WORDS)].sort((a, b) => b.length - a.length).join('|')})`;
const SPANISH_NUMBER_PHRASE = `${SPANISH_NUMBER_WORD}(?:\\s+(?:y\\s+)?${SPANISH_NUMBER_WORD})*`;
const NUMERIC_TOKEN = `\\d+(?:[.,]\\d+)*`;
const MIXED_AMOUNT_PHRASE = `${NUMERIC_TOKEN}\\s+(?:mil|mill[oó]n|millones)(?:\\s+(?:${NUMERIC_TOKEN}|${SPANISH_NUMBER_PHRASE}))?`;
const AMOUNT_TOKEN = `(?:\\b${MIXED_AMOUNT_PHRASE}\\b|(?<![\\d.,])${NUMERIC_TOKEN}(?![\\d.,])|\\b${SPANISH_NUMBER_PHRASE}\\b)`;
const COUNT_TOKEN = `(?:\\d+|\\b${SPANISH_NUMBER_PHRASE}\\b)`;
const INSTALLMENT_PER_AMOUNT_PATTERN = new RegExp(
  `(?:en\\s+)?(?<count>${COUNT_TOKEN})\\s+cuotas?\\s+de\\s+\\$?\\s*(?<amount>${AMOUNT_TOKEN})`,
  'i',
);
const INSTALLMENT_TOTAL_PATTERN = new RegExp(
  `(?<amount>\\$?\\s*${AMOUNT_TOKEN})\\s+(?:en\\s+)?(?<count>${COUNT_TOKEN})\\s+cuotas?\\b`,
  'i',
);

const SPANISH_NUMBER_MAP: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  veintiuno: 21, veintiun: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100,
  doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400,
  quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700,
  ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};

function normalizeSpanishText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseSpanishInteger(raw: string): number | null {
  const tokens = normalizeSpanishText(raw)
    .split(/\s+/)
    .filter((token) => token && token !== 'y');
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === 'mil') {
      total += (current || 1) * 1000;
      current = 0;
    } else if (token === 'millon' || token === 'millones') {
      if (current > 0) {
        total += current * 1000000;
        current = 0;
      } else {
        total = (total || 1) * 1000000;
      }
    } else {
      const value = SPANISH_NUMBER_MAP[token];
      if (value === undefined) return null;
      current += value;
    }
  }
  return total + current;
}

function parseInstallmentCount(raw: string): number | null {
  const cleaned = raw.trim();
  let value: number | null;
  if (/^\d+$/.test(cleaned)) {
    value = Number.parseInt(cleaned, 10);
  } else {
    value = parseSpanishInteger(cleaned);
  }
  if (value === null || !Number.isInteger(value) || value < 1 || value > 360) return null;
  return value;
}

function parseInstallmentNumber(raw: string): number | null {
  const cleaned = raw.replace(/\$/g, '').trim();
  if (!cleaned) return null;

  if (/\d/.test(cleaned)) {
    const normalized = normalizeSpanishText(cleaned);
    const mixed = normalized.match(/^(\d+(?:[.,]\d+)?)\s+(mil|millon|millones)(?:\s+(.+))?$/);
    if (mixed) {
      const base = parseAmount(mixed[1]);
      if (base === null) return null;
      const multiplier = mixed[2] === 'mil' ? 1000 : 1000000;
      let value = base * multiplier;
      if (mixed[3]) {
        const rest = /^\d/.test(mixed[3]) ? parseAmount(mixed[3]) : parseSpanishInteger(mixed[3]);
        if (rest === null) return null;
        value += rest;
      }
      return roundMoney(value);
    }
    const parsed = parseAmount(cleaned);
    return parsed === null ? null : roundMoney(parsed);
  }

  const value = parseSpanishInteger(cleaned);
  return value === null ? null : value;
}

@Injectable()
export class WhatsappMessageParser {
  private readonly logger = new Logger(WhatsappMessageParser.name);

  private readonly categoryKeywords: Record<string, string[]> = {
    Alimentación: ['super', 'supermercado', 'comida', 'almacen', 'verduleria', 'carniceria', 'panaderia', 'restaurant', 'restoran', 'comida', 'almuerzo', 'cena', 'desayuno', 'merienda', 'cafe', 'groceries', 'food', 'market'],
    Servicios: ['luz', 'agua', 'gas', 'internet', 'cable', 'telefono', 'celular', 'streaming', 'netflix', 'spotify', 'youtube', 'servicio', 'bill', 'utility'],
    Transporte: ['nafta', 'combustible', 'gasolina', 'subte', 'colectivo', 'taxi', 'uber', 'cabify', 'tren', 'peaje', 'estacionamiento', 'parking', 'gas', 'fuel', 'transport'],
    Salud: ['farmacia', 'medico', 'dentista', 'clinica', 'hospital', 'obra social', 'pharmacy', 'doctor', 'health', 'medical'],
  };

  parse(text: string): ParsedExpenseMessage | null {
    const trimmed = text.trim();
    const normalized = trimmed.toLowerCase();
    if (!normalized) return null;

    const categoryName = this.extractExplicitCategory(trimmed);
    const merchantName = this.extractKeyValue(trimmed, ['negocio', 'comercio']);
    const transactionDate = this.extractDate(trimmed);

    const cleaned = this.stripKeyValues(trimmed);
    const cleanedLower = cleaned.toLowerCase();

    // Money coming IN (a deposit, an incoming transfer, credited salary, etc.)
    // must not be booked as an expense. Detect the direction up front.
    const isIncome = this.isIncomeMessage(normalized);

    // Installment purchases only apply to expenses. Parse them before the
    // generic amount parser, which would otherwise pick the count or total.
    if (!isIncome) {
      const installment = this.extractInstallmentDetails(cleaned, trimmed);
      if (installment) {
        const currency = this.extractCurrency(cleanedLower);
        const description = this.extractInstallmentDescription(cleaned, installment);
        return {
          amount: installment.installmentAmount,
          description,
          currency,
          paymentMethod: 'card',
          cardIdentifier: installment.cardIdentifier,
          categoryName,
          merchantName,
          transactionDate,
          transactionType: 'expense',
          installments: installment.installments,
          installmentAmount: installment.installmentAmount,
          totalAmount: installment.totalAmount,
        };
      }
      // Unrecognized installment phrasing: let the LLM fallback interpret it
      // instead of booking only one of the numbers as a normal expense.
      if (/\bcuotas?\b/i.test(cleanedLower)) return null;
    }

    const amount = this.extractAmount(cleanedLower);
    if (amount === null || amount <= 0) return null;

    const description = this.extractDescription(cleaned, amount, isIncome);
    const currency = this.extractCurrency(cleanedLower);
    const transactionType: 'income' | 'expense' = isIncome ? 'income' : 'expense';
    const paymentMethod = transactionType === 'income' ? 'cash' : this.extractPaymentMethod(cleanedLower);
    const cardIdentifier = paymentMethod === 'card'
      ? this.extractCardIdentifier(cleanedLower, amount)
      : undefined;

    return { amount, description, currency, paymentMethod, cardIdentifier, categoryName, merchantName, transactionDate, transactionType };
  }

  private extractInstallmentDetails(cleaned: string, trimmed: string): InstallmentDetails | null {
    const perMatch = INSTALLMENT_PER_AMOUNT_PATTERN.exec(cleaned);
    const totalMatch = perMatch ? null : INSTALLMENT_TOTAL_PATTERN.exec(cleaned);
    const match = perMatch || totalMatch;
    if (!match || !match.groups) return null;

    const installments = parseInstallmentCount(match.groups.count || '');
    const parsedAmount = parseInstallmentNumber(match.groups.amount || '');
    if (installments === null || parsedAmount === null || parsedAmount <= 0) return null;

    let installmentAmount: number;
    let totalAmount: number;
    if (perMatch) {
      installmentAmount = roundMoney(parsedAmount);
      totalAmount = roundMoney(installmentAmount * installments);
    } else {
      totalAmount = roundMoney(parsedAmount);
      installmentAmount = roundMoney(totalAmount / installments);
    }

    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    const cardIdentifier = this.extractInstallmentCardIdentifier(trimmed, cleaned, matchStart, matchEnd);

    return {
      installments,
      installmentAmount,
      totalAmount,
      cardIdentifier,
      matchStart,
      matchEnd,
    };
  }

  private extractInstallmentDescription(cleaned: string, installment: InstallmentDetails): string {
    let desc = `${cleaned.slice(0, installment.matchStart)} ${cleaned.slice(installment.matchEnd)}`;

    // Drop any remaining standalone amount equal to the total or installment.
    desc = desc.replace(/(?<![\w.,])\$?\s*(\d+(?:[.,]\d+)*)(?![\w.,])/g, (token, rawNumber: string) => {
      const value = parseAmount(rawNumber);
      if (value !== null && (
        Math.abs(value - installment.totalAmount) < 0.01 ||
        Math.abs(value - installment.installmentAmount) < 0.01
      )) {
        return ' ';
      }
      return token;
    });

    const identifier = installment.cardIdentifier;
    if (identifier) {
      const escaped = this.escapeRegExp(identifier).replace(/\s+/g, '\\s+');
      desc = desc.replace(
        new RegExp(`\\b(?:con\\s+)?(?:(?:la|el|mi)\\s+)?(?:tarjeta(?:\\s+de\\s+cr[eé]dito)?\\s+)?${escaped}\\b`, 'gi'),
        ' ',
      );
      desc = desc.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ');
    }

    desc = desc.replace(/\b(?:tag|etiqueta)\s*:?\s*[a-z0-9_-]+/gi, ' ');
    desc = desc.replace(/\b(?:terminad[ao]s?\s+en|[uú]ltim[oa]s?\s+(?:4|cuatro)\s+d[ií]gitos?|d[ií]gitos?)\b/gi, ' ');
    desc = desc.replace(/[•*#]+/g, ' ');
    desc = desc.replace(/\b(?:con\s+)?(?:(?:la|el|mi)\s+)?(?:tarjeta(?:\s+de\s+cr[eé]dito)?)\b/gi, ' ');
    desc = desc.replace(/\b(?:tarjeta|tc|credito|cr[eé]dito|debito|d[eé]bito|card|credit|debit|efectivo|cash|contado|dinero|visa|mastercard|amex|american\s+express|banco)\b/gi, ' ');
    desc = desc.replace(/\b(?:pesos|ars|usd|dolares|d[oó]lares|euros|eur|u\$s)\b/gi, ' ');
    desc = desc.replace(/^(?:gast[eé]|gasto|gastó|gastados|gastadas|spent|spend|paid|pagu[eé]|pago|pagó|compr[eé]|compro|compró|compra)\s+/i, ' ');
    desc = desc.replace(/^(?:pesos|ars|usd|dolares|d[oó]lares|euros|eur|u\$s)\s+/i, ' ');
    desc = desc.replace(/^(?:en|on|for|para|de)\s+/i, '');
    desc = desc.replace(/(?:\s+\b(?:con|de|del|la|el|mi|en|por)\b)+\s*$/i, ' ');
    desc = desc.replace(/\s+/g, ' ').replace(/^[\s,.;:/-]+|[\s,.;:/-]+$/g, '').trim();

    if (!desc) desc = 'Gasto WhatsApp';
    return desc.charAt(0).toUpperCase() + desc.slice(1);
  }

  private extractInstallmentCardIdentifier(
    trimmed: string,
    cleaned: string,
    matchStart: number,
    matchEnd: number,
  ): string | undefined {
    const tagValue = this.extractKeyValue(trimmed, ['tag', 'etiqueta']);
    if (tagValue) return tagValue.trim();
    const tagPhrase = trimmed.match(/\b(?:tag|etiqueta)\s+([a-z0-9_-]+)/i);
    if (tagPhrase) return tagPhrase[1];

    const before = cleaned.slice(0, matchStart);
    const tail = cleaned.slice(matchEnd);
    const outside = `${before} ${tail}`;
    const skipTokens = new Set([
      'cuotas', 'cuota', 'tarjeta', 'con', 'la', 'el', 'mi', 'de', 'del', 'credito', 'debito',
      'pesos', 'ars', 'usd', 'dolares', 'euros', 'envio', 'descuento', 'compra', 'recargo', 'iva',
      'interes', 'intereses', 'en', 'por', 'para', 'banco',
    ]);
    const isUsable = (value: string | undefined): value is string => {
      if (!value) return false;
      return !skipTokens.has(normalizeSpanishText(value));
    };

    // Last 4 digits explicitly tied to a card mention.
    const hintedLast4 = outside.match(
      /(?:tarjeta|visa|mastercard|master\s*card|amex|american\s+express|terminad[ao]s?\s+en|[uú]ltim[oa]s?\s*(?:4|cuatro)|••••|\*{2,}|#{2,})\D{0,24}(\d{4})(?!\d)/i,
    );
    if (hintedLast4) return hintedLast4[1];

    // Last 4 digits right after the installment phrase (e.g. "6 cuotas ... 1234").
    const tailLast4 = tail.match(/(?<![\d.,$])\b(\d{4})\b(?![\d.,])/);
    if (tailLast4) return tailLast4[1];

    const brand = outside.match(/\b(american\s+express|mastercard|master\s*card|amex|visa)\b/i);
    if (brand) return brand[1].toLowerCase().replace(/\s+/g, ' ');

    const afterCardKeyword = outside.match(
      /\b(?:tarjeta(?:\s+de\s+cr[eé]dito)?|banco)\s+(?:(?:del?|de\s+la|de\s+el)\s+)?(?:(?:la|el|mi)\s+)?(?:(?:banco)\s+)?([a-záéíóúüñ0-9_-]+)/i,
    );
    if (afterCardKeyword && isUsable(afterCardKeyword[1])) return afterCardKeyword[1];

    const afterCon = outside.match(
      /\bcon\s+(?:(?:la|el|mi)\s+)?(?:(?:tarjeta(?:\s+de\s+cr[eé]dito)?)\s+)?([a-záéíóúüñ0-9_-]+)/i,
    );
    if (afterCon && isUsable(afterCon[1])) return afterCon[1];

    const genericLast4 = outside.match(/(?<![\d.,$])\b(\d{4})\b(?![\d.,])/);
    if (genericLast4) return genericLast4[1];

    const tailToken = tail.replace(/^[\s,.;:-]+/, '').match(/^([a-záéíóúüñ0-9_-]+)/i);
    if (tailToken && isUsable(tailToken[1])) return tailToken[1];

    return undefined;
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  extractExplicitCategory(text: string): string | undefined {
    const trimmed = (text || '').trim();
    if (!trimmed) return undefined;
    return this.extractKeyValue(trimmed, ['categoria', 'cat']);
  }

  suggestCategory(text: string): string | null {
    const normalized = text.trim().toLowerCase();
    const words = normalized.split(/\s+/);
    for (const [category, keywords] of Object.entries(this.categoryKeywords)) {
      for (const kw of keywords) {
        if (words.some((w) => w === kw || w.startsWith(kw) && kw.length >= 4)) return category;
      }
    }
    return null;
  }

  /**
   * Heuristic: does the message describe money coming IN (income) rather than
   * money going out (expense)? Used so deposits, incoming transfers or credited
   * salary are booked as income instead of expenses.
   */
  private isIncomeMessage(normalized: string): boolean {
    const incomeSignals = [
      /\bdeposit[eé](?![a-záéíóúüñ])/,        // deposité / deposite
      /\bdepositaron\b/,
      /\bingres[eé](?![a-záéíóúüñ])/,         // ingresé / ingrese
      /\bingresaron\b/,
      /\bcobr[eé](?![a-záéíóúüñ])/,           // cobré / cobre
      /\bacreditaci[oó]n\b/,                  // acreditación
      /\bacreditaron\b/,
      /\bme\s+(depositaron|transfirieron|pagaron|acreditaron|ingresaron)\b/,
      /\b(hice|realic[eé]|hago)\s+un\s+dep[oó]sito\b/,
      /\btransferencia\s+(recibida|a\s+mi\s+favor)\b/,
    ];
    return incomeSignals.some((re) => re.test(normalized));
  }

  private extractAmount(text: string): number | null {
    const patterns = [
      /(?:gaste|gasté|gasto|gastó|gastados|gastadas|spent|spend|paid|pague|pagué|pago|pagó|deposit[eé]|depositaron|ingres[eé]|ingresaron|cobr[eé]|acredit[oó]|acreditaci[oó]n|acreditaron|transfirieron|pagaron)\s+\$?\s*([\d.,]+)/i,
      /([\d.,]+)\s+(?:pesos|ars|usd|dolares|dólares|euros|eur)/i,
      /(?:usd|dolares|dólares|u\$s)\s+([\d.,]+)/i,
      /(?:euros|eur|€)\s+([\d.,]+)/i,
      /([\d.,]+)\s+(?:en|on|for|para)/i,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const parsed = parseAmount(match[1]);
        if (parsed !== null && parsed > 0) return parsed;
      }
    }

    const bareNumber = text.match(/^([\d.,]+)\s+/);
    if (bareNumber) {
      const parsed = parseAmount(bareNumber[1]);
      if (parsed !== null && parsed > 0) return parsed;
    }

    return null;
  }

  private extractDescription(original: string, amount: number, isIncome: boolean): string {
    let desc = original;

    desc = desc.replace(/^(gaste|gasté|gasto|gastó|gastados|gastadas|spent|spend|paid|pague|pagué|pago|pagó|deposit[eé]|depositaron|ingres[eé]|ingresaron|cobr[eé]|acredit[oó]|acreditaci[oó]n|acreditaron|transfirieron|pagaron)\s+/i, '');
    desc = desc.replace(/^me\s+(depositaron|transfirieron|pagaron|acreditaron|ingresaron)\s+/i, '');
    desc = desc.replace(/^(pesos|ars|usd|dolares|dólares|euros|eur|u\$s)\s+/i, '');
    desc = desc.replace(/^\$?\s*[\d.,]+\s*/, '');
    desc = desc.replace(/^(pesos|ars|usd|dolares|dólares|euros|eur|u\$s)(\s+|$)/i, '');
    desc = desc.replace(/^(en|on|for|para|de)\s+/i, '');
    desc = desc.replace(/\s+(pesos|ars|usd|dolares|dólares|euros|eur|u\$s)$/i, '');
    desc = desc.replace(/\s+(pesos|ars|usd|dolares|dólares|euros|eur|u\$s)\s+/i, ' ');
    desc = desc.replace(/^(pesos|ars|usd|dolares|dólares|euros|eur|u\$s)\s+/i, '');
    desc = desc.replace(/\b(con\s+)?(tarjeta|tc|credito|crédito|debito|débito|card|credit|debit|efectivo|cash|contado|dinero)\b/gi, '');
    desc = desc.replace(/\b(tag|etiqueta)\s*[:\s]\s*.+/gi, '');
    desc = desc.replace(/\s+\b\d{4}\b(?!\s*(pesos|ars|usd|dolares|dólares|euros|eur))/g, (match) => {
      const digits = match.trim();
      return digits !== amount.toString() ? '' : match;
    });
    desc = desc.trim();

    if (!desc) desc = isIncome ? 'Ingreso WhatsApp' : 'Gasto WhatsApp';
    return desc.charAt(0).toUpperCase() + desc.slice(1);
  }

  private extractCurrency(text: string): 'ARS' | 'USD' | 'EUR' {
    if (/\b(usd|dolares|dólares|\$us|u\$s)\b/.test(text)) return 'USD';
    if (/\b(eur|euros|€)\b/.test(text)) return 'EUR';
    return 'ARS';
  }

  private extractPaymentMethod(text: string): 'cash' | 'card' {
    if (/\b(tarjeta|tc|credito|crédito|debito|débito|card|credit|debit|visa|mastercard|amex)\b/.test(text)) {
      return 'card';
    }
    if (/\b(efectivo|cash|contado|dinero)\b/.test(text)) {
      return 'cash';
    }
    return 'cash';
  }

  private extractCardIdentifier(text: string, amount: number): string | undefined {
    const amountStr = amount.toString();
    const fourDigitMatches = text.match(/\b(\d{4})\b/g) || [];
    const nonAmountDigits = fourDigitMatches.filter((d) => d !== amountStr);
    if (nonAmountDigits.length > 0) {
      return nonAmountDigits[0];
    }

    const tagMatch = text.match(/\b(?:tag|etiqueta)\s*[:\s]\s*(.+)/);
    if (tagMatch) {
      return tagMatch[1].trim();
    }

    return undefined;
  }

  private static readonly KV_KEYS = ['categoria', 'cat', 'negocio', 'comercio', 'fecha', 'tag', 'etiqueta'];

  private extractKeyValue(text: string, keys: string[]): string | undefined {
    for (const key of keys) {
      const pattern = new RegExp(
        `\\b${key}\\s*:\\s*(.+?)(?=\\s+(?:${WhatsappMessageParser.KV_KEYS.join('|')})\\s*:|$)`,
        'i',
      );
      const match = text.match(pattern);
      if (match) {
        return match[1].trim();
      }
    }
    return undefined;
  }

  private extractDate(text: string): string | undefined {
    const raw = this.extractKeyValue(text, ['fecha']);
    if (!raw) return undefined;

    const now = new Date();
    let day: number, month: number, year: number = now.getFullYear();

    const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) {
      year = parseInt(iso[1], 10);
      month = parseInt(iso[2], 10);
      day = parseInt(iso[3], 10);
    } else {
      const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
      if (dmy) {
        day = parseInt(dmy[1], 10);
        month = parseInt(dmy[2], 10);
        if (dmy[3]) {
          year = parseInt(dmy[3], 10);
          if (year < 100) year += 2000;
        }
      } else {
        return undefined;
      }
    }

    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;

    const date = new Date(year, month - 1, day);
    if (isNaN(date.getTime())) return undefined;
    if (date > now) return undefined;

    return date.toISOString();
  }

  private stripKeyValues(text: string): string {
    return text.replace(
      new RegExp(
        `\\b(?:${WhatsappMessageParser.KV_KEYS.join('|')})\\s*:\\s*.+?(?=\\s+(?:${WhatsappMessageParser.KV_KEYS.join('|')})\\s*:|$)`,
        'gi',
      ),
      '',
    ).trim();
  }
}
