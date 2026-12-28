export const DUPLICATE_TEXT_SIMILARITY = 0.8;
export const INSTALLMENT_DESCRIPTOR_SIMILARITY = 0.5;

export function normalizeDuplicateText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\d+(?:[.,]\d+)*/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function areTextsSimilar(
  first: string,
  second: string,
  threshold: number = DUPLICATE_TEXT_SIMILARITY,
): boolean {
  if (!first || !second) return false;
  if (first === second) return true;

  const firstTokens = new Set(first.split(' '));
  const secondTokens = new Set(second.split(' '));
  let intersection = 0;
  for (const token of firstTokens) {
    if (secondTokens.has(token)) intersection += 1;
  }
  const union = firstTokens.size + secondTokens.size - intersection;
  return union > 0 && intersection / union >= threshold;
}

export function stripInstallmentSuffix(value: string): string {
  return String(value ?? '')
    .replace(/\s*cuota\s+\d+\s*\/\s*\d+\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeInstallmentDescriptor(value: string): string {
  return normalizeDuplicateText(stripInstallmentSuffix(value));
}

function tokensLooselyMatch(first: string, second: string): boolean {
  if (first === second) return true;
  const shorter = Math.min(first.length, second.length);
  if (shorter < 4) return false;
  return first.startsWith(second) || second.startsWith(first);
}

/**
 * Compares two merchant descriptors after removing accents, punctuation and
 * installment suffixes. Tokens are matched fuzzily so truncated statement
 * descriptors (e.g. FERRETERIAFR vs FERRETERIAFRE) still reconcile.
 */
export function areDescriptorsSimilar(
  first: string,
  second: string,
  threshold: number = INSTALLMENT_DESCRIPTOR_SIMILARITY,
): boolean {
  const normalizedFirst = normalizeInstallmentDescriptor(first);
  const normalizedSecond = normalizeInstallmentDescriptor(second);
  if (!normalizedFirst || !normalizedSecond) return false;
  if (normalizedFirst === normalizedSecond) return true;

  const firstTokens = Array.from(new Set(normalizedFirst.split(' ').filter(Boolean)));
  const secondTokens = Array.from(new Set(normalizedSecond.split(' ').filter(Boolean)));
  if (firstTokens.length === 0 || secondTokens.length === 0) return false;

  let intersection = 0;
  for (const firstToken of firstTokens) {
    if (secondTokens.some((secondToken) => tokensLooselyMatch(firstToken, secondToken))) {
      intersection += 1;
    }
  }
  const union = firstTokens.length + secondTokens.length - intersection;
  return union > 0 && intersection / union >= threshold;
}
