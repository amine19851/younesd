import type { Product, ProductPackTier } from '../types';

export interface ParsedScaleBarcodeResult {
  product: Product;
  qty: number;
  isScale: boolean;
  totalPrice?: number;
  matchedTier?: 'retail' | 'wholesale' | 'pack';
  isWholesale?: boolean;
  packLabel?: string;
  packUnits?: number;
  packBarcode?: string;
  customPrice?: number;
}

export interface ParseBarcodeOptions {
  weightPrefixes?: string[];
  pricePrefixes?: string[];
  validateChecksum?: boolean;
}

export type ProductMetadata = Record<string, unknown> & {
  additionalBarcodes?: string[];
  packTiers?: ProductPackTier[];
  scaleBarcodeType?: 'weight' | 'price';
  isComposite?: boolean;
  components?: Array<{ productId: string | number; quantity: number }>;
  taxRatePct?: number | string;
};

export function toProductMetadata(metadata: unknown): ProductMetadata {
  if (!metadata) return {};
  if (typeof metadata === 'object' && !Array.isArray(metadata)) return metadata as ProductMetadata;
  if (typeof metadata === 'string') {
    try {
      const parsed: unknown = JSON.parse(metadata);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as ProductMetadata)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function getAdditionalBarcodes(product: Product): string[] {
  const additional = toProductMetadata(product.metadata).additionalBarcodes;
  return Array.isArray(additional)
    ? additional.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
    : [];
}

export function getPackTiers(product: Product): ProductPackTier[] {
  const raw = toProductMetadata(product.metadata).packTiers;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is ProductPackTier => {
      if (!t || typeof t !== 'object') return false;
      const bc = typeof t.barcode === 'string' ? t.barcode.trim() : '';
      const units = Number(t.units);
      return bc.length > 0 && Number.isFinite(units) && units > 0;
    })
    .map(t => ({
      barcode: t.barcode.trim(),
      label: typeof t.label === 'string' && t.label.trim() ? t.label.trim() : `عبوة ×${t.units}`,
      units: Math.round(Number(t.units)),
      ...(typeof t.unitPrice === 'number' && Number.isFinite(t.unitPrice)
        ? { unitPrice: t.unitPrice }
        : {}),
      ...(typeof t.unitPriceCents === 'number' && Number.isFinite(t.unitPriceCents)
        ? { unitPriceCents: t.unitPriceCents }
        : {}),
    }));
}

export function getAllProductBarcodes(product: Product): string[] {
  const seen = new Set<string>();
  const add = (val?: string | null) => {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed) seen.add(trimmed);
  };
  add(product.barcode);
  add(product.wholesaleBarcode);
  getAdditionalBarcodes(product).forEach(add);
  getPackTiers(product).forEach(t => add(t.barcode));
  return Array.from(seen);
}

/**
 * Calculates standard EAN-13 checksum digit for the first 12 digits.
 * Formula: modulo 10 of (10 - ((sum of odd digits + 3 * sum of even digits) % 10))
 */
export function calculateEan13Checksum(code12: string): number {
  if (!code12 || code12.length < 12) return -1;
  const digits = code12.slice(0, 12);
  let oddSum = 0;
  let evenSum = 0;

  for (let i = 0; i < 12; i++) {
    const char = digits[i];
    if (!char) return -1;
    const d = parseInt(char, 10);
    if (isNaN(d)) return -1;
    // 0-indexed: index 0 is position 1 (odd), index 1 is position 2 (even)
    if (i % 2 === 0) {
      oddSum += d;
    } else {
      evenSum += d;
    }
  }

  const total = oddSum + evenSum * 3;
  return (10 - (total % 10)) % 10;
}

/**
 * Validates whether a 13-digit code matches standard EAN-13 Checksum.
 */
export function validateEan13Checksum(code13: string): boolean {
  if (!code13 || code13.length !== 13 || !/^\d{13}$/.test(code13)) {
    return false;
  }
  const expectedCheck = calculateEan13Checksum(code13.substring(0, 12));
  const checkChar = code13[12];
  if (!checkChar) return false;
  const actualCheck = parseInt(checkChar, 10);
  return expectedCheck === actualCheck;
}

const DEFAULT_WEIGHT_PREFIXES = ['20', '21', '24', '25', '26', '27', '28', '29'];
const DEFAULT_PRICE_PREFIXES = ['22', '23'];

/**
 * Parses a scanned barcode, resolving direct EAN-13/code matches or EAN-13 variable weight/price scale barcodes.
 * Scale barcode formats supported:
 * Prefix 20-29 (13 digits): PP IIIII WWWWW C
 * - PP: 2-digit scale prefix
 * - IIIII: 5-digit PLU or Item code
 * - WWWWW: 5-digit weight in grams (e.g. 00500 = 0.500 kg) or total price in dinars
 * - C: Checksum digit
 */
