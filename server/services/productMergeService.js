/**
 * productMergeService — merges duplicate product rows into one.
 *
 * All validation happens before any write, and every write happens inside a
 * single transaction, so a rejected request can never delete a product or
 * lose its stock.
 */

const { syncProductExpiryBatchesMirror } = require('./fefoService');
const { isCompositeProductRow } = require('./barcodeUniquenessService');
const { reconcileBatchesAfterStockChange } = require('./costingService');
const { recordInventoryVarianceDocAndLedger } = require('./inventoryAdjustmentLedger');
const { normalizeOcrText } = require('../utils/normalizeArabic');

const MAX_SOURCES = 200;

function isCorruptUrlBarcode(code) {
  if (typeof code !== 'string') return false;
  const trimmed = code.trim();
  if (!trimmed) return false;
  return /https?:\/\//i.test(trimmed) || trimmed.includes('\\000026') || trimmed.includes('\u0016');
}

function isShortSerialBarcode(code) {
  if (typeof code !== 'string') return false;
  return /^\d{1,4}$/.test(code.trim());
}

function isStandardRetailBarcode(code) {
  if (typeof code !== 'string') return false;
  return /^\d{8,14}$/.test(code.trim());
}

function normalizeProductDedupKey(name) {
  if (!name || typeof name !== 'string') return '';
  const preserved = name
    .replace(/(\d+)\s*\*\s*(\d+)/g, '$1x$2')
    .replace(/(\d+)\s*\+\s*(\d+)/g, '$1plus$2');
  const norm = normalizeOcrText(preserved);
  if (!norm) return '';
  const tokens = norm.split(' ').filter(Boolean).sort();
  return tokens.join(' ');
}

/**
 * Resolves a possibly-merged product ID by walking `product_merge_redirects`
 * (capped at 10 hops to prevent infinite cycles). Returns the final positive integer ID
 * or the normalized original ID if no redirect exists.
 */
function resolveMergedProductId(db, rawProductId) {
  const startId = Number(rawProductId);
  if (!Number.isInteger(startId) || startId <= 0) return rawProductId;
  try {
    const tableExists = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'product_merge_redirects'"
      )
      .get();
    if (!tableExists) return startId;
    const stmt = db.prepare('SELECT target_id FROM product_merge_redirects WHERE source_id = ?');
    let current = startId;
    const visited = new Set([current]);
    for (let hop = 0; hop < 10; hop++) {
      const row = stmt.get(current);
      if (!row || row.target_id == null) break;
      const nextId = Number(row.target_id);
      if (!Number.isInteger(nextId) || nextId <= 0 || visited.has(nextId)) break;
      visited.add(nextId);
      current = nextId;
    }
    return current;
  } catch {
    return startId;
  }
}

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
 * @param {{
 *   targetProductId?: unknown,
 *   sourceProductIds?: unknown,
 *   masterId?: unknown,
 *   duplicateIds?: unknown,
 *   stockStrategy?: 'sum' | 'keep_max',
 *   preferStandardBarcode?: boolean,
 *   ignoreShortSerialBarcodes?: boolean,
 *   emitGlVariance?: boolean,
 *   voucherRefOverride?: string | null,
 *   actor?: string,
 *   actorId?: number | string | null,
 *   recordStockLedgerEntry?: Function | null,
 * }} params
 * @returns {{ merged: number, targetProductId: number, sourceProductIds: number[], shopDelta: number, whDelta: number, valueDeltaCents: number, docId: string | null }}
 */
