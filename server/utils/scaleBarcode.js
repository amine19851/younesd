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
  };
  if (!db || typeof db.prepare !== 'function') return defaults;
  try {
    const rows = db
      .prepare(
        "SELECT key, value FROM settings WHERE key IN ('scaleWeightPrefixes', 'scalePricePrefixes', 'scaleValidateChecksum')"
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

  if (isWeight) {
    const weightKg = Number((numValue / 1000).toFixed(3));
    return {
      product,
      qty: weightKg > 0 ? weightKg : 0.001,
      isScale: true,
    };
  }

  const totalPrice = numValue;
  const sellPrice = Number(product.sellPrice) || (Number(product.sellPriceCents) || 0) / 100;
  const computedQty = sellPrice > 0 ? Number((totalPrice / sellPrice).toFixed(3)) : 1;
  return {
    product,
    qty: computedQty > 0 ? computedQty : 1,
    isScale: true,
    totalPrice,
  };
}

module.exports = {
  calculateEan13Checksum,
  validateEan13Checksum,
  getScaleSettings,
  parseScaleBarcodeWithDb,
};