export function parseBarcodeOrScale(
  scannedCode: string,
  products: Product[],
  options?: ParseBarcodeOptions
): ParsedScaleBarcodeResult | null {
  if (!scannedCode || typeof scannedCode !== 'string') return null;
  const cleanCode = scannedCode.trim();

  // 1. Direct barcode match: primary retail, additional aliases, structured pack tiers, or wholesale carton
  const primaryOrAdditionalMatch = products.find((p: Product) => {
    const additional = getAdditionalBarcodes(p);
    return p.barcode === cleanCode || additional.includes(cleanCode);
  });
  if (primaryOrAdditionalMatch) {
    return { product: primaryOrAdditionalMatch, qty: 1, isScale: false };
  }

  for (const p of products) {
    const packTier = getPackTiers(p).find(t => t.barcode === cleanCode);
    if (packTier) {
      const tierUnitPrice =
        typeof packTier.unitPriceCents === 'number' && packTier.unitPriceCents > 0
          ? packTier.unitPriceCents / 100
          : typeof packTier.unitPrice === 'number' && packTier.unitPrice > 0
            ? packTier.unitPrice
            : undefined;
      return {
        product: p,
        qty: packTier.units,
        isScale: false,
        matchedTier: 'pack',
        packLabel: packTier.label,
        packUnits: packTier.units,
        packBarcode: cleanCode,
        ...(tierUnitPrice !== undefined ? { customPrice: tierUnitPrice } : {}),
      };
    }

    if (p.wholesaleBarcode && p.wholesaleBarcode.trim() === cleanCode) {
      const units =
        Number.isFinite(Number(p.unitsPerPack)) && Number(p.unitsPerPack) > 1
          ? Math.round(Number(p.unitsPerPack))
          : 1;
      const hasWholesalePrice =
        (typeof p.wholesalePrice === 'number' && p.wholesalePrice > 0) ||
        (typeof p.wholesalePriceCents === 'number' && p.wholesalePriceCents > 0);
      if (units <= 1 && !hasWholesalePrice) {
        return { product: p, qty: 1, isScale: false };
      }
      return {
        product: p,
        qty: units,
        isScale: false,
        matchedTier: 'wholesale',
        isWholesale: hasWholesalePrice,
        packUnits: units,
        packLabel: units > 1 ? `كرتون ×${units}` : 'سعر الجملة',
        packBarcode: cleanCode,
      };
    }
  }

  const weightPrefixes = options?.weightPrefixes?.length
    ? options.weightPrefixes
    : DEFAULT_WEIGHT_PREFIXES;
  const pricePrefixes = options?.pricePrefixes?.length
    ? options.pricePrefixes
    : DEFAULT_PRICE_PREFIXES;
  const allScalePrefixes = [...new Set([...weightPrefixes, ...pricePrefixes])];

  // 2. Scale Barcode: EAN-13 with supported scale prefix
  if (cleanCode.length === 13 && /^\d{13}$/.test(cleanCode)) {
    const prefix = cleanCode.substring(0, 2);

    if (allScalePrefixes.includes(prefix)) {
      if (options?.validateChecksum && !validateEan13Checksum(cleanCode)) {
        return null; // Reject malformed scale barcodes when strict validation is requested
      }

      const itemCode = cleanCode.substring(2, 7);
      const valueStr = cleanCode.substring(7, 12);
      const numValue = parseInt(valueStr, 10);

      if (!isNaN(numValue) && numValue > 0) {
        const scaleProduct = products.find(p => {
          const b = (p.barcode || '').trim();
          return (
            b === itemCode ||
            (b.length === 13 &&
              /^\d{13}$/.test(b) &&
              allScalePrefixes.includes(b.substring(0, 2)) &&
              b.substring(2, 7) === itemCode)
          );
        });

        if (scaleProduct) {
          const isPrice =
            pricePrefixes.includes(prefix) ||
            toProductMetadata(scaleProduct.metadata).scaleBarcodeType === 'price';

          if (isPrice) {
            const sellPriceCents =
              typeof scaleProduct.sellPriceCents === 'number' &&
              Number.isFinite(scaleProduct.sellPriceCents)
                ? Math.round(scaleProduct.sellPriceCents)
                : typeof scaleProduct.sellPrice === 'number' &&
                    Number.isFinite(scaleProduct.sellPrice)
                  ? Math.round(scaleProduct.sellPrice * 100)
                  : 0;
            const totalPriceCents = numValue * 100;
            const qty =
              sellPriceCents > 0
                ? Math.max(1, Math.round((totalPriceCents * 1000) / sellPriceCents)) / 1000
                : 1;
            return { product: scaleProduct, qty, isScale: true, totalPrice: numValue };
          }

          // Weight embedded: convert grams to KG (e.g. 500g -> 0.500 kg)
          const qty = numValue / 1000;
          return { product: scaleProduct, qty, isScale: true };
        }
      }
    }
  }

  return null;
}
