import { fromCents, toCents } from '../../../core/financial/money';

export const DEFAULT_PRODUCT_MIN_STOCK = 10;
export const DEFAULT_CUSTOMER_CREDIT_LIMIT = 10000;
export const DEFAULT_SUPPLIER_CREDIT_LIMIT = 500000;

/**
 * Normalizes a supplier name for case-insensitive, whitespace-collapsed duplicate checks.
 */
export function normalizeSupplierNameKey(raw: unknown): string {
  return stripImportControlChars(raw).replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase();
}

export const FRACTIONAL_UNIT_TYPES = new Set(['weight', 'kilo', 'kg', 'g', 'liter', 'l', 'meter']);

export function stripImportControlChars(raw: unknown): string {
  const input = raw === undefined || raw === null ? '' : String(raw);
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += input[i];
    }
  }
  return out;
}

const PLACEHOLDER_PHONE_PATTERN = /^(?:0{1,4}|[-_./\\]+|بدون|لا\s*يوجد|none|null|n\/a)$/i;

/**
 * Strips invisible bidi markers and clears legacy placeholder phone tokens (such as "0" or "-")
 * exported by older Algerian retail programs so they do not trigger false duplicate-phone errors.
 */
export function sanitizeImportedPhone(raw: unknown): string {
  const cleaned = stripImportControlChars(raw)
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
  if (!cleaned) return '';
  if (PLACEHOLDER_PHONE_PATTERN.test(cleaned)) return '';
  return cleaned;
}

const PLACEHOLDER_PARTY_NAMES = new Set([
  'vente comptoir',
  'client comptoir',
  'comptoir',
  'client passager',
  'client divers',
  'زبون عابر',
  'زبون عادي',
  'مبيعات الطاولة',
]);

/**
 * Detects generic walk-in counter accounts (e.g. "VENTE COMPTOIR") exported from legacy POS tools.
 */
export function isPlaceholderCustomerName(rawName: unknown): boolean {
  const norm = stripImportControlChars(rawName).replace(/\s+/g, ' ').trim().toLowerCase();
  return norm.length > 0 && PLACEHOLDER_PARTY_NAMES.has(norm);
}

/**
 * Normalizes IEEE-754 negative-zero residue (e.g. -0.00001 formatted as "دج -0.00" in Excel)
 * where rounded integer centimes equal 0, while preserving genuine negative centime values (<= -0.01).
 */
export function normalizeDebtFloatZeroDust(value: number): number {
  if (!Number.isFinite(value)) return value;
  if (value > -0.005 && value < 0.005) return 0;
  return Object.is(value, -0) ? 0 : value;
}

export function parseAdditionalBarcodesList(raw: unknown, primaryBarcode = ''): string[] {
  const cleanPrimary = stripImportControlChars(primaryBarcode).trim();
  let parts: unknown[] = [];
  if (Array.isArray(raw)) {
    parts = raw;
  } else if (typeof raw === 'string') {
    parts = raw.split(/[,;|\r\n]+/);
  } else if (raw !== undefined && raw !== null && raw !== '') {
    parts = [String(raw)];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of parts) {
    const cleaned = stripImportControlChars(item).trim();
    if (!cleaned || cleaned === cleanPrimary || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

export function generateUniqueInternalBarcode(usedBarcodes: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 500; attempt++) {
    const candidate = Math.floor(10000000 + Math.random() * 90000000).toString();
    if (!usedBarcodes.has(candidate)) {
      return candidate;
    }
  }
  let counter = 10000000 + usedBarcodes.size;
  while (usedBarcodes.has(String(counter))) {
    counter++;
  }
  return String(counter);
}

const UNIT_SYNONYMS: Record<string, string> = {
  piece: 'piece',
  pcs: 'piece',
  unit: 'piece',
  قطعة: 'piece',
  حبة: 'piece',
  وحدة: 'piece',
  carton: 'carton',
  pack: 'carton',
  box: 'carton',
  كرتون: 'carton',
  علبة: 'carton',
  باكي: 'carton',
  كيس: 'carton',
  kilo: 'kilo',
  kg: 'kilo',
  كيلو: 'kilo',
  كغ: 'kilo',
  كلغ: 'kilo',
  weight: 'weight',
  وزن: 'weight',
  ميزان: 'weight',
  g: 'g',
  gram: 'g',
  غرام: 'g',
  غ: 'g',
  liter: 'liter',
  litre: 'liter',
  l: 'liter',
  لتر: 'liter',
  ل: 'liter',
  meter: 'meter',
  m: 'meter',
  متر: 'meter',
};

const UNIT_ARABIC_LABELS: Record<string, string> = {
  piece: 'قطعة',
  carton: 'كرتون',
  kilo: 'كيلو',
  kg: 'كيلو',
  weight: 'وزن',
  g: 'غرام',
  liter: 'لتر',
  l: 'لتر',
  meter: 'متر',
};

/**
 * Mirrors server/money.js `normalizeSalePriceDinars` using shared integer-cents arithmetic:
 * rounds positive sale prices upward to the nearest 5 DA step.
 */
export function normalizeImportSalePriceDinars(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const cents = toCents(value);
  return fromCents(Math.ceil(cents / 500) * 500);
}

export function normalizeImportUnitType(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const key = String(raw).trim().toLowerCase();
  if (!key) return undefined;
  return UNIT_SYNONYMS[key] || key;
}

export function parseImportBooleanFlag(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return undefined;
  }
  const s = String(raw).trim().toLowerCase();
  if (!s) return undefined;
  if (['1', 'true', 'yes', 'y', 'نعم', 'صحيح', 'ميزان', 'وزن'].includes(s)) return true;
  if (['0', 'false', 'no', 'n', 'لا', 'خطأ'].includes(s)) return false;
  return undefined;
}

export function isFractionalImportUnit(unitType?: string, isScale?: boolean): boolean {
  if (isScale === true) return true;
  if (!unitType) return false;
  return FRACTIONAL_UNIT_TYPES.has(unitType.trim().toLowerCase());
}

export function formatImportUnitLabel(unitType?: string): string {
  if (!unitType) return 'قطعة';
  const normalized = normalizeImportUnitType(unitType) || unitType.trim().toLowerCase();
  return UNIT_ARABIC_LABELS[normalized] || unitType;
}
