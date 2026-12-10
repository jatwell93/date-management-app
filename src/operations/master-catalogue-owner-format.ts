/**
 * Pure helpers for the owner's workbook layout (add-base-sku-list, design
 * decision 2). The layout is told apart from the legacy one by a
 * `Department Description` header. Nothing here touches a database or a sheet:
 * each helper takes a cell's text and returns a value, so each is tested on
 * literals.
 */

/** Tier caps from the design: Free, Free + Starter, and every listed entry. */
export const BASE_TIER_CAPS = [
  { tier: 1, cap: 500, label: 'Free' },
  { tier: 2, cap: 5000, label: 'Free and Starter' },
  { tier: 3, cap: 50000, label: 'listed' },
] as const;

const API_CODE_WIDTH = 6;
const BARCODE_LENGTHS = new Set([8, 12, 13, 14]);

/** Tier from the owner's 0/1 flags; a missing column reads as 0. */
export function tierFromFlags(list500: boolean, list5000: boolean): 1 | 2 | 3 {
  if (list500) return 1;
  return list5000 ? 2 : 3;
}

/** A 0/1 flag cell: only the value 1 switches it on. */
export function isFlagOn(text: string | null): boolean {
  return text !== null && Number(text) === 1;
}

/**
 * Parses a Python-style tuple of strings, such as `('192418', '9321299800449')`,
 * without evaluating it. The tuple's brackets become a JSON array and the
 * quotes are normalised, then `JSON.parse` does the reading. Returns null when
 * the text is not a tuple of strings or numbers.
 */
export function parseAliasTokens(text: string | null): string[] | null {
  if (text === null) return [];
  const trimmed = text.trim();
  const inner = trimmed.startsWith('(') && trimmed.endsWith(')') ? trimmed.slice(1, -1) : trimmed;
  const body = inner.trim().replace(/,$/, '');
  if (body === '') return [];
  try {
    const parsed: unknown = JSON.parse(`[${body.replace(/'/g, '"')}]`);
    return Array.isArray(parsed) && parsed.every(isTokenValue) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

function isTokenValue(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

function isDigits(token: string): boolean {
  return token.length > 0 && [...token].every((char) => char >= '0' && char <= '9');
}

/**
 * A supplier code as stored. `0` and blank mean missing. When `pad` is set (the
 * API code), a numeric code shorter than 6 digits is zero-padded because Excel
 * stripped its leading zeros.
 */
export function normalizeSupplierCode(text: string | null, pad: boolean): string | null {
  if (text === null || isDigitsZero(text)) return null;
  return pad && isDigits(text) ? text.padStart(API_CODE_WIDTH, '0') : text;
}

function isDigitsZero(text: string): boolean {
  return isDigits(text) && Number(text) === 0;
}

export interface BarcodeChoice {
  primary: string | null;
  alternates: string[];
}

function isBarcodeToken(token: string, supplierCodes: ReadonlySet<string>): boolean {
  return isDigits(token) && BARCODE_LENGTHS.has(token.length) && !supplierCodes.has(token);
}

/**
 * The primary barcode is the first 13-digit token, else the first 12-, 14- or
 * 8-digit one. Every other barcode token goes to the alternates, in order and
 * without repeats. A token equal to one of the row's supplier codes is a code,
 * not a barcode.
 */
export function chooseBarcodes(
  tokens: readonly string[],
  supplierCodes: ReadonlySet<string>,
): BarcodeChoice {
  const barcodes = [...new Set(tokens.map((t) => t.trim()))].filter((token) =>
    isBarcodeToken(token, supplierCodes),
  );
  const primary = barcodes.find((token) => token.length === 13) ?? barcodes[0] ?? null;
  return { primary, alternates: barcodes.filter((token) => token !== primary) };
}
