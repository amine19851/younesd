const { hasColumn } = require('./inventoryAdjustmentLedger');
const { parseMetadataObject } = require('./compositeReturnService');

/**
 * Resolves a product by primary barcode, wholesaleBarcode, or metadata.additionalBarcodes.
 */
function findProductByBarcode(db, barcode) {
  if (!barcode) return null;
  let product = db
    .prepare('SELECT * FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1')
    .get(barcode, barcode);

  if (!product) {
    const candidateProducts = db
      .prepare('SELECT * FROM products WHERE metadata IS NOT NULL AND metadata LIKE ? LIMIT 20')
      .all(`%"${barcode}"%`);
    for (const cand of candidateProducts) {
      const meta = parseMetadataObject(cand.metadata);
      if (Array.isArray(meta.additionalBarcodes) && meta.additionalBarcodes.includes(barcode)) {
        product = cand;
        break;
      }
    }
  }

  return product || null;
}

/**
 * Detects whether shop stock moved between the mobile count timestamp/baseline and approval time.
 */
function detectStaleMobileCount(db, countRow, product) {
  const currentStock = Number(product?.shopStock || 0);
  const baselineStock =
    hasColumn(db, 'pending_mobile_counts', 'baseline_stock') &&
    countRow?.baseline_stock !== null &&
    countRow?.baseline_stock !== undefined
      ? Number(countRow.baseline_stock)
      : null;

  const baselineLedgerId =
    hasColumn(db, 'pending_mobile_counts', 'baseline_ledger_id') &&
    countRow?.baseline_ledger_id !== null &&
    countRow?.baseline_ledger_id !== undefined
      ? Number(countRow.baseline_ledger_id)
      : null;

  if (baselineLedgerId !== null) {
    const postCountLedgerMove = db
      .prepare(
        `SELECT id, voucher_type, voucher_ref, qty_change, posting_date
         FROM stock_ledger
         WHERE product_id = ? AND location = 'shop' AND id > ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(product.id, baselineLedgerId);
    if (postCountLedgerMove) {
      return {
        stale: true,
        reason: 'LEDGER_MOVEMENT_AFTER_COUNT_INGEST',
        latestMovement: postCountLedgerMove,
        baselineStock,
        currentStock,
      };
    }
  }

  if (countRow?.created_at != null && Number.isFinite(Number(countRow.created_at))) {
    const scanCreatedAtMs = Number(countRow.created_at) * 1000;
    const recentShopLedgerMoves = db
      .prepare(
        `SELECT id, voucher_type, voucher_ref, qty_change, posting_date
         FROM stock_ledger
         WHERE product_id = ? AND location = 'shop'
         ORDER BY id DESC
         LIMIT 15`
      )
      .all(product.id);
    const offlineGapMove = recentShopLedgerMoves.find(mv => {
      const raw = String(mv?.posting_date || '').trim();
      if (!raw) return false;
      const ms = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw)
        ? Date.parse(!raw.includes('T') && raw.includes(' ') ? raw.replace(' ', 'T') : raw)
        : new Date(raw.includes('T') ? raw : raw.replace(' ', 'T')).getTime();
      return Number.isFinite(ms) && ms > scanCreatedAtMs;
    });
    if (offlineGapMove) {
      return {
        stale: true,
        reason: 'LEDGER_MOVEMENT_AFTER_SCAN_TIME',
        latestMovement: offlineGapMove,
        baselineStock,
        currentStock,
      };
    }
  }

  if (baselineStock !== null && Math.abs(currentStock - baselineStock) > 1e-6) {
    return {
      stale: true,
      reason: 'STOCK_CHANGED_SINCE_COUNT',
      latestMovement: null,
      baselineStock,
      currentStock,
    };
  }

  return {
    stale: false,
    baselineStock,
    currentStock,
  };
}

module.exports = {
  findProductByBarcode,
  detectStaleMobileCount,
};
