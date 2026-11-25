import type { Product } from '../types';

export interface ParsedScaleBarcodeResult {
  product: Product;
  qty: number;
  isScale: boolean;
  totalPrice?: number;
}

export interface ParseBarcodeOptions {
  weightPrefixes?: string[];
  pricePrefixes?: string[];
  validateChecksum?: boolean;
}

type ProductMetadata = Record<string, unknown> & {
  additionalBarcodes?: string[];
  scaleBarcodeType?: 'weight' | 'price';
};

function toProductMetadata(metadata: unknown): ProductMetadata {
  if (!metadata) return {};
  if (typeof metadata === 'object') return metadata as ProductMetadata;
  if (typeof metadata === 'string') {
    try {
      return JSON.parse(metadata) as ProductMetadata;
    } catch {
      return {};
    }
  }
  return {};
}

function getAdditionalBarcodes(product: Product): string[] {
  const additional = toProductMetadata(product.metadata).additionalBarcodes;
  return Array.isArray(additional)
    ? additional.filter((b): b is string => typeof b === 'string')
    : [];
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

  // 1. Direct barcode match (standard barcode, wholesale barcode, additional barcodes)
  const directMatch = products.find((p: Product) => {
    const additional = getAdditionalBarcodes(p);
    return (
      p.barcode === cleanCode || p.wholesaleBarcode === cleanCode || additional.includes(cleanCode)
    );
  });

  if (directMatch) {
    return { product: directMatch, qty: 1, isScale: false };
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
            const unitPrice =
              scaleProduct.sellPrice ||
              (scaleProduct.sellPriceCents ? scaleProduct.sellPriceCents / 100 : 0);
            const qty = unitPrice > 0 ? Number((numValue / unitPrice).toFixed(3)) : 1;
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
