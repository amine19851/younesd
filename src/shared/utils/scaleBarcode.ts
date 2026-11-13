import type { Product } from '../types';

export interface ParsedScaleBarcodeResult {
  product: Product;
  qty: number;
  isScale: boolean;
  totalPrice?: number;
}

type ProductMetadata = Record<string, unknown> & { additionalBarcodes?: string[] };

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
 * Parses a scanned barcode, resolving direct EAN-13/code matches or EAN-13 variable weight/price scale barcodes.
 * Scale barcode formats supported:
 * Prefix 20-29 (13 digits): PP IIIII WWWWW C
 * - PP: 2-digit scale prefix (20, 21, 22, 23, 24, 25, 26, 27, 28, 29)
 * - IIIII: 5-digit PLU or Item code
 * - WWWWW: 5-digit weight in grams (e.g. 00500 = 0.500 kg)
 * - C: Checksum digit
 */
export function parseBarcodeOrScale(
  scannedCode: string,
  products: Product[]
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

  // 2. Scale Barcode: EAN-13 with prefix 20 to 29 (variable weight or variable price)
  if (cleanCode.length === 13 && /^(20|21|22|23|24|25|26|27|28|29)/.test(cleanCode)) {
    const prefix = cleanCode.substring(0, 2);
    const itemCode = cleanCode.substring(2, 7);
    const valueStr = cleanCode.substring(7, 12);
    const numValue = parseInt(valueStr, 10);

    if (!isNaN(numValue) && numValue > 0) {
      const scaleProduct = products.find(p => {
        const b = (p.barcode || '').trim();
        return (
          b === itemCode ||
          (b.length === 13 &&
            /^(20|21|22|23|24|25|26|27|28|29)/.test(b) &&
            b.substring(2, 7) === itemCode)
        );
      });

      if (scaleProduct) {
        const isPrice =
          prefix === '22' ||
          prefix === '23' ||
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

  return null;
}
