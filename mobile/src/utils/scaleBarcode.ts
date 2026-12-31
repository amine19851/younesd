export interface MobilePackTier {
  barcode: string;
  label: string;
  units: number;
  unitPrice?: number;
  unitPriceCents?: number;
}

export interface MobileExpirySummary {
  nearestExpiry: string | null;
  activeBatchCount: number;
}

export interface MobileCatalogProductLike {
  id: number | string;
  barcode: string;
  wholesaleBarcode?: string;
  unitsPerPack?: number;
  additionalBarcodes?: string[];
  packTiers?: MobilePackTier[];
  name: string;
  sellPriceCents: number;
  wholesalePriceCents?: number;
  unitType?: string;
  scaleBarcodeType?: 'weight' | 'price';
  minStock?: number;
  shopStock?: number;
  warehouseStock?: number;
  expirySummary?: MobileExpirySummary;
  category?: string;
  imageUrl?: string | null;
  updated_at?: string;
}

export interface MobileScaleOptions {
  weightPrefixes?: string[];
  pricePrefixes?: string[];
  validateChecksum?: boolean;
  priceDivisor?: number;
}

export interface MobileResolvedBarcode {
  product: MobileCatalogProductLike;
  qty: number;
  isScale: boolean;
  totalPriceCents?: number;
  packLabel?: string;
}

const DEFAULT_WEIGHT_PREFIXES = ['20', '21', '24', '25', '26', '27', '28', '29'];
const DEFAULT_PRICE_PREFIXES = ['22', '23'];

export function validateMobileEan13Checksum(code13: string): boolean {
  if (!/^\d{13}$/.test(code13)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = parseInt(code13[i]!, 10);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === parseInt(code13[12]!, 10);
}

/**
 * Resolves a scanned barcode offline on the mobile catalog store:
 * supports direct barcode, custom multi-UoM packTiers, wholesaleBarcode, additionalBarcodes,
 * and EAN-13 variable weight/price scale barcodes (prefixes 20-29).
 */
export function resolveMobileScannedBarcode(
  rawBarcode: string,
  productsByBarcode: Record<string, MobileCatalogProductLike>,
  options?: MobileScaleOptions
): MobileResolvedBarcode | null {
  const clean = (rawBarcode || '').trim();
  if (!clean) return null;

  const direct = productsByBarcode[clean];
  if (direct) {
    const packTier = Array.isArray(direct.packTiers)
      ? direct.packTiers.find(t => t.barcode?.trim() === clean && Number(t.units) > 0)
      : undefined;
    if (packTier) {
      const rawUnits = Number(packTier.units);
      const units =
        Number.isFinite(rawUnits) && rawUnits > 0 ? Number(rawUnits.toFixed(3)) : 1;
      const tierTotalCents =
        Number.isFinite(Number(packTier.unitPriceCents)) && Number(packTier.unitPriceCents) > 0
          ? Math.round(Number(packTier.unitPriceCents))
          : Number.isFinite(Number(packTier.unitPrice)) && Number(packTier.unitPrice) > 0
            ? Math.round(Number(packTier.unitPrice) * 100)
            : undefined;
      return {
        product: direct,
        qty: units,
        isScale: false,
        packLabel: packTier.label || `عبوة ×${units}`,
        ...(tierTotalCents !== undefined ? { totalPriceCents: tierTotalCents } : {}),
      };
    }

    if (direct.wholesaleBarcode && direct.wholesaleBarcode.trim() === clean) {
      const units =
        Number.isFinite(Number(direct.unitsPerPack)) && Number(direct.unitsPerPack) > 1
          ? Math.round(Number(direct.unitsPerPack))
          : 1;
      if (units > 1 || (direct.wholesalePriceCents ?? 0) > 0) {
        return {
          product: direct,
          qty: units,
          isScale: false,
          packLabel: units > 1 ? `كرتون ×${units}` : 'سعر الجملة',
        };
      }
    }

    return { product: direct, qty: 1, isScale: false };
  }

  if (!/^\d{13}$/.test(clean)) return null;
  const weightPrefixes = options?.weightPrefixes?.length
    ? options.weightPrefixes
    : DEFAULT_WEIGHT_PREFIXES;
  const pricePrefixes = options?.pricePrefixes?.length
    ? options.pricePrefixes
    : DEFAULT_PRICE_PREFIXES;
  const prefix = clean.slice(0, 2);
  const isWeight = weightPrefixes.includes(prefix);
  const isPrice = pricePrefixes.includes(prefix);
  if (!isWeight && !isPrice) return null;
  if (options?.validateChecksum && !validateMobileEan13Checksum(clean)) return null;

  const itemCode = clean.slice(2, 7);
  const numValue = parseInt(clean.slice(7, 12), 10);
  if (!Number.isFinite(numValue) || numValue <= 0) return null;

  const stripped = String(parseInt(itemCode, 10));
  let matchedProd: MobileCatalogProductLike | undefined =
    productsByBarcode[itemCode] ||
    productsByBarcode[stripped] ||
    productsByBarcode[`PLU:${itemCode}`];

  // Fallback linear scan only for compact in-memory maps (<= 2000 keys) so large catalogs
  // never allocate giant Object.values() arrays on the camera scan hot path.
  if (!matchedProd) {
    const keys = Object.keys(productsByBarcode);
    if (keys.length <= 2000) {
      for (let i = 0; i < keys.length; i++) {
        const p = productsByBarcode[keys[i]!];
        if (!p) continue;
        const bc = (p.barcode || '').trim();
        if (
          bc === itemCode ||
          bc === stripped ||
          (bc.length === 13 && /^\d{13}$/.test(bc) && bc.slice(2, 7) === itemCode)
        ) {
          matchedProd = p;
          break;
        }
      }
    }
  }

  if (!matchedProd) return null;

  const resolvedIsPrice = isPrice || matchedProd.scaleBarcodeType === 'price';
  if (resolvedIsPrice) {
    const divisor =
      Number.isFinite(Number(options?.priceDivisor)) && Number(options?.priceDivisor) > 0
        ? Number(options?.priceDivisor)
        : 1;
    const totalDinars = numValue / divisor;
    const unitSell = (matchedProd.sellPriceCents || 0) / 100;
    const qty = unitSell > 0 ? Number((totalDinars / unitSell).toFixed(3)) : 1;
    return {
      product: matchedProd,
      qty: qty > 0 ? qty : 1,
      isScale: true,
      totalPriceCents: Math.round(totalDinars * 100),
    };
  }

  const weightKg = Number((numValue / 1000).toFixed(3));
  return {
    product: matchedProd,
    qty: weightKg > 0 ? weightKg : 0.001,
    isScale: true,
  };
}
