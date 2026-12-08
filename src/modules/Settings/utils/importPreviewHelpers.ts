import { fromCents, toCents } from '../../../core/financial/money';

export const DEFAULT_PRODUCT_MIN_STOCK = 10;
export const DEFAULT_CUSTOMER_CREDIT_LIMIT = 10000;

export const FRACTIONAL_UNIT_TYPES = new Set(['weight', 'kilo', 'kg', 'g', 'liter', 'l', 'meter']);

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
