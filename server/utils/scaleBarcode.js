const { readMoneyCents } = require('../money');

function calculateEan13Checksum(first12) {
  const clean = String(first12 || '').trim();
  if (!/^\d{12}$/.test(clean)) return -1;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(clean[i], 10);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return (10 - (sum % 10)) % 10;
}

function validateEan13Checksum(ean13) {
  const clean = String(ean13 || '').trim();
  if (!/^\d{13}$/.test(clean)) return false;
  const expected = calculateEan13Checksum(clean.slice(0, 12));
  return expected !== -1 && expected === parseInt(clean[12], 10);
}

const DEFAULT_WEIGHT_PREFIXES = ['20', '21', '24', '25', '26', '27', '28', '29'];
const DEFAULT_PRICE_PREFIXES = ['22', '23'];

function parsePrefixCsv(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  const parsed = raw
    .split(',')
    .map(s => s.trim())
    .filter(s => /^\d{2}$/.test(s));
  return parsed.length > 0 ? parsed : fallback;
}

function getScaleSettings(db) {
  const defaults = {
    weightPrefixes: DEFAULT_WEIGHT_PREFIXES,
    pricePrefixes: DEFAULT_PRICE_PREFIXES,
    validateChecksum: false,
    priceDivisor: 1,
  };
  if (!db || typeof db.prepare !== 'function') return defaults;
  try {
    const rows = db
      .prepare(
        "SELECT key, value FROM settings WHERE key IN ('scaleWeightPrefixes', 'scalePricePrefixes', 'scaleValidateChecksum', 'scalePriceDivisor')"
      )
      .all();
    for (const row of rows) {
      if (row.key === 'scaleWeightPrefixes') {
        defaults.weightPrefixes = parsePrefixCsv(row.value, DEFAULT_WEIGHT_PREFIXES);
      } else if (row.key === 'scalePricePrefixes') {
        defaults.pricePrefixes = parsePrefixCsv(row.value, DEFAULT_PRICE_PREFIXES);
      } else if (row.key === 'scaleValidateChecksum') {
        defaults.validateChecksum =
          row.value === true || row.value === 'true' || row.value === '1' || row.value === 1;
      } else if (row.key === 'scalePriceDivisor') {
        const parsed = Number(row.value);
        if (Number.isFinite(parsed) && parsed > 0) {
          defaults.priceDivisor = parsed;
        }
      }
    }
  } catch {
    // Fallback to defaults if settings table is unavailable
  }
  return defaults;
}

function findProductByScaleItemCode(db, itemCode) {
  if (!db || !itemCode) return null;
  const cleanCode = String(itemCode).trim();
  const strippedCode = String(parseInt(cleanCode, 10));

  const direct = db
    .prepare(
      `SELECT * FROM products
       WHERE (status IS NULL OR status != 'deleted')
         AND (barcode = ? OR barcode = ? OR wholesaleBarcode = ?)
       LIMIT 1`
    )
    .get(cleanCode, strippedCode, cleanCode);
  if (direct) return direct;

  const paddedCandidates = db
    .prepare(
      `SELECT * FROM products
       WHERE (status IS NULL OR status != 'deleted')
         AND (barcode LIKE ? OR (length(barcode) = 13 AND substr(barcode, 3, 5) = ?))
       LIMIT 10`
    )
    .all(`%${cleanCode}`, cleanCode);

  for (const cand of paddedCandidates) {
    const bc = String(cand.barcode || '').trim();
    if (bc === cleanCode || bc.slice(-cleanCode.length) === cleanCode) {
      return cand;
    }
    if (bc.length === 13 && bc.slice(2, 7) === cleanCode) {
      return cand;
    }
  }
  return null;
}

/**
 * Attempts to resolve a 13-digit variable-measure scale barcode against the products table.
 * Returns { product, qty, isScale: true, totalPrice } or null.
 */
function parseScaleBarcodeWithDb(db, rawBarcode) {
  const clean = String(rawBarcode || '').trim();
  if (!/^\d{13}$/.test(clean)) return null;

  const opts = getScaleSettings(db);
  if (opts.validateChecksum && !validateEan13Checksum(clean)) {
    return null;
  }

  const prefix = clean.slice(0, 2);
  const isWeight = opts.weightPrefixes.includes(prefix);
  const isPrice = opts.pricePrefixes.includes(prefix);
  if (!isWeight && !isPrice) return null;

  const itemCode = clean.slice(2, 7);
  const numValue = parseInt(clean.slice(7, 12), 10);
  if (!Number.isFinite(numValue) || numValue <= 0) return null;

  const product = findProductByScaleItemCode(db, itemCode);
  if (!product) return null;

  const meta = safeParseMeta(product.metadata);
  const resolvedIsPrice = isPrice || meta.scaleBarcodeType === 'price';

  if (!resolvedIsPrice) {
    const weightKg = Number((numValue / 1000).toFixed(3));
    return {
      product,
      qty: weightKg > 0 ? weightKg : 0.001,
      isScale: true,
    };
  }

  const divisor =
    Number.isFinite(opts.priceDivisor) && opts.priceDivisor > 0 ? opts.priceDivisor : 1;
  const totalPrice = Number((numValue / divisor).toFixed(2));
  const totalPriceCents = Math.round(totalPrice * 100);
  const sellPriceCents = readMoneyCents(product, 'sellPriceCents', 'sellPrice');
  const qty =
    sellPriceCents > 0
      ? Math.max(1, Math.round((totalPriceCents * 1000) / sellPriceCents)) / 1000
      : 1;
  return {
    product,
    qty,
    isScale: true,
    totalPrice,
    totalPriceCents,
  };
}