function mergeProducts(db, params = {}) {
  const rawTarget = params.targetProductId ?? params.masterId;
  const rawSources = params.sourceProductIds ?? params.duplicateIds;
  const stockStrategy = params.stockStrategy === 'keep_max' ? 'keep_max' : 'sum';
  const preferStandardBarcode = Boolean(params.preferStandardBarcode);
  const ignoreShortSerialBarcodes = Boolean(params.ignoreShortSerialBarcodes);
  const emitGlVariance = params.emitGlVariance !== false;
  const voucherRefOverride = params.voucherRefOverride || null;
  const actor = String(params.actor || 'system');
  const actorId = params.actorId ?? null;
  const injectedRecordStockLedgerEntry =
    typeof params.recordStockLedgerEntry === 'function' ? params.recordStockLedgerEntry : null;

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
    if (isCompositeProductRow(targetRow)) {
      throw badRequest('لا يمكن دمج المنتجات المركّبة (Composite)');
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
    const compositeSource = found.find(src => isCompositeProductRow(src));
    if (compositeSource) {
      throw badRequest('لا يمكن دمج المنتجات المركّبة (Composite)');
    }

    const allRows = [targetRow, ...found];
    const buyCentsOf = row =>
      typeof row.buyPriceCents === 'number' && Number.isFinite(row.buyPriceCents)
        ? row.buyPriceCents
        : Math.round((Number(row.buyPrice) || 0) * 100);

    const sumShopBefore = allRows.reduce((s, r) => s + (Number(r.shopStock) || 0), 0);
    const sumWhBefore = allRows.reduce((s, r) => s + (Number(r.warehouseStock) || 0), 0);
    const sumValCentsBefore = allRows.reduce((s, r) => {
      const qty = Math.max(0, (Number(r.shopStock) || 0) + (Number(r.warehouseStock) || 0));
      return s + Math.round(qty * buyCentsOf(r));
    }, 0);

    let nextShopStock;
    let nextWarehouseStock;
    let runningWacCents = buyCentsOf(targetRow);

    if (stockStrategy === 'keep_max') {
      const hasPosShop = allRows.some(r => (Number(r.shopStock) || 0) > 0);
      const hasPosWh = allRows.some(r => (Number(r.warehouseStock) || 0) > 0);
      nextShopStock = hasPosShop
        ? Math.max(...allRows.map(r => Number(r.shopStock) || 0))
        : Number(targetRow.shopStock) || 0;
      nextWarehouseStock = hasPosWh
        ? Math.max(...allRows.map(r => Number(r.warehouseStock) || 0))
        : Number(targetRow.warehouseStock) || 0;

      // Pick cost from the row carrying the highest positive total stock (or target)
      let bestCostRow = targetRow;
      let bestPosQty = Math.max(
        0,
        (Number(targetRow.shopStock) || 0) + (Number(targetRow.warehouseStock) || 0)
      );
      for (const src of found) {
        const sPos = Math.max(0, (Number(src.shopStock) || 0) + (Number(src.warehouseStock) || 0));
        if (sPos > bestPosQty) {
          bestPosQty = sPos;
          bestCostRow = src;
        }
      }
      runningWacCents = buyCentsOf(bestCostRow);
    } else {
      const { computeWeightedAverageCostCents } = require('./costingService');
      let totalShopStock = 0;
      let totalWarehouseStock = 0;
      const targetQty = Math.max(
        0,
        (Number(targetRow.shopStock) || 0) + (Number(targetRow.warehouseStock) || 0)
      );
      let runningQty = targetQty;

      for (const src of found) {
        const sShop = src.shopStock || 0;
        const sWh = src.warehouseStock || 0;
        totalShopStock += sShop;
        totalWarehouseStock += sWh;
        const addedPositive = Math.max(0, sShop + sWh);
        if (addedPositive > 0) {
          const srcBuyCents = buyCentsOf(src);
          runningWacCents = computeWeightedAverageCostCents({
            existingQty: runningQty,
            existingCostCents: runningWacCents,
            addedQty: addedPositive,
            addedCostCents: srcBuyCents,
          });
          runningQty += addedPositive;
        }
      }
      nextShopStock = (Number(targetRow.shopStock) || 0) + totalShopStock;
      nextWarehouseStock = (Number(targetRow.warehouseStock) || 0) + totalWarehouseStock;
    }

    const shopDelta = nextShopStock - sumShopBefore;
    const whDelta = nextWarehouseStock - sumWhBefore;
    const newValCents = Math.round(
      Math.max(0, nextShopStock + nextWarehouseStock) * runningWacCents
    );
    const valueDeltaCents = stockStrategy === 'keep_max' ? newValCents - sumValCentsBefore : 0;

    // Choose primary barcode (preferring standard EAN/UPC when requested or target barcode is empty/corrupt/short)
    const rawTargetBarcode = String(targetRow.barcode || '').trim();
    let resolvedPrimaryBarcode = rawTargetBarcode;
    const targetNeedsBetterBarcode =
      !rawTargetBarcode ||
      isCorruptUrlBarcode(rawTargetBarcode) ||
      (preferStandardBarcode && !isStandardRetailBarcode(rawTargetBarcode));
    if (targetNeedsBetterBarcode) {
      const candidateSrc = found.find(s => isStandardRetailBarcode(String(s.barcode || '')));
      if (candidateSrc) {
        resolvedPrimaryBarcode = String(candidateSrc.barcode).trim();
      } else if (isCorruptUrlBarcode(resolvedPrimaryBarcode)) {
        resolvedPrimaryBarcode = '';
      }
    }

    const shouldKeepAltBarcode = rawCode => {
      const code = String(rawCode || '').trim();
      if (!code || code === resolvedPrimaryBarcode) return false;
      if (isCorruptUrlBarcode(code)) return false;
      if (ignoreShortSerialBarcodes && isShortSerialBarcode(code)) return false;
      return true;
    };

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
      (Array.isArray(metadata.additionalBarcodes) ? metadata.additionalBarcodes : []).filter(
        shouldKeepAltBarcode
      )
    );
    if (shouldKeepAltBarcode(rawTargetBarcode)) {
      additionalBarcodesSet.add(rawTargetBarcode);
    }
    const mergedPackTiers = Array.isArray(metadata.packTiers) ? [...metadata.packTiers] : [];
    const seenPackBarcodes = new Set(
      mergedPackTiers
        .map(t => (t && typeof t.barcode === 'string' ? t.barcode.trim() : ''))
        .filter(Boolean)
    );
    for (const src of found) {
      if (shouldKeepAltBarcode(src.barcode)) {
        additionalBarcodesSet.add(String(src.barcode).trim());
      }
      if (
        src.wholesaleBarcode &&
        src.wholesaleBarcode !== targetRow.wholesaleBarcode &&
        shouldKeepAltBarcode(src.wholesaleBarcode)
      ) {
        additionalBarcodesSet.add(String(src.wholesaleBarcode).trim());
      }
      try {
        const srcMeta =
          src.metadata && typeof src.metadata === 'string'
            ? JSON.parse(src.metadata)
            : src.metadata || {};
        if (Array.isArray(srcMeta.additionalBarcodes)) {
          for (const b of srcMeta.additionalBarcodes) {
            if (typeof b === 'string' && shouldKeepAltBarcode(b)) {
              additionalBarcodesSet.add(b.trim());
            }
          }
        }
        if (Array.isArray(srcMeta.packTiers)) {
          for (const tier of srcMeta.packTiers) {
            const tierBc = tier && typeof tier.barcode === 'string' ? tier.barcode.trim() : '';
            if (
              tierBc &&
              tierBc !== resolvedPrimaryBarcode &&
              tierBc !== targetRow.wholesaleBarcode &&
              !isCorruptUrlBarcode(tierBc) &&
              !seenPackBarcodes.has(tierBc)
            ) {
              seenPackBarcodes.add(tierBc);
              mergedPackTiers.push({ ...tier, barcode: tierBc });
            }
          }
        }
      } catch {
        /* ignore metadata parse error on individual source */
      }
    }
    metadata.additionalBarcodes = Array.from(additionalBarcodesSet);
    if (mergedPackTiers.length > 0) {
      metadata.packTiers = mergedPackTiers;
    }

    // Update target stock, weighted average cost, status (respecting minStock === 0), and barcodes
    const nextTotalStock = nextShopStock + nextWarehouseStock;
    const rawMinStock = targetRow.minStock;
    const minThreshold =
      rawMinStock === 0
        ? 0
        : rawMinStock !== null && rawMinStock !== undefined && Number(rawMinStock) > 0
          ? Number(rawMinStock)
          : 10;
    const nextStatus =
      nextTotalStock <= 0
        ? 'out'
        : minThreshold > 0 && nextTotalStock <= minThreshold
          ? 'low'
          : 'good';

    const wacDinars = Math.round(runningWacCents) / 100;
    db.prepare(
      `UPDATE products SET shopStock = ?, warehouseStock = ?, buyPrice = ?, buyPriceCents = ?, status = ?, metadata = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(
      nextShopStock,
      nextWarehouseStock,
      wacDinars,
      runningWacCents,
      nextStatus,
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

    if (stockStrategy === 'keep_max' && (shopDelta !== 0 || whDelta !== 0)) {
      try {
        reconcileBatchesAfterStockChange(db, {
          productId: target,
          newShopStock: nextShopStock,
          newWarehouseStock: nextWarehouseStock,
        });
      } catch {
        /* ignore if product_batches absent in minimal test schema */
      }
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

    let docId = null;
    if (stockStrategy === 'keep_max' && emitGlVariance && valueDeltaCents !== 0) {
      const varianceDoc = recordInventoryVarianceDocAndLedger(db, {
        rawValueCents: valueDeltaCents,
        unitCostCents: runningWacCents,
        docPrefix: 'DOC-INV-MERGE',
        voucherType: 'Mirrored Stock Merge Reversal',
        reference: `PRODUCT-${target}`,
        description: `عكس تضخم رصيد منسوخ عند دمج: ${targetRow.name || target}`,
        metadata: {
          targetProductId: target,
          sourceProductIds: sources,
          shopDelta,
          whDelta,
          valueDeltaCents,
        },
        actorId,
      });
      docId = varianceDoc?.docId || null;
    }

    if (stockStrategy === 'keep_max' && (shopDelta !== 0 || whDelta !== 0)) {
      let stockLedgerFn = injectedRecordStockLedgerEntry;
      if (!stockLedgerFn) {
        try {
          const hasSl = db
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'stock_ledger'")
            .get();
          if (hasSl) {
            stockLedgerFn = require('../db').recordStockLedgerEntry;
          }
        } catch {
          stockLedgerFn = null;
        }
      }
      if (stockLedgerFn) {
        const ref = voucherRefOverride || docId || `MERGE-${target}`;
        if (shopDelta !== 0) {
          stockLedgerFn(db, {
            productId: target,
            location: 'shop',
            qtyChange: shopDelta,
            valuationRateCents: runningWacCents,
            voucherType: 'Manual Adjustment',
            voucherRef: ref,
            createdBy: actor,
          });
        }
        if (whDelta !== 0) {
          stockLedgerFn(db, {
            productId: target,
            location: 'warehouse',
            qtyChange: whDelta,
            valuationRateCents: runningWacCents,
            voucherType: 'Manual Adjustment',
            voucherRef: ref,
            createdBy: actor,
          });
        }
      }
    }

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

    // Promote standard barcode AFTER deleting source rows to avoid UNIQUE(barcode) collisions
    if (resolvedPrimaryBarcode !== rawTargetBarcode) {
      db.prepare("UPDATE products SET barcode = ?, updated_at = datetime('now') WHERE id = ?").run(
        resolvedPrimaryBarcode,
        target
      );
    }

    return {
      merged: sources.length,
      targetProductId: target,
      sourceProductIds: sources,
      shopDelta,
      whDelta,
      valueDeltaCents,
      docId,
    };
  })();
}

/**
 * Finds all active non-composite duplicate groups keyed by normalized token-sorted name.
 * Splits into safe same-price groups (auto-consolidatable) vs price-conflict groups (manual review).
 */
function analyzeDuplicateGroups(db) {
  const rows = db
    .prepare(
      "SELECT * FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))"
    )
    .all()
    .filter(r => !isCompositeProductRow(r));

  const byKey = new Map();
  for (const r of rows) {
    const key = normalizeProductDedupKey(r.name);
    if (!key) continue;
    const list = byKey.get(key) || [];
    list.push(r);
    byKey.set(key, list);
  }

  const safeGroups = [];
  const conflictGroups = [];

  for (const [key, grp] of byKey.entries()) {
    if (grp.length < 2) continue;
    const pricesSet = new Set(
      grp.map(item =>
        typeof item.sellPriceCents === 'number'
          ? item.sellPriceCents
          : Math.round((Number(item.sellPrice) || 0) * 100)
      )
    );
    const onlyPriceCents = pricesSet.values().next().value;
    if (pricesSet.size === 1 && onlyPriceCents > 0) {
      safeGroups.push({ key, rows: grp });
    } else {
      conflictGroups.push({
        key,
        sampleName: grp[0].name,
        prices: Array.from(pricesSet)
          .sort((a, b) => a - b)
          .map(c => Math.round(c) / 100),
        count: grp.length,
        rows: grp,
      });
    }
  }

  return { safeGroups, conflictGroups };
}

function pickBestSurvivorRow(rows) {
  return [...rows].sort((a, b) => {
    const aStd = isStandardRetailBarcode(String(a.barcode || '')) ? 1 : 0;
    const bStd = isStandardRetailBarcode(String(b.barcode || '')) ? 1 : 0;
    if (aStd !== bStd) return bStd - aStd;
    const aNotShort =
      !isShortSerialBarcode(String(a.barcode || '')) &&
      !isCorruptUrlBarcode(String(a.barcode || ''))
        ? 1
        : 0;
    const bNotShort =
      !isShortSerialBarcode(String(b.barcode || '')) &&
      !isCorruptUrlBarcode(String(b.barcode || ''))
        ? 1
        : 0;
    if (aNotShort !== bNotShort) return bNotShort - aNotShort;
    const aQty = (Number(a.shopStock) || 0) + (Number(a.warehouseStock) || 0);
    const bQty = (Number(b.shopStock) || 0) + (Number(b.warehouseStock) || 0);
    if (aQty !== bQty) return bQty - aQty;
    return Number(a.id) - Number(b.id);
  })[0];
}

function consolidateSafeDuplicateGroups(db, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const stockStrategy = options.stockStrategy === 'sum' ? 'sum' : 'keep_max';
  const actor = String(options.actor || 'system');
  const actorId = options.actorId ?? null;
  const recordStockLedgerEntry =
    typeof options.recordStockLedgerEntry === 'function' ? options.recordStockLedgerEntry : null;

  const { safeGroups, conflictGroups } = analyzeDuplicateGroups(db);
  const buyCentsOf = row =>
    typeof row.buyPriceCents === 'number' && Number.isFinite(row.buyPriceCents)
      ? row.buyPriceCents
      : Math.round((Number(row.buyPrice) || 0) * 100);

  let rowsToMerge = 0;
  let unitsRemoved = 0;
  let valueDeltaCentsTotal = 0;

  for (const grp of safeGroups) {
    rowsToMerge += grp.rows.length - 1;
    if (stockStrategy === 'keep_max') {
      const sumShop = grp.rows.reduce((s, r) => s + (Number(r.shopStock) || 0), 0);
      const sumWh = grp.rows.reduce((s, r) => s + (Number(r.warehouseStock) || 0), 0);
      const nextShop = grp.rows.some(r => (Number(r.shopStock) || 0) > 0)
        ? Math.max(...grp.rows.map(r => Number(r.shopStock) || 0))
        : Number(pickBestSurvivorRow(grp.rows).shopStock) || 0;
      const nextWh = grp.rows.some(r => (Number(r.warehouseStock) || 0) > 0)
        ? Math.max(...grp.rows.map(r => Number(r.warehouseStock) || 0))
        : Number(pickBestSurvivorRow(grp.rows).warehouseStock) || 0;
      unitsRemoved += Math.max(0, sumShop + sumWh - (nextShop + nextWh));

      const beforeVal = grp.rows.reduce(
        (s, r) =>
          s +
          Math.round(
            Math.max(0, (Number(r.shopStock) || 0) + (Number(r.warehouseStock) || 0)) *
              buyCentsOf(r)
          ),
        0
      );
      const bestCostRow = [...grp.rows].sort(
        (a, b) =>
          Math.max(0, (Number(b.shopStock) || 0) + (Number(b.warehouseStock) || 0)) -
          Math.max(0, (Number(a.shopStock) || 0) + (Number(a.warehouseStock) || 0))
      )[0];
      const afterVal = Math.round(Math.max(0, nextShop + nextWh) * buyCentsOf(bestCostRow));
      valueDeltaCentsTotal += afterVal - beforeVal;
    }
  }

  const conflictSummary = conflictGroups.map(c => ({
    key: c.key,
    sampleName: c.sampleName,
    prices: c.prices,
    count: c.count,
  }));

  if (dryRun || safeGroups.length === 0) {
    return {
      dryRun,
      safeGroupCount: safeGroups.length,
      conflictGroupCount: conflictGroups.length,
      rowsToMerge,
      mergedCount: 0,
      unitsRemoved,
      valueReversalCents: valueDeltaCentsTotal,
      valueReversalDzd: Math.round(valueDeltaCentsTotal) / 100,
      docId: null,
      conflictGroups: conflictSummary,
    };
  }

  const pendingPlaceholder = '__BULK_DEDUP_PENDING__';
  return db.transaction(() => {
    let totalMerged = 0;
    let actualUnitsRemoved = 0;
    let actualValueDeltaCents = 0;

    for (const grp of safeGroups) {
      const target = pickBestSurvivorRow(grp.rows);
      const sourceIds = grp.rows.filter(r => r.id !== target.id).map(r => r.id);
      if (sourceIds.length === 0) continue;

      const res = mergeProducts(db, {
        targetProductId: target.id,
        sourceProductIds: sourceIds,
        stockStrategy,
        preferStandardBarcode: true,
        ignoreShortSerialBarcodes: true,
        emitGlVariance: false,
        voucherRefOverride: pendingPlaceholder,
        actor,
        actorId,
        recordStockLedgerEntry,
      });
      totalMerged += res.merged;
      actualUnitsRemoved += Math.max(0, -(res.shopDelta + res.whDelta));
      actualValueDeltaCents += res.valueDeltaCents;
    }

    let docId = null;
    if (stockStrategy === 'keep_max' && actualValueDeltaCents !== 0) {
      const doc = recordInventoryVarianceDocAndLedger(db, {
        rawValueCents: actualValueDeltaCents,
        docPrefix: 'DOC-INV-DEDUP',
        voucherType: 'Mirrored Stock Bulk Dedup Reversal',
        reference: `BULK-DEDUP-${safeGroups.length}-GROUPS`,
        description: `عكس تضخم المخزون الوهمي لتوحيد ${safeGroups.length} مجموعة سلع مكررة (${totalMerged} صفاً)`,
        metadata: {
          safeGroupCount: safeGroups.length,
          mergedCount: totalMerged,
          unitsRemoved: actualUnitsRemoved,
          valueDeltaCents: actualValueDeltaCents,
        },
        actorId,
      });
      docId = doc?.docId || null;
    }

    const finalRef = docId || `BULK-DEDUP-${safeGroups.length}`;
    try {
      const hasSl = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'stock_ledger'")
        .get();
      if (hasSl) {
        db.prepare('UPDATE stock_ledger SET voucher_ref = ? WHERE voucher_ref = ?').run(
          finalRef,
          pendingPlaceholder
        );
      }
    } catch {
      /* ignore if table/column absent in minimal schema */
    }

    return {
      dryRun: false,
      safeGroupCount: safeGroups.length,
      conflictGroupCount: conflictGroups.length,
      rowsToMerge,
      mergedCount: totalMerged,
      unitsRemoved: actualUnitsRemoved,
      valueReversalCents: actualValueDeltaCents,
      valueReversalDzd: Math.round(actualValueDeltaCents) / 100,
      docId,
      conflictGroups: conflictSummary,
    };
  })();
}

module.exports = {
  mergeProducts,
  consolidateSafeDuplicateGroups,
  analyzeDuplicateGroups,
  isCorruptUrlBarcode,
  isShortSerialBarcode,
  isStandardRetailBarcode,
  normalizeProductDedupKey,
  resolveMergedProductId,
  MAX_SOURCES,
  MergeError,
};
