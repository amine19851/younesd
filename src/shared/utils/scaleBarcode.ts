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
  expiryDate?: string;
  batchNumber?: string;
}

export interface ParseBarcodeOptions {
  weightPrefixes?: string[];
  pricePrefixes?: string[];
  priceDivisor?: number;
  validateChecksum?: boolean;
}

export interface ParsedGs1Barcode {
  gtin14: string;
  normalizedBarcode: string;
  expiryDate?: string;
  batchNumber?: string;
  qty?: number;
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
 * Symmetric barcode equivalence supporting exact match plus standard
 * UPC-A (12 digits) <-> EAN-13 (leading '0' + 12 digits) equivalence.
 */
export function areBarcodesEquivalent(a?: string | null, b?: string | null): boolean {
  const left = typeof a === 'string' ? a.trim() : '';
  const right = typeof b === 'string' ? b.trim() : '';
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length === 12 && right.length === 13 && right[0] === '0' && /^\d{12}$/.test(left)) {
    return `0${left}` === right;
  }
  if (right.length === 12 && left.length === 13 && left[0] === '0' && /^\d{12}$/.test(right)) {
    return `0${right}` === left;
  }
  return false;
}

function formatGs1ExpiryDate(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = parseInt(yymmdd.slice(0, 2), 10);
  const mm = parseInt(yymmdd.slice(2, 4), 10);
  let dd = parseInt(yymmdd.slice(4, 6), 10);
  if (mm < 1 || mm > 12) return undefined;
  const year = 2000 + yy;
  const lastDayOfMonth = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) {
    dd = lastDayOfMonth;
  } else if (dd < 1 || dd > lastDayOfMonth) {
    return undefined;
  }
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

const GS1_GROUP_SEPARATOR = String.fromCharCode(29);

/**
 * Parses GS1-128 / EAN-128 barcodes in either human-readable parenthesized format
 * `(01)06130001234567(17)261231(10)LOT42` or raw scanner AIM/FNC1 format
 * `]C101061300012345671726123110LOT42` (`\x1d` separated).
 */
export function parseGs1Barcode(rawCode: string): ParsedGs1Barcode | null {
  if (!rawCode || typeof rawCode !== 'string') return null;
  let s = rawCode.trim().replace(/^\](?:C1|e0|d2|Q3)/, '');
  while (s.startsWith(GS1_GROUP_SEPARATOR)) {
    s = s.slice(1);
  }
  if (s.length < 16) return null;

  let gtin14 = '';
  let expiryDate: string | undefined;
  let batchNumber: string | undefined;
  let qty: number | undefined;

  if (s.startsWith('(')) {
    const tokenRe = /\((\d{2,4})\)([^()]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(s)) !== null) {
      const ai = match[1]!;
      const val = match[2]!.trim();
      if (ai === '01' && /^\d{14}$/.test(val)) {
        gtin14 = val;
      } else if (ai === '17' && /^\d{6}$/.test(val)) {
        expiryDate = formatGs1ExpiryDate(val);
      } else if (ai === '10' && val.length > 0 && val.length <= 20) {
        batchNumber = val;
      } else if ((ai === '30' || ai === '37') && /^\d{1,8}$/.test(val)) {
        const parsedQty = parseInt(val, 10);
        if (parsedQty > 0) qty = parsedQty;
      } else if (/^310[0-5]$/.test(ai) && /^\d{6}$/.test(val)) {
        const decimals = parseInt(ai[3]!, 10);
        const weight = parseInt(val, 10) / 10 ** decimals;
        if (weight > 0) qty = Number(weight.toFixed(3));
      }
    }
  } else if (s.startsWith('01') && /^01\d{14}/.test(s)) {
    gtin14 = s.slice(2, 16);
    let idx = 16;
    while (idx < s.length) {
      if (s[idx] === '\x1d') {
        idx++;
        continue;
      }
      const next2 = s.slice(idx, idx + 2);
      const next4 = s.slice(idx, idx + 4);
      if (next2 === '17' && /^\d{6}/.test(s.slice(idx + 2, idx + 8))) {
        expiryDate = formatGs1ExpiryDate(s.slice(idx + 2, idx + 8));
        idx += 8;
      } else if (next2 === '11' && /^\d{6}/.test(s.slice(idx + 2, idx + 8))) {
        // Production date — skip cleanly
        idx += 8;
      } else if (/^310[0-5]$/.test(next4) && /^\d{6}/.test(s.slice(idx + 4, idx + 10))) {
        const decimals = parseInt(next4[3]!, 10);
        const weight = parseInt(s.slice(idx + 4, idx + 10), 10) / 10 ** decimals;
        if (weight > 0) qty = Number(weight.toFixed(3));
        idx += 10;
      } else if (next2 === '10') {
        const gsPos = s.indexOf('\x1d', idx + 2);
        const rawBatch = gsPos >= 0 ? s.slice(idx + 2, gsPos) : s.slice(idx + 2);
        if (rawBatch.length > 0 && rawBatch.length <= 20) {
          batchNumber = rawBatch;
        }
        idx = gsPos >= 0 ? gsPos + 1 : s.length;
      } else if (next2 === '30' || next2 === '37') {
        const gsPos = s.indexOf('\x1d', idx + 2);
        const rawCount = gsPos >= 0 ? s.slice(idx + 2, gsPos) : s.slice(idx + 2);
        if (/^\d{1,8}$/.test(rawCount)) {
          const parsedQty = parseInt(rawCount, 10);
          if (parsedQty > 0) qty = parsedQty;
        }
        idx = gsPos >= 0 ? gsPos + 1 : s.length;
      } else {
        break;
      }
    }
  }

  if (!gtin14) return null;
  const normalizedBarcode = gtin14.startsWith('0') ? gtin14.slice(1) : gtin14;
  return {
    gtin14,
    normalizedBarcode,
    ...(expiryDate ? { expiryDate } : {}),
    ...(batchNumber ? { batchNumber } : {}),
    ...(qty !== undefined ? { qty } : {}),
  };
}

