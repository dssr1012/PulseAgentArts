export interface ParsedStatement {
  closingDate: Date;
  dueDate: Date;
  totalAmount: number;
  minPayment: number;
  currency: string;
  items: ParsedStatementItem[];
  // Card metadata extracted from statement
  creditLimit?: number;
  financingRate?: number;  // Annual TNA %
  // Set only when a single resumen bundles multiple cards (e.g. Santander
  // "Resumen Visa" with a principal + additional card). Each section carries
  // its own card's charges and subtotal so they can be filed separately.
  cards?: ParsedStatementCard[];
}

export interface ParsedStatementCard {
  lastFourDigits: string;
  holderName?: string;
  totalAmount: number;  // Subtotal of charges for this card
  items: ParsedStatementItem[];
}

export interface ParsedStatementItem {
  date: Date;
  description: string;
  amount: number;
  currency: string;
  installmentNumber?: number;
  totalInstallments?: number;
  // Which card (last four digits) this charge belongs to, when a resumen
  // bundles multiple cards.
  cardLastFourDigits?: string;
}

export interface IStatementParser {
  parse(fileBuffer: Buffer): Promise<ParsedStatement>;
  parseText(text: string): ParsedStatement;
}