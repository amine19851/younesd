const { hasColumn } = require('./inventoryAdjustmentLedger');
const { parseMetadataObject } = require('./compositeReturnService');

/**
 * Resolves an active (non-deleted) product by primary barcode, wholesaleBarcode,
 * metadata.additionalBarcodes, or metadata.packTiers.
 */
function findProductByBarcode(db, barcode) {
  const cleanBarcode =
    typeof barcode === 'string' || typeof barcode === 'number' ? String(barcode).trim() : '';
  if (!cleanBarcode) return null;

  let product = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND (barcode = ? OR wholesaleBarcode = ?) LIMIT 1"
    )
    .get(cleanBarcode, cleanBarcode);

  if (!product) {
    const escapedForLike = cleanBarcode
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_');
    const candidateProducts = db
      .prepare(
        "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND metadata IS NOT NULL AND metadata LIKE ? ESCAPE '\\'"
      )
      .all(`%${escapedForLike}%`);

    for (const cand of candidateProducts) {
      const meta = parseMetadataObject(cand.metadata);
      const matchesAdditional =
        Array.isArray(meta.additionalBarcodes) &&
        meta.additionalBarcodes.some(b => typeof b === 'string' && b.trim() === cleanBarcode);
      const matchesPackTier =
        Array.isArray(meta.packTiers) &&
        meta.packTiers.some(
          t => t && typeof t.barcode === 'string' && t.barcode.trim() === cleanBarcode
        );
      if (matchesAdditional || matchesPackTier) {
        product = cand;
        break;
      }
    }
  }

  return product || null;
}

/**
 * Detects whether shop/warehouse stock moved between the mobile count timestamp/baseline and approval time.
 */
function detectStaleMobileCount(db, countRow, product) {
  const location = countRow?.location === 'warehouse' ? 'warehouse' : 'shop';
  const currentStock = Number(
    location === 'warehouse' ? product?.warehouseStock || 0 : product?.shopStock || 0
  );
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
         WHERE product_id = ? AND location = ? AND id > ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(product.id, location, baselineLedgerId);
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
    const recentLedgerMoves = db
      .prepare(
        `SELECT id, voucher_type, voucher_ref, qty_change, posting_date
         FROM stock_ledger
         WHERE product_id = ? AND location = ?
         ORDER BY id DESC
         LIMIT 15`
      )
      .all(product.id, location);
    const offlineGapMove = recentLedgerMoves.find(mv => {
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