function safeParseMeta(rawMeta) {
  if (!rawMeta) return {};
  if (typeof rawMeta === 'object' && !Array.isArray(rawMeta)) return rawMeta;
  if (typeof rawMeta === 'string') {
    try {
      const parsed = JSON.parse(rawMeta);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function buildPackMatch(product, packBarcode, packInfo) {
  const units = Math.max(1, Math.round(Number(packInfo.units) || 1));
  const label = packInfo.label || (units > 1 ? `كرتون ×${units}` : 'سعر الجملة');
  return {
    product,
    qty: units,
    isScale: false,
    matchedTier: packInfo.matchedTier,
    packParsed: {
      qty: units,
      isWholesale: Boolean(packInfo.isWholesale),
      packLabel: label,
      packUnits: units,
      packBarcode,
      ...(packInfo.customPrice !== undefined ? { customPrice: packInfo.customPrice } : {}),
    },
  };
}

/**
 * Unified product/scale/pack barcode resolver shared between desktop LAN phone routes
 * and mobile live-scan endpoints.
 */
function resolveScannedProductWithDb(db, rawBarcode) {
  const clean = String(rawBarcode || '').trim();
  if (!db || !clean) return null;

  const byPrimary = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND barcode = ? LIMIT 1"
    )
    .get(clean);
  if (byPrimary) {
    return { product: byPrimary, qty: 1, isScale: false, matchedTier: 'retail' };
  }

  // Fallback to packTiers / additionalBarcodes in metadata
  const candidates = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND metadata IS NOT NULL AND metadata LIKE ? LIMIT 15"
    )
    .all(`%"${clean}"%`);
  for (const cand of candidates) {
    const meta = safeParseMeta(cand.metadata);
    if (Array.isArray(meta.packTiers)) {
      const tier = meta.packTiers.find(
        t => t && typeof t.barcode === 'string' && t.barcode.trim() === clean && Number(t.units) > 0
      );
      if (tier) {
        const unitPrice =
          typeof tier.unitPriceCents === 'number' && tier.unitPriceCents > 0
            ? tier.unitPriceCents / 100
            : typeof tier.unitPrice === 'number' && tier.unitPrice > 0
              ? tier.unitPrice
              : undefined;
        return buildPackMatch(cand, clean, {
          matchedTier: 'pack',
          units: tier.units,
          label: tier.label || `عبوة ×${Math.round(Number(tier.units))}`,
          isWholesale: false,
          customPrice: unitPrice,
        });
      }
    }
    if (Array.isArray(meta.additionalBarcodes) && meta.additionalBarcodes.includes(clean)) {
      return { product: cand, qty: 1, isScale: false, matchedTier: 'retail' };
    }
  }

  const byWholesale = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND wholesaleBarcode = ? LIMIT 1"
    )
    .get(clean);
  if (byWholesale) {
    const units =
      Number.isFinite(Number(byWholesale.unitsPerPack)) && Number(byWholesale.unitsPerPack) > 1
        ? Math.round(Number(byWholesale.unitsPerPack))
        : 1;
    const hasWholesalePrice =
      (Number(byWholesale.wholesalePriceCents) || 0) > 0 ||
      (Number(byWholesale.wholesalePrice) || 0) > 0;
    if (units <= 1 && !hasWholesalePrice) {
      return { product: byWholesale, qty: 1, isScale: false, matchedTier: 'retail' };
    }
    return buildPackMatch(byWholesale, clean, {
      matchedTier: 'wholesale',
      units,
      isWholesale: hasWholesalePrice,
    });
  }

  const scaleMatch = parseScaleBarcodeWithDb(db, clean);
  if (scaleMatch?.product) {
    return {
      product: scaleMatch.product,
      qty: scaleMatch.qty,
      isScale: true,
      totalPrice: scaleMatch.totalPrice,
      scaleParsed: {
        qty: scaleMatch.qty,
        totalPrice: scaleMatch.totalPrice,
        isScale: true,
        barcode: clean,
      },
    };
  }

  return null;
}

module.exports = {
  calculateEan13Checksum,
  validateEan13Checksum,
  getScaleSettings,
  parseScaleBarcodeWithDb,
  resolveScannedProductWithDb,
};
