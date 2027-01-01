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

function getEquivalentBarcodeVariants(rawCode) {
  const clean = String(rawCode || '').trim();
  if (!clean) return [];
  const variants = [clean];
  if (/^\d{12}$/.test(clean)) {
    variants.push(`0${clean}`);
  } else if (/^0\d{12}$/.test(clean)) {
    variants.push(clean.slice(1));
  }
  return variants;
}

function formatGs1ExpiryDate(yymmdd) {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = parseInt(yymmdd.slice(0, 2), 10);
  const mm = parseInt(yymmdd.slice(2, 4), 10);
  let dd = parseInt(yymmdd.slice(4, 6), 10);
  if (mm < 1 || mm > 12) return undefined;
  const year = 2000 + yy;
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) dd = lastDay;
  else if (dd < 1 || dd > lastDay) return undefined;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

const GS1_GROUP_SEPARATOR = String.fromCharCode(29);

function parseGs1Barcode(rawCode) {
  let s = String(rawCode || '')
    .trim()
    .replace(/^\](?:C1|e0|d2|Q3)/, '');
  while (s.startsWith(GS1_GROUP_SEPARATOR)) {
    s = s.slice(1);
  }
  if (s.length < 16) return null;

  let gtin14 = '';
  let expiryDate;
  let batchNumber;
  let qty;

  if (s.startsWith('(')) {
    const tokenRe = /\((\d{2,4})\)([^()]+)/g;
    let match;
    while ((match = tokenRe.exec(s)) !== null) {
      const ai = match[1];
      const val = match[2].trim();
      if (ai === '01' && /^\d{14}$/.test(val)) gtin14 = val;
      else if (ai === '17' && /^\d{6}$/.test(val)) expiryDate = formatGs1ExpiryDate(val);
      else if (ai === '10' && val.length > 0 && val.length <= 20) batchNumber = val;
      else if ((ai === '30' || ai === '37') && /^\d{1,8}$/.test(val)) {
        const parsedQty = parseInt(val, 10);
        if (parsedQty > 0) qty = parsedQty;
      } else if (/^310[0-5]$/.test(ai) && /^\d{6}$/.test(val)) {
        const weight = parseInt(val, 10) / 10 ** parseInt(ai[3], 10);
        if (weight > 0) qty = Number(weight.toFixed(3));
      }
    }
  } else if (/^01\d{14}/.test(s)) {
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
        idx += 8;
      } else if (/^310[0-5]$/.test(next4) && /^\d{6}/.test(s.slice(idx + 4, idx + 10))) {
        const weight = parseInt(s.slice(idx + 4, idx + 10), 10) / 10 ** parseInt(next4[3], 10);
        if (weight > 0) qty = Number(weight.toFixed(3));
        idx += 10;
      } else if (next2 === '10') {
        const gsPos = s.indexOf('\x1d', idx + 2);
        const rawBatch = gsPos >= 0 ? s.slice(idx + 2, gsPos) : s.slice(idx + 2);
        if (rawBatch.length > 0 && rawBatch.length <= 20) batchNumber = rawBatch;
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
  return {
    gtin14,
    normalizedBarcode: gtin14.startsWith('0') ? gtin14.slice(1) : gtin14,
    ...(expiryDate ? { expiryDate } : {}),
    ...(batchNumber ? { batchNumber } : {}),
    ...(qty !== undefined ? { qty } : {}),
  };
}

function resolveDirectScannedProductWithDb(db, clean) {
  const variants = getEquivalentBarcodeVariants(clean);
  if (variants.length === 0) return null;

  for (const variant of variants) {
    const byPrimary = db
      .prepare(
        "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND barcode = ? LIMIT 1"
      )
      .get(variant);
    if (byPrimary) {
      return { product: byPrimary, qty: 1, isScale: false, matchedTier: 'retail' };
    }
  }

  // Fallback to packTiers / additionalBarcodes in metadata
  const variantSet = new Set(variants);
  for (const variant of variants) {
    const candidates = db
      .prepare(
        "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND metadata IS NOT NULL AND metadata LIKE ? LIMIT 15"
      )
      .all(`%"${variant}"%`);
    for (const cand of candidates) {
      const meta = safeParseMeta(cand.metadata);
      if (Array.isArray(meta.packTiers)) {
        const tier = meta.packTiers.find(
          t =>
            t &&
            typeof t.barcode === 'string' &&
            variantSet.has(t.barcode.trim()) &&
            Number(t.units) > 0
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
      if (
        Array.isArray(meta.additionalBarcodes) &&
        meta.additionalBarcodes.some(b => variantSet.has(String(b || '').trim()))
      ) {
        return { product: cand, qty: 1, isScale: false, matchedTier: 'retail' };
      }
    }
  }

  for (const variant of variants) {
    const byWholesale = db
      .prepare(
        "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND wholesaleBarcode = ? LIMIT 1"
      )
      .get(variant);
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
  }

  return null;
}

/**
 * Unified product/scale/pack/GS1 barcode resolver shared between desktop LAN phone routes
 * and mobile live-scan endpoints.
 */
function resolveScannedProductWithDb(db, rawBarcode) {
  const clean = String(rawBarcode || '').trim();
  if (!db || !clean) return null;

  const direct = resolveDirectScannedProductWithDb(db, clean);
  if (direct) return direct;

  if (clean.length >= 16) {
    const gs1 = parseGs1Barcode(clean);
    if (gs1) {
      const gs1Match =
        resolveDirectScannedProductWithDb(db, gs1.normalizedBarcode) ||
        resolveDirectScannedProductWithDb(db, gs1.gtin14);
      if (gs1Match) {
        return {
          ...gs1Match,
          qty:
            gs1.qty !== undefined && gs1.qty > 0
              ? Number((gs1Match.qty * gs1.qty).toFixed(3))
              : gs1Match.qty,
          ...(gs1.expiryDate ? { expiryDate: gs1.expiryDate } : {}),
          ...(gs1.batchNumber ? { batchNumber: gs1.batchNumber } : {}),
        };
      }
    }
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
  parseGs1Barcode,
  resolveScannedProductWithDb,
};
