const { hasColumn } = require('./inventoryAdjustmentLedger');
const { parseMetadataObject } = require('./compositeReturnService');
const { isCompositeProductRow } = require('./barcodeUniquenessService');

/**
 * Resolves an active (non-deleted, non-archived, non-composite) product by primary barcode,
 * wholesaleBarcode, metadata.additionalBarcodes, or metadata.packTiers.
 */
function findProductByBarcode(db, barcode) {
  const cleanBarcode =
    typeof barcode === 'string' || typeof barcode === 'number' ? String(barcode).trim() : '';
  if (!cleanBarcode) return null;

  let product = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status NOT IN ('deleted', 'archived')) AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true')) AND (barcode = ? OR wholesaleBarcode = ?) LIMIT 1"
    )
    .get(cleanBarcode, cleanBarcode);

  if (!product) {
    const escapedForLike = cleanBarcode
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_');
    const candidateProducts = db
      .prepare(
        "SELECT * FROM products WHERE (status IS NULL OR status NOT IN ('deleted', 'archived')) AND metadata IS NOT NULL AND metadata LIKE ? ESCAPE '\\'"
      )
      .all(`%${escapedForLike}%`);

    for (const cand of candidateProducts) {
      if (isCompositeProductRow(cand)) continue;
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

function parseLedgerTimestampMs(raw) {
  const str = String(raw || '').trim();
  if (!str) return NaN;
  if (/(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)) {
    return Date.parse(!str.includes('T') && str.includes(' ') ? str.replace(' ', 'T') : str);
  }
  return new Date(str.includes('T') ? str : str.replace(' ', 'T')).getTime();
}

/**
 * Detects whether shop/warehouse stock moved between the mobile count timestamp/baseline and approval time.
 * Also computes `netAfterScan` and `historicalBaseline` (stock at scan time) so concurrent POS sales can be preserved.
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

  const hasScanTime = countRow?.created_at != null && Number.isFinite(Number(countRow.created_at));
  const scanCreatedAtMs = hasScanTime ? Number(countRow.created_at) * 1000 : null;

  // Inspect post-scan ledger entries (bounded to 500 instead of 15 so busy POS aisles never truncate!)
  const ledgerRows = db
    .prepare(
      `SELECT id, voucher_type, voucher_ref, qty_change, posting_date
       FROM stock_ledger
       WHERE product_id = ? AND location = ?
       ORDER BY id DESC
       LIMIT 500`
    )
    .all(product.id, location);

  const postBaselineMoves =
    baselineLedgerId !== null ? ledgerRows.filter(mv => Number(mv.id) > baselineLedgerId) : [];
  const postScanTimeMoves =
    scanCreatedAtMs !== null
      ? ledgerRows.filter(mv => {
          const ms = parseLedgerTimestampMs(mv?.posting_date);
          return Number.isFinite(ms) && ms > scanCreatedAtMs;
        })
      : [];

  // Combine uniquely (if scan occurred offline before ingest, postScanTimeMoves captures the offline gap too)
  const combinedMoveMap = new Map();
  for (const mv of postBaselineMoves) combinedMoveMap.set(mv.id, mv);
  for (const mv of postScanTimeMoves) combinedMoveMap.set(mv.id, mv);
  const combinedMoves = Array.from(combinedMoveMap.values()).sort(
    (a, b) => Number(b.id) - Number(a.id)
  );

  const netAfterScan = Number(
    combinedMoves.reduce((sum, mv) => sum + (Number(mv.qty_change) || 0), 0).toFixed(4)
  );
  const historicalBaseline = Number((currentStock - netAfterScan).toFixed(4));

  if (postBaselineMoves.length > 0) {
    return {
      stale: true,
      reason: 'LEDGER_MOVEMENT_AFTER_COUNT_INGEST',
      latestMovement: postBaselineMoves[0],
      baselineStock,
      historicalBaseline,
      currentStock,
      netAfterScan,
    };
  }

  if (postScanTimeMoves.length > 0) {
    return {
      stale: true,
      reason: 'LEDGER_MOVEMENT_AFTER_SCAN_TIME',
      latestMovement: postScanTimeMoves[0],
      baselineStock,
      historicalBaseline,
      currentStock,
      netAfterScan,
    };
  }

  if (baselineStock !== null && Math.abs(currentStock - baselineStock) > 1e-6) {
    const inferredNet = Number((currentStock - baselineStock).toFixed(4));
    return {
      stale: true,
      reason: 'STOCK_CHANGED_SINCE_COUNT',
      latestMovement: null,
      baselineStock,
      historicalBaseline: baselineStock,
      currentStock,
      netAfterScan: inferredNet,
    };
  }

  return {
    stale: false,
    baselineStock,
    historicalBaseline: baselineStock !== null ? baselineStock : currentStock,
    currentStock,
    netAfterScan: 0,
  };
}

module.exports = {
  findProductByBarcode,
  detectStaleMobileCount,
};
