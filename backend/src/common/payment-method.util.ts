/**
 * Payment methods accepted by the database enum. External sources (vision,
 * LLM) may return other words such as "transfer", "debit" or "credit"; the
 * product treats every non-card value as cash.
 */
export function normalizePaymentMethod(value: unknown): 'cash' | 'card' {
  return value === 'card' ? 'card' : 'cash';
}