function resolveDirectProductMatch(
  cleanCode: string,
  products: Product[]
): ParsedScaleBarcodeResult | null {
  const primaryOrAdditionalMatch = products.find((p: Product) => {
    const additional = getAdditionalBarcodes(p);
    return (
      areBarcodesEquivalent(p.barcode, cleanCode) ||
      additional.some(b => areBarcodesEquivalent(b, cleanCode))
    );
  });
  if (primaryOrAdditionalMatch) {
    return { product: primaryOrAdditionalMatch, qty: 1, isScale: false };
  }

  for (const p of products) {
    const packTier = getPackTiers(p).find(t => areBarcodesEquivalent(t.barcode, cleanCode));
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

    if (p.wholesaleBarcode && areBarcodesEquivalent(p.wholesaleBarcode, cleanCode)) {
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

  return null;
}

/**
 * Parses a scanned barcode, resolving direct EAN-13/UPC-A/code matches, GS1-128 barcodes,
 * or EAN-13 variable weight/price scale barcodes.
 * Scale barcode formats supported:
 * Prefix 20-29 (13 digits): PP IIIII WWWWW C
 * - PP: 2-digit scale prefix
 * - IIIII: 5-digit PLU or Item code (supports leading-zero stripping: "00123" <-> "123")
 * - WWWWW: 5-digit weight in grams (e.g. 00500 = 0.500 kg) or total price divided by `priceDivisor`
 * - C: Checksum digit
 */
export function parseBarcodeOrScale(
  scannedCode: string,
  products: Product[],
  options?: ParseBarcodeOptions
): ParsedScaleBarcodeResult | null {
  if (!scannedCode || typeof scannedCode !== 'string') return null;
  const cleanCode = scannedCode.trim();
  if (!cleanCode) return null;

  // 1. Direct barcode match: primary retail, additional aliases, pack tiers, wholesale, UPC-A <-> EAN-13
  const directMatch = resolveDirectProductMatch(cleanCode, products);
  if (directMatch) return directMatch;

  // 1b. GS1-128 / EAN-128 match ((01) GTIN + optional (17) Expiry + (10) Batch + (30)/(37)/(310n) Qty)
  if (cleanCode.length >= 16) {
    const gs1 = parseGs1Barcode(cleanCode);
    if (gs1) {
      const gs1Base =
        resolveDirectProductMatch(gs1.normalizedBarcode, products) ||
        resolveDirectProductMatch(gs1.gtin14, products);
      if (gs1Base) {
        return {
          ...gs1Base,
          qty:
            gs1.qty !== undefined && gs1.qty > 0
              ? Number((gs1Base.qty * gs1.qty).toFixed(3))
              : gs1Base.qty,
          ...(gs1.expiryDate ? { expiryDate: gs1.expiryDate } : {}),
          ...(gs1.batchNumber ? { batchNumber: gs1.batchNumber } : {}),
        };
      }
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
      const strippedItemCode = String(parseInt(itemCode, 10));
      const valueStr = cleanCode.substring(7, 12);
      const numValue = parseInt(valueStr, 10);

      if (!isNaN(numValue) && numValue > 0) {
        const scaleProduct = products.find(p => {
          const b = (p.barcode || '').trim();
          return (
            b === itemCode ||
            b === strippedItemCode ||
            b.toUpperCase() === `PLU:${itemCode}` ||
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
            const divisor =
              typeof options?.priceDivisor === 'number' &&
              Number.isFinite(options.priceDivisor) &&
              options.priceDivisor > 0
                ? options.priceDivisor
                : 1;
            const totalPrice = Number((numValue / divisor).toFixed(2));
            const totalPriceCents = Math.round(totalPrice * 100);
            const sellPriceCents =
              typeof scaleProduct.sellPriceCents === 'number' &&
              Number.isFinite(scaleProduct.sellPriceCents)
                ? Math.round(scaleProduct.sellPriceCents)
                : typeof scaleProduct.sellPrice === 'number' &&
                    Number.isFinite(scaleProduct.sellPrice)
                  ? Math.round(scaleProduct.sellPrice * 100)
                  : 0;
            const qty =
              sellPriceCents > 0
                ? Math.max(1, Math.round((totalPriceCents * 1000) / sellPriceCents)) / 1000
                : 1;
            return { product: scaleProduct, qty, isScale: true, totalPrice };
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
