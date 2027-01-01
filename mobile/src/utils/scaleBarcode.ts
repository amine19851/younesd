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
const GS1_GROUP_SEPARATOR = String.fromCharCode(29);

export function getEquivalentBarcodeCandidates(rawCode: string): string[] {
  const clean = (rawCode || '').trim();
  if (!clean) return [];
  const out = [clean];
  if (/^\d{12}$/.test(clean)) {
    out.push(`0${clean}`);
  } else if (/^0\d{12}$/.test(clean)) {
    out.push(clean.slice(1));
  }
  return out;
}

function areMobileBarcodesEquivalent(a?: string | null, b?: string | null): boolean {
  const left = typeof a === 'string' ? a.trim() : '';
  const right = typeof b === 'string' ? b.trim() : '';
  if (!left || !right) return false;
  if (left === right) return true;
  if (/^\d{12}$/.test(left) && /^0\d{12}$/.test(right)) return `0${left}` === right;
  if (/^\d{12}$/.test(right) && /^0\d{12}$/.test(left)) return `0${right}` === left;
  return false;
}

function extractGs1MobileGtinAndQty(rawCode: string): { candidates: string[]; qty?: number } | null {
  let s = (rawCode || '').trim().replace(/^\](?:C1|e0|d2|Q3)/, '');
  while (s.startsWith(GS1_GROUP_SEPARATOR)) {
    s = s.slice(1);
  }
  if (s.length < 16) return null;

  let gtin14 = '';
  let qty: number | undefined;

  if (s.startsWith('(')) {
    const tokenRe = /\((\d{2,4})\)([^()]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(s)) !== null) {
      const ai = match[1]!;
      const val = match[2]!.trim();
      if (ai === '01' && /^\d{14}$/.test(val)) {
        gtin14 = val;
      } else if ((ai === '30' || ai === '37') && /^\d{1,8}$/.test(val)) {
        const parsedQty = parseInt(val, 10);
        if (parsedQty > 0) qty = parsedQty;
      } else if (/^310[0-5]$/.test(ai) && /^\d{6}$/.test(val)) {
        const decimals = parseInt(ai[3]!, 10);
        const weight = parseInt(val, 10) / 10 ** decimals;
        if (weight > 0) qty = Number(weight.toFixed(3));
      }
    }
  } else if (/^01\d{14}/.test(s)) {
    gtin14 = s.slice(2, 16);
    let idx = 16;
    while (idx < s.length) {
      if (s[idx] === GS1_GROUP_SEPARATOR) {
        idx += 1;
        continue;
      }
      const next2 = s.slice(idx, idx + 2);
      const next4 = s.slice(idx, idx + 4);
      if ((next2 === '17' || next2 === '11') && /^\d{6}/.test(s.slice(idx + 2, idx + 8))) {
        idx += 8;
      } else if (/^310[0-5]$/.test(next4) && /^\d{6}/.test(s.slice(idx + 4, idx + 10))) {
        const decimals = parseInt(next4[3]!, 10);
        const weight = parseInt(s.slice(idx + 4, idx + 10), 10) / 10 ** decimals;
        if (weight > 0) qty = Number(weight.toFixed(3));
        idx += 10;
      } else if (next2 === '10') {
        const gsPos = s.indexOf(GS1_GROUP_SEPARATOR, idx + 2);
        idx = gsPos >= 0 ? gsPos + 1 : s.length;
      } else if (next2 === '30' || next2 === '37') {
        const gsPos = s.indexOf(GS1_GROUP_SEPARATOR, idx + 2);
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
  const candidateSet = new Set<string>([gtin14]);
  const ean13 = gtin14.startsWith('0') ? gtin14.slice(1) : gtin14;
  for (const c of getEquivalentBarcodeCandidates(ean13)) {
    candidateSet.add(c);
  }
  return { candidates: Array.from(candidateSet), ...(qty !== undefined ? { qty } : {}) };
}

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

function buildDirectResolution(
  direct: MobileCatalogProductLike,
  matchedCode: string
): MobileResolvedBarcode {
  const packTier = Array.isArray(direct.packTiers)
    ? direct.packTiers.find(
        t => areMobileBarcodesEquivalent(t.barcode, matchedCode) && Number(t.units) > 0
      )
    : undefined;
  if (packTier) {
    const rawUnits = Number(packTier.units);
    const units = Number.isFinite(rawUnits) && rawUnits > 0 ? Number(rawUnits.toFixed(3)) : 1;
    const tierTotalCents =
      Number.isFinite(Number(packTier.unitPriceCents)) && Number(packTier.unitPriceCents) > 0
        ? Math.round(Number(packTier.unitPriceCents) * units)
        : Number.isFinite(Number(packTier.unitPrice)) && Number(packTier.unitPrice) > 0
          ? Math.round(Number(packTier.unitPrice) * 100 * units)
          : undefined;
    return {
      product: direct,
      qty: units,
      isScale: false,
      packLabel: packTier.label || `عبوة ×${units}`,
      ...(tierTotalCents !== undefined ? { totalPriceCents: tierTotalCents } : {}),
    };
  }

  if (direct.wholesaleBarcode && areMobileBarcodesEquivalent(direct.wholesaleBarcode, matchedCode)) {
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

/**
 * Resolves a scanned barcode offline on the mobile catalog store:
 * supports direct barcode, symmetric UPC-A <-> EAN-13, GS1-128, custom multi-UoM packTiers,
 * wholesaleBarcode, additionalBarcodes, and EAN-13 variable weight/price scale barcodes (prefixes 20-29).
 */
export function resolveMobileScannedBarcode(
  rawBarcode: string,
  productsByBarcode: Record<string, MobileCatalogProductLike>,
  options?: MobileScaleOptions
): MobileResolvedBarcode | null {
  const clean = (rawBarcode || '').trim();
  if (!clean) return null;

  for (const candidate of getEquivalentBarcodeCandidates(clean)) {
    const direct = productsByBarcode[candidate];
    if (direct) {
      return buildDirectResolution(direct, candidate);
    }
  }

  if (clean.length >= 16) {
    const gs1 = extractGs1MobileGtinAndQty(clean);
    if (gs1) {
      for (const candidate of gs1.candidates) {
        const matched = productsByBarcode[candidate];
        if (matched) {
          const base = buildDirectResolution(matched, candidate);
          return {
            ...base,
            ...(gs1.qty !== undefined && gs1.qty > 0 ? { qty: gs1.qty } : {}),
          };
        }
      }
    }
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
