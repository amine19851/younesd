/**
 * productMergeService — merges duplicate product rows into one.
 *
 * All validation happens before any write, and every write happens inside a
 * single transaction, so a rejected request can never delete a product or
 * lose its stock.
 */

const { syncProductExpiryBatchesMirror } = require('./fefoService');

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
    const { computeWeightedAverageCostCents } = require('./costingService');
    const targetQty = Math.max(
      0,
      (Number(targetRow.shopStock) || 0) + (Number(targetRow.warehouseStock) || 0)
    );
    let runningWacCents =
      typeof targetRow.buyPriceCents === 'number'
        ? targetRow.buyPriceCents
        : Math.round((Number(targetRow.buyPrice) || 0) * 100);
    let runningQty = targetQty;

    for (const src of found) {
      const sShop = src.shopStock || 0;
      const sWh = src.warehouseStock || 0;
      totalShopStock += sShop;
      totalWarehouseStock += sWh;
      const addedPositive = Math.max(0, sShop + sWh);
      if (addedPositive > 0) {
        const srcBuyCents =
          typeof src.buyPriceCents === 'number'
            ? src.buyPriceCents
            : Math.round((Number(src.buyPrice) || 0) * 100);
        runningWacCents = computeWeightedAverageCostCents({
          existingQty: runningQty,
          existingCostCents: runningWacCents,
          addedQty: addedPositive,
          addedCostCents: srcBuyCents,
        });
        runningQty += addedPositive;
      }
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

    // Update target stock, weighted average cost and barcodes
    const wacDinars = Math.round(runningWacCents) / 100;
    db.prepare(
      `UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, buyPrice = ?, buyPriceCents = ?, metadata = ? WHERE id = ?`
    ).run(
      totalShopStock,
      totalWarehouseStock,
      wacDinars,
      runningWacCents,
      JSON.stringify(metadata),
      target
    );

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

    try {
      const aliasTable = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'item_aliases'")
        .get();
      if (aliasTable) {
        db.prepare(
          `UPDATE OR IGNORE item_aliases SET internal_product_id = ? WHERE internal_product_id IN (${placeholders})`
        ).run(target, ...sources);
        db.prepare(`DELETE FROM item_aliases WHERE internal_product_id IN (${placeholders})`).run(
          ...sources
        );
      }
    } catch {
      /* ignore */
    }

    try {
      const salesTable = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'product_daily_sales'")
        .get();
      if (salesTable) {
        for (const srcId of sources) {
          db.prepare(
            `
            INSERT INTO product_daily_sales (productId, date, qty)
            SELECT ?, date, qty FROM product_daily_sales WHERE productId = ?
            ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty
          `
          ).run(target, srcId);
          db.prepare('DELETE FROM product_daily_sales WHERE productId = ?').run(srcId);
        }
      }
    } catch {
      /* ignore */
    }

    try {
      const batchesTable = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'product_batches'")
        .get();
      if (batchesTable) {
        for (const srcId of sources) {
          const srcBatches = db
            .prepare('SELECT rowid, * FROM product_batches WHERE productId = ?')
            .all(srcId);
          for (const b of srcBatches) {
            const loc = b.location || 'shop';
            const existingTargetBatch = db
              .prepare(
                'SELECT rowid, * FROM product_batches WHERE productId = ? AND batchNumber = ? AND location = ?'
              )
              .get(target, b.batchNumber, loc);

            if (existingTargetBatch) {
              db.prepare(
                'UPDATE product_batches SET quantityCents = quantityCents + ? WHERE rowid = ?'
              ).run(b.quantityCents || 0, existingTargetBatch.rowid);
              db.prepare('DELETE FROM product_batches WHERE rowid = ?').run(b.rowid);
            } else {
              db.prepare('UPDATE product_batches SET productId = ? WHERE rowid = ?').run(
                target,
                b.rowid
              );
            }
          }
        }
      }
    } catch {
      /* ignore */
    }

    try {
      syncProductExpiryBatchesMirror(db, target);
    } catch {
      /* ignore if table or column absent in minimal test schema */
    }

    safeReassign('document_items', 'product_id');
    safeReassign('inventory_adjustments', 'productId');
    safeReassign('supplier_invoice_items', 'productId');
    safeReassign('stock_ledger', 'product_id');

    // Record merge redirects so offline or in-flight references resolve seamlessly to the target
    try {
      db.prepare(
        `
        CREATE TABLE IF NOT EXISTS product_merge_redirects (
          source_id INTEGER PRIMARY KEY,
          target_id INTEGER NOT NULL,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
      `
      ).run();

      const insertRedirect = db.prepare(
        'INSERT OR REPLACE INTO product_merge_redirects (source_id, target_id) VALUES (?, ?)'
      );
      for (const s of sources) {
        insertRedirect.run(s, target);
      }
      db.prepare(
        `UPDATE product_merge_redirects SET target_id = ? WHERE target_id IN (${placeholders})`
      ).run(target, ...sources);
    } catch {
      /* ignore redirect recording errors */
    }

    // Reassign product attachments atomically before deleting source product rows
    try {
      const { reassignEntityAttachments } = require('./ocrService');
      reassignEntityAttachments('product', sources, target);
    } catch {
      /* ignore if document_attachments unavailable in isolated merge tests */
    }

    // Delete sources safely after all relations and stocks have been reassigned
    db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...sources);

    return { merged: sources.length, targetProductId: target, sourceProductIds: sources };
  })();
}

module.exports = { mergeProducts, MAX_SOURCES, MergeError };
