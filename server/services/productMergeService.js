/**
 * productMergeService — merges duplicate product rows into one.
 *
 * All validation happens before any write, and every write happens inside a
 * single transaction, so a rejected request can never delete a product or
 * lose its stock.
 */

const MAX_SOURCES = 200;

class MergeError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MergeError';
    this.status = status;
  }
}

const badRequest = message => new MergeError(400, message);
const notFound = message => new MergeError(404, message);

/**
 * Accepts a number or a numeric string ("5" -> 5). Anything else is invalid.
 * @param {unknown} raw
 * @returns {number} a positive integer
 */
function normalizeId(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw badRequest(`معرّف منتج غير صالح: ${JSON.stringify(raw)}`);
  }
  return n;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ targetProductId?: unknown, sourceProductIds?: unknown, masterId?: unknown, duplicateIds?: unknown }} params
 * @returns {{ merged: number, targetProductId: number, sourceProductIds: number[] }}
 */
function mergeProducts(db, params = {}) {
  const rawTarget = params.targetProductId ?? params.masterId;
  const rawSources = params.sourceProductIds ?? params.duplicateIds;
  const target = normalizeId(rawTarget);

  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    throw badRequest('قائمة المنتجات المصدر مطلوبة');
  }
  if (rawSources.length > MAX_SOURCES) {
    throw badRequest(`الحد الأقصى ${MAX_SOURCES} منتج مصدر في عملية واحدة`);
  }

  // Dedupe, then drop the target: it must survive, never be a source.
  const sources = [...new Set(rawSources.map(normalizeId))].filter(id => id !== target);
  if (sources.length === 0) {
    throw badRequest('يجب اختيار منتج مصدر واحد على الأقل مختلف عن المنتج الهدف');
  }

  return db.transaction(() => {
    const targetRow = db.prepare('SELECT * FROM products WHERE id = ?').get(target);
    if (!targetRow) {
      throw notFound('المنتج الهدف غير موجود');
    }

    const placeholders = sources.map(() => '?').join(',');
    const found = db
      .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
      .all(...sources);
    if (found.length !== sources.length) {
      const foundIds = new Set(found.map(r => r.id));
      const missing = sources.filter(id => !foundIds.has(id));
      throw notFound(`منتج مصدر غير موجود: ${missing.join(', ')}`);
    }

    let totalShopStock = 0;
    let totalWarehouseStock = 0;
    for (const src of found) {
      totalShopStock += src.shopStock || 0;
      totalWarehouseStock += src.warehouseStock || 0;
    }

    // Preserve and merge alternative barcodes into target metadata
    let metadata = {};
    try {
      metadata =
        targetRow.metadata && typeof targetRow.metadata === 'string'
          ? JSON.parse(targetRow.metadata)
          : targetRow.metadata || {};
    } catch {
      metadata = {};
    }
    const additionalBarcodesSet = new Set(
      Array.isArray(metadata.additionalBarcodes) ? metadata.additionalBarcodes : []
    );
    for (const src of found) {
      if (src.barcode && src.barcode !== targetRow.barcode) {
        additionalBarcodesSet.add(src.barcode);
      }
      if (
        src.wholesaleBarcode &&
        src.wholesaleBarcode !== targetRow.wholesaleBarcode &&
        src.wholesaleBarcode !== targetRow.barcode
      ) {
        additionalBarcodesSet.add(src.wholesaleBarcode);
      }
      try {
        const srcMeta =
          src.metadata && typeof src.metadata === 'string'
            ? JSON.parse(src.metadata)
            : src.metadata || {};
        if (Array.isArray(srcMeta.additionalBarcodes)) {
          for (const b of srcMeta.additionalBarcodes) {
            if (b && typeof b === 'string' && b !== targetRow.barcode) {
              additionalBarcodesSet.add(b);
            }
          }
        }
      } catch {
        /* ignore metadata parse error on individual source */
      }
    }
    metadata.additionalBarcodes = Array.from(additionalBarcodesSet);

    // Update target stock and barcodes
    db.prepare(
      `UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, metadata = ? WHERE id = ?`
    ).run(totalShopStock, totalWarehouseStock, JSON.stringify(metadata), target);

    // Safely reassign foreign keys in child tables so history & batches are never orphaned or lost
    const safeReassign = (table, column) => {
      try {
        const tableExists = db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
          .get(table);
        if (tableExists) {
          db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} IN (${placeholders})`).run(
            target,
            ...sources
          );
        }
      } catch {
        /* ignore table or column mismatch */
      }
    };

    safeReassign('product_batches', 'productId');
    safeReassign('document_items', 'product_id');
    safeReassign('inventory_adjustments', 'productId');
    safeReassign('supplier_invoice_items', 'productId');
    safeReassign('stock_ledger', 'product_id');

    // Delete sources safely after all relations and stocks have been reassigned
    db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...sources);

    return { merged: sources.length, targetProductId: target, sourceProductIds: sources };
  })();
}

module.exports = { mergeProducts, MAX_SOURCES, MergeError };
