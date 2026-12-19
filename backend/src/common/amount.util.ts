/**
 * Parse a human-entered amount that may use Argentine (1.931.508,44) or
 * US (1,931,508.44) separators. Returns null when the input has no number.
 */
export function parseAmount(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;

  let cleaned = String(raw)
    .trim()
    .replace(/[^\d.,-]/g, '');
  if (!cleaned) return null;

  const negative = cleaned.startsWith('-');
  cleaned = cleaned.replace(/-/g, '');
  if (!cleaned) return null;

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // 1.931.508,44 -> dots are thousands separators, comma is decimal.
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,931,508.44 -> commas are thousands separators, dot is decimal.
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length > 0 && parts[1].length <= 2) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (lastDot !== -1) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      // 1.931.508 -> thousands; 1.931.508.44 -> last group is decimal.
      if (parts[parts.length - 1].length > 0 && parts[parts.length - 1].length <= 2) {
        cleaned = `${parts.slice(0, -1).join('')}.${parts[parts.length - 1]}`;
      } else {
        cleaned = parts.join('');
      }
    } else if (parts[1].length === 3) {
      // 193.150 is a thousands-separated integer in Argentine format.
      cleaned = parts.join('');
    }
  }

  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  return negative ? -num : num;
}

/**
 * Extract the last amount-like token from free text and parse it. Useful for
 * messages where the amount follows a card name or other identifiers.
 */
export function extractLastAmount(text: string): number | null {
  const matches = (text || '').match(/\d[\d.,]*\d|\d/g);
  if (!matches || matches.length === 0) return null;
  return parseAmount(matches[matches.length - 1]);
}
