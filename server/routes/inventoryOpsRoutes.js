const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { logAudit } = require('../services/auditService');
const { io } = require('./ioShim');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue } = require('../checkoutGuards');
const { requireCents, toCents, fromCents, mulCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const {
  recordInventoryVarianceDocAndLedger,
  hasTable,
  hasColumn,
  resolveExistingUserId,
} = require('../services/inventoryAdjustmentLedger');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { getNowAlgiersStamp } = require('../utils/time');

function recordInventoryVarianceLedger(
  dbInstance,
  { wholeDinarValueDiffCents, valueDiff, docRef, nowStr, descSuffix = '', actorId = null }
) {
  if (!valueDiff) return;
  const absValue = Math.abs(valueDiff);
  const absValueCents = Math.abs(wholeDinarValueDiffCents);
  const suffix = descSuffix ? ` (${descSuffix})` : '';
  const ledPrefix = `LED-${crypto.randomUUID()}`;

  if (docRef && hasTable(dbInstance, 'documents')) {
    const detailsObj = {
      source: descSuffix || 'Inventory Adjustment',
      reference: docRef,
      amount: absValue,
      amountCents: absValueCents,
      direction: valueDiff > 0 ? 'increase' : 'decrease',
    };
    const metaObj = { voucherType: descSuffix || 'Inventory Adjustment' };
    if (
      hasColumn(dbInstance, 'documents', 'cashier_user_id') &&
      hasColumn(dbInstance, 'documents', 'amountCents')
    ) {
      const verifiedActorId = resolveExistingUserId(dbInstance, actorId);
      dbInstance
        .prepare(
          `INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          docRef,
          'adjustment',
          nowStr,
          absValue,
          absValueCents,
          'posted',
          JSON.stringify(detailsObj),
          JSON.stringify(metaObj),
          verifiedActorId
        );
    }
  }

  const insertLedger = dbInstance.prepare(
    'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );

  if (valueDiff < 0) {
    insertLedger.run(
      `${ledPrefix}-SHR`,
      nowStr,
      'Inventory Shrinkage',
      absValue,
      0,
      absValueCents,
      0,
      `تسوية نقص مخزون${suffix}`,
      docRef
    );
    insertLedger.run(
      `${ledPrefix}-INV`,
      nowStr,
      'Inventory',
      0,
      absValue,
      0,
      absValueCents,
      `تسوية نقص مخزون${suffix}`,
      docRef
    );
  } else {
    insertLedger.run(
      `${ledPrefix}-INV`,
      nowStr,
      'Inventory',
      absValue,
      0,
      absValueCents,
      0,
      `تسوية زيادة مخزون${suffix}`,
      docRef
    );
    insertLedger.run(
      `${ledPrefix}-GAIN`,
      nowStr,
      'Inventory Gain',
      0,
      absValue,
      0,
      absValueCents,
      `تسوية زيادة مخزون${suffix}`,
      docRef
    );
  }
}

// ==========================================
// POST /api/inventory/pack-unpack
// ==========================================
router.post(
  '/inventory/pack-unpack',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    try {
      const {
        productId,
        shopStock,
        warehouseStock,
        shopDelta,
        warehouseDelta,
        idempotencyKey: bodyIdemKey,
      } = req.body || {};
      const idempotencyKey = bodyIdemKey || req.headers['idempotency-key'];
      if (!productId) {
        return res.status(400).json({ success: false, error: 'productId is required' });
      }

      const hasDeltaMode = shopDelta !== undefined || warehouseDelta !== undefined;
      const dShopInput = shopDelta !== undefined ? Number(shopDelta) : 0;
      const dWarehouseInput = warehouseDelta !== undefined ? Number(warehouseDelta) : 0;
      const absShopInput = Number(shopStock);
      const absWarehouseInput = Number(warehouseStock);

      if (hasDeltaMode) {
        if (!Number.isFinite(dShopInput) || !Number.isFinite(dWarehouseInput)) {
          return res.status(400).json({
            success: false,
            error: 'shopDelta and warehouseDelta must be valid numbers',
          });
        }
      } else if (
        !Number.isFinite(absShopInput) ||
        absShopInput < 0 ||
        !Number.isFinite(absWarehouseInput) ||
        absWarehouseInput < 0
      ) {
        return res.status(400).json({
          success: false,
          error: 'shopStock and warehouseStock must be non-negative numbers',
        });
      }

      let updatedProduct;
      let isDuplicate = false;
      let varianceDocId = null;
      db.transaction(() => {
        const packKey = idempotencyKey ? `PACK:${idempotencyKey}` : null;
        if (packKey && hasTable(db, 'idempotency_keys')) {
          const existingPack = db
            .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
            .get(packKey);
          if (existingPack) {
            isDuplicate = true;
            updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
            return;
          }
        }

        const oldProduct = db
          .prepare(
            'SELECT id, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products WHERE id = ?'
          )
          .get(productId);
        if (!oldProduct) {
          const err = new Error(`Product ${productId} not found`);
          err.statusCode = 404;
          throw err;
        }

        const oldShop = oldProduct.shopStock || 0;
        const oldWarehouse = oldProduct.warehouseStock || 0;
        const newShop = hasDeltaMode ? oldShop + dShopInput : absShopInput;
        const newWarehouse = hasDeltaMode ? oldWarehouse + dWarehouseInput : absWarehouseInput;

        if (newShop < 0 || newWarehouse < 0) {
          const err = new Error('shopStock and warehouseStock must be non-negative numbers');
          err.statusCode = 400;
          throw err;
        }

        const shopDiff = newShop - oldShop;
        const warehouseDiff = newWarehouse - oldWarehouse;

        if (hasDeltaMode) {
          db.prepare(
            'UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?'
          ).run(shopDiff, warehouseDiff, productId);
        } else {
          db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
            newShop,
            newWarehouse,
            productId
          );
        }

        const unitCostCents = oldProduct.buyPriceCents ?? toCents(oldProduct.buyPrice || 0);
        const docRef = idempotencyKey ? `TRF-${idempotencyKey}` : 'Pack/Unpack';
        const voucherType = 'Manual Adjustment';
        const netQtyDiff = shopDiff + warehouseDiff;
        const varianceDoc =
          netQtyDiff !== 0
            ? recordInventoryVarianceDocAndLedger(db, {
                qtyDelta: netQtyDiff,
                unitCostCents,
                docPrefix: 'DOC-INV-PACK',
                voucherType,
                reference: docRef,
                description: 'تفكيك أو تجميع المخزون',
                metadata: { productId: oldProduct.id, shopDiff, warehouseDiff },
                actorId: req.user?.id ?? null,
              })
            : null;
        const effectiveVoucherRef = varianceDoc?.docId || docRef;
        if (varianceDoc?.docId) varianceDocId = varianceDoc.docId;

        if (shopDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'shop',
            qtyChange: shopDiff,
            valuationRateCents: unitCostCents,
            voucherType,
            voucherRef: effectiveVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }
        if (warehouseDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'warehouse',
            qtyChange: warehouseDiff,
            valuationRateCents: unitCostCents,
            voucherType,
            voucherRef: effectiveVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }

        if (packKey && hasTable(db, 'idempotency_keys')) {
          db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, document_id) VALUES (?, ?)').run(
            packKey,
            String(productId)
          );
        }

        logAudit(
          req.user?.username || 'system',
          'STOCK_PACK_UNPACK',
          'product',
          String(productId),
          {
            oldShop: oldProduct.shopStock,
            newShop,
            oldWarehouse: oldProduct.warehouseStock,
            newWarehouse,
            shopDiff,
            warehouseDiff,
          },
          req.ip
        );

        updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      })();
      if (!isDuplicate && updatedProduct) {
        io.emit('products_delta', [updatedProduct]);
        io.emit('stock_ledger_updated', true);
        if (varianceDocId) {
          try {
            emitDocumentsDelta(io, db, [varianceDocId]);
            emitLedgerDelta(io, db, varianceDocId);
          } catch {
            // ignore in minimal DB schemas
          }
        }
      }
      res.json({ success: true, duplicate: isDuplicate, product: updatedProduct });
    } catch (error) {
      if (error.statusCode === 400) {
        return res.status(400).json({ success: false, error: error.message });
      }
      if (error.statusCode === 404) {
        return res.status(404).json({ success: false, error: error.message });
      }
      if (isStockLedgerError(error)) {
        return res.status(500).json({
          error: 'فشل تسجيل حركة تفكيك أو تجميع البضاعة في الدفتر.',
          code: 'LEDGER_WRITE_FAILED',
        });
      }
      res.status(500).json({ error: error.message });
    }
  }
);

// ==========================================
// POST /api/inventory/adjust
// ==========================================
router.post('/inventory/adjust', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'];
  try {
    const { productId, countedShop, countedWarehouse, reason, sessionId } = req.body || {};
    const created_by = req.user?.username || 'unknown';

    if (!productId || !idempotencyKey)
      return res.status(400).json({ error: 'productId and idempotencyKey are required' });

    const tx = db.transaction(() => {
      const existing = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (existing) {
        return { duplicate: true, adjustment: existing };
      }

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) {
        const err = new Error('product not found');
        err.statusCode = 404;
        throw err;
      }

      const oldShop = product.shopStock || 0;
      const oldWarehouse = product.warehouseStock || 0;
      const isScaleProduct =
        req.body.isScale === true ||
        product.unitType === 'kg' ||
        product.unitType === 'g' ||
        product.unitType === 'liter' ||
        product.unitType === 'meter' ||
        product.barcode === '999999999' ||
        (product.barcode && product.barcode.startsWith('99'));

      let newShop = oldShop;
      if (countedShop !== undefined && countedShop !== null) {
        const v = Number(countedShop);
        if (v === 0) {
          newShop = 0;
        } else {
          newShop = assertValidQuantityValue(v, {
            productId,
            isScale: isScaleProduct,
            barcode: product.barcode,
            productBarcode: product.barcode,
          });
        }
      }

      let newWarehouse = oldWarehouse;
      if (countedWarehouse !== undefined && countedWarehouse !== null) {
        const v = Number(countedWarehouse);
        if (v === 0) {
          newWarehouse = 0;
        } else {
          newWarehouse = assertValidQuantityValue(v, {
            productId,
            isScale: isScaleProduct,
            barcode: product.barcode,
            productBarcode: product.barcode,
          });
        }
      }

      const diffShop = newShop - oldShop;
      const diffWarehouse = newWarehouse - oldWarehouse;
      if (product.buyPriceCents == null) {
        product.buyPriceCents = product.buyPrice != null ? toCents(product.buyPrice) : 0;
      }
      const unitCost = requireCents(product, 'buyPriceCents', 'سعر الشراء');

      const qtyDiff = diffShop + diffWarehouse;
      const rawValueDiffCents = mulCents(unitCost, qtyDiff);
      const wholeDinarValueDiffCents =
        rawValueDiffCents === 0
          ? 0
          : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
      const valueDiff = fromCents(wholeDinarValueDiffCents);

      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        newShop,
        newWarehouse,
        productId
      );

      const info = db
        .prepare(
          `INSERT INTO inventory_adjustments
        (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          productId,
          oldShop,
          oldWarehouse,
          newShop,
          newWarehouse,
          diffShop,
          diffWarehouse,
          valueDiff,
          wholeDinarValueDiffCents,
          reason || '',
          created_by || '',
          sessionId || null,
          idempotencyKey
        );

      const adjId = info.lastInsertRowid;
      const docRef = `ADJ-${idempotencyKey}`;
      const nowStr = getNowAlgiersStamp();

      if (diffShop !== 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: product.id,
          location: 'shop',
          qtyChange: diffShop,
          valuationRateCents: unitCost,
          voucherType: 'Manual Adjustment',
          voucherRef: docRef,
          createdBy: created_by,
        });
      }
      if (diffWarehouse !== 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: product.id,
          location: 'warehouse',
          qtyChange: diffWarehouse,
          valuationRateCents: unitCost,
          voucherType: 'Manual Adjustment',
          voucherRef: docRef,
          createdBy: created_by,
        });
      }

      recordInventoryVarianceLedger(db, {
        wholeDinarValueDiffCents,
        valueDiff,
        docRef,
        nowStr,
        actorId: req.user?.id ?? req.user?.uid ?? null,
      });

      logAudit(
        req.user ? req.user.username : created_by,
        'STOCK_ADJUSTMENT',
        'product',
        productId,
        {
          oldShop,
          newShop,
          oldWarehouse,
          newWarehouse,
          reason,
        },
        req.ip
      );

      return { duplicate: false, adjId, docRef };
    });

    const txResult = tx();
    if (txResult.duplicate) {
      return res.json({ ok: true, duplicate: true, adjustment: txResult.adjustment });
    }
    const adjustment = db
      .prepare('SELECT * FROM inventory_adjustments WHERE id = ?')
      .get(txResult.adjId);
    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);

    io.emit('products_delta', updatedProduct ? [updatedProduct] : []);
    io.emit('stock_ledger_updated', true);
    if (txResult.docRef) emitLedgerDelta(io, db, txResult.docRef);

    res.json({ ok: true, success: true, duplicate: false, adjustment, product: updatedProduct });
  } catch (e) {
    if (e && e.statusCode === 404) {
      return res.status(404).json({ error: 'product not found' });
    }
    if (isStockLedgerError(e)) {
      return res.status(500).json({
        error: 'فشل تسجيل تسوية المخزون في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    if (e && e.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const existing = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (existing) return res.json({ ok: true, duplicate: true, adjustment: existing });
    }
    console.error('[inventory/adjust]', e);
    res.status(500).json({ error: 'adjust failed' });
  }
});

// GET /api/inventory/adjustments
router.get('/inventory/adjustments', requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const rows = since
      ? db
          .prepare(
            'SELECT * FROM inventory_adjustments WHERE created_at > ? ORDER BY created_at DESC'
          )
          .all(since)
      : db.prepare('SELECT * FROM inventory_adjustments ORDER BY created_at DESC LIMIT 200').all();
    rows.forEach(r => {
      if (r.valueDiffCents == null) {
        r.valueDiffCents = r.valueDiff != null ? toCents(r.valueDiff) : 0;
      }
    });
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(requireCents(r, 'valueDiffCents', 'فارق القيمة')),
      0
    );
    res.json({ count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/adjustments]', e);
    res.status(500).json({ error: 'report failed' });
  }
});

// GET /api/inventory/ledger
router.get('/inventory/ledger', requireRole('admin'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT sl.*, p.name as productName, p.barcode as productBarcode
      FROM stock_ledger sl
      JOIN products p ON sl.product_id = p.id
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT 1000
    `
      )
      .all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/inventory/reconcile
router.post('/inventory/reconcile', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const {
      reconciliationItems,
      sessionId: reqSessionId,
      reason: reqReason,
      idempotencyKey: bodyIdemKey,
    } = req.body || {};
    const idempotencyKey = bodyIdemKey || req.headers['idempotency-key'];
    if (!Array.isArray(reconciliationItems)) {
      return res.status(400).json({ error: 'reconciliationItems must be an array' });
    }

    const sessionId = reqSessionId || `BULK-${crypto.randomUUID().slice(0, 8)}`;
    const createdBy = req.user?.username || 'system';
    const nowStr = getNowAlgiersStamp();
    const updatedProducts = [];
    let isDuplicate = false;
    let resolvedSessionId = sessionId;

    db.transaction(() => {
      const recKey = idempotencyKey ? `REC:${idempotencyKey}` : null;
      if (recKey && hasTable(db, 'idempotency_keys')) {
        const existingRec = db
          .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
          .get(recKey);
        if (existingRec) {
          isDuplicate = true;
          resolvedSessionId = existingRec.document_id || sessionId;
          return;
        }
      }

      const getProduct = db.prepare(
        'SELECT id, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products WHERE id=?'
      );
      const updateProduct = db.prepare(
        'UPDATE products SET shopStock=?, warehouseStock=? WHERE id=?'
      );
      const insertAdjustment = db.prepare(
        `INSERT INTO inventory_adjustments
          (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );

      reconciliationItems.forEach((item, idx) => {
        const p = getProduct.get(item.productId);
        if (p) {
          const oldShop = p.shopStock || 0;
          const oldWarehouse = p.warehouseStock || 0;
          const newShop = item.shopStock !== undefined ? Number(item.shopStock) : oldShop;
          const newWarehouse =
            item.warehouseStock !== undefined ? Number(item.warehouseStock) : oldWarehouse;
          if (
            !Number.isFinite(newShop) ||
            newShop < 0 ||
            !Number.isFinite(newWarehouse) ||
            newWarehouse < 0
          ) {
            const err = new Error('Stock quantities must be non-negative numbers');
            err.statusCode = 400;
            throw err;
          }

          const shopDiff = newShop - oldShop;
          const warehouseDiff = newWarehouse - oldWarehouse;
          const unitCostCents = p.buyPriceCents ?? toCents(p.buyPrice || 0);
          const docRef = `REC-${sessionId}-${p.id}`;

          if (shopDiff !== 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: p.id,
              location: 'shop',
              qtyChange: shopDiff,
              valuationRateCents: unitCostCents,
              voucherType: 'Stock Reconciliation',
              voucherRef: docRef,
              createdBy,
            });
          }
          if (warehouseDiff !== 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: p.id,
              location: 'warehouse',
              qtyChange: warehouseDiff,
              valuationRateCents: unitCostCents,
              voucherType: 'Stock Reconciliation',
              voucherRef: docRef,
              createdBy,
            });
          }

          updateProduct.run(newShop, newWarehouse, item.productId);

          if (shopDiff !== 0 || warehouseDiff !== 0) {
            const qtyDiff = shopDiff + warehouseDiff;
            const rawValueDiffCents = mulCents(unitCostCents, qtyDiff);
            const wholeDinarValueDiffCents =
              rawValueDiffCents === 0
                ? 0
                : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
            const valueDiff = fromCents(wholeDinarValueDiffCents);

            insertAdjustment.run(
              p.id,
              oldShop,
              oldWarehouse,
              newShop,
              newWarehouse,
              shopDiff,
              warehouseDiff,
              valueDiff,
              wholeDinarValueDiffCents,
              item.reason || reqReason || 'جرد جماعي',
              createdBy,
              sessionId,
              idempotencyKey
                ? `${idempotencyKey}:${p.id}:${idx}`
                : `${docRef}-${idx}-${crypto.randomUUID().slice(0, 6)}`
            );

            recordInventoryVarianceLedger(db, {
              wholeDinarValueDiffCents,
              valueDiff,
              docRef,
              nowStr,
              descSuffix: 'جرد جماعي',
              actorId: req.user?.id ?? req.user?.uid ?? null,
            });

            logAudit(
              createdBy,
              'STOCK_RECONCILIATION',
              'product',
              String(p.id),
              { oldShop, newShop, oldWarehouse, newWarehouse, sessionId },
              req.ip
            );
          }

          const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(p.id);
          if (updated) updatedProducts.push(updated);
        }
      });

      if (recKey && hasTable(db, 'idempotency_keys')) {
        db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, document_id) VALUES (?, ?)').run(
          recKey,
          sessionId
        );
      }
    })();

    if (!isDuplicate) {
      io.emit('products_delta', updatedProducts);
      io.emit('stock_ledger_updated', true);
      if (resolvedSessionId) {
        const recRows = db
          .prepare('SELECT * FROM ledger WHERE documentRef LIKE ? ORDER BY date DESC LIMIT 200')
          .all(`REC-${resolvedSessionId}-%`);
        if (recRows.length > 0) emitLedgerDelta(io, recRows);
      }
    }
    res.json({
      success: true,
      duplicate: isDuplicate,
      sessionId: resolvedSessionId,
      products: updatedProducts,
    });
  } catch (err) {
    if (err && err.statusCode === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل مطابقة المخزون في الدفتر.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// GET /api/inventory/valuation
router.get('/inventory/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare(
        `SELECT id, name, category, shopStock, warehouseStock, buyPrice, buyPriceCents, sellPrice, sellPriceCents
         FROM products
         WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
           AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))`
      )
      .all();

    let totalValueCents = 0;
    let totalRetailValueCents = 0;
    let totalQty = 0;
    const categoryBreakdown = {};

    products.forEach(p => {
      const qty = Math.max(0, (p.shopStock || 0) + (p.warehouseStock || 0));
      if (p.buyPriceCents == null) {
        p.buyPriceCents = p.buyPrice != null ? toCents(p.buyPrice) : 0;
      }
      if (p.sellPriceCents == null) {
        p.sellPriceCents = p.sellPrice != null ? toCents(p.sellPrice) : 0;
      }
      const valueCents = mulCents(requireCents(p, 'buyPriceCents', 'سعر الشراء'), qty);
      const retailCents = mulCents(requireCents(p, 'sellPriceCents', 'سعر البيع'), qty);
      totalValueCents += valueCents;
      totalRetailValueCents += retailCents;
      totalQty += qty;

      const cat = p.category || 'غير مصنف';
      if (!categoryBreakdown[cat]) {
        categoryBreakdown[cat] = { qty: 0, value: 0, retailValue: 0, profit: 0 };
      }
      categoryBreakdown[cat].qty += qty;
      categoryBreakdown[cat].value += fromCents(valueCents);
      categoryBreakdown[cat].retailValue += fromCents(retailCents);
      categoryBreakdown[cat].profit += fromCents(retailCents - valueCents);
    });

    const totalValue = fromCents(totalValueCents);
    const totalRetailValue = fromCents(totalRetailValueCents);
    const expectedProfit = Math.round((totalRetailValue - totalValue) * 100) / 100;
    const marginPercent =
      totalRetailValue > 0 ? Math.round((expectedProfit / totalRetailValue) * 100 * 100) / 100 : 0;

    res.json({
      totalValue: fromCents(totalValueCents),
      totalRetailValue,
      expectedProfit,
      marginPercent,
      totalQty,
      categoryBreakdown,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/inventory/sessions
router.get('/inventory/sessions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to, user } = req.query;
    let sql = `SELECT sessionId, created_by,
          MIN(created_at) AS started_at,
          COUNT(*) AS itemCount,
          SUM(COALESCE(valueDiffCents, CAST(ROUND(valueDiff * 100) AS INTEGER))) AS totalValueDiffCents
        FROM inventory_adjustments
        WHERE sessionId IS NOT NULL`;
    const params = [];
    if (from) {
      sql += ' AND created_at >= ?';
      params.push(from.toString());
    }
    if (to) {
      sql += ' AND created_at <= ?';
      params.push(to.toString());
    }
    if (user) {
      sql += ' AND created_by = ?';
      params.push(user.toString());
    }
    sql += ' GROUP BY sessionId, created_by ORDER BY started_at DESC LIMIT 500';
    const sessions = db
      .prepare(sql)
      .all(...params)
      .map(s => ({
        ...s,
        totalValueDiff: fromCents(s.totalValueDiffCents || 0),
      }));
    sessions.forEach(s => {
      delete s.totalValueDiffCents;
    });
    res.json({ count: sessions.length, sessions });
  } catch (e) {
    console.error('[inventory/sessions]', e);
    res.status(500).json({ error: 'sessions failed' });
  }
});

// GET /api/inventory/sessions/:id
router.get('/inventory/sessions/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT a.*, p.name AS productName
        FROM inventory_adjustments a
        LEFT JOIN products p ON p.id = a.productId
        WHERE a.sessionId = ? ORDER BY a.created_at ASC`
      )
      .all(req.params.id);
    rows.forEach(r => {
      if (r.valueDiffCents == null) {
        r.valueDiffCents = r.valueDiff != null ? toCents(r.valueDiff) : 0;
      }
    });
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(requireCents(r, 'valueDiffCents', 'فارق القيمة')),
      0
    );
    res.json({ sessionId: req.params.id, count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/session detail]', e);
    res.status(500).json({ error: 'session detail failed' });
  }
});

// GET /api/inventory/low-stock
router.get('/inventory/low-stock', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, name, barcode, category, shopStock, warehouseStock, minStock,
          (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) AS totalStock,
          (minStock - (COALESCE(shopStock,0) + COALESCE(warehouseStock,0))) AS deficit
        FROM products
        WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
          AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
          AND minStock IS NOT NULL AND minStock > 0
          AND (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) < minStock
        ORDER BY deficit DESC`
      )
      .all();
    res.json({ count: rows.length, products: rows });
  } catch (e) {
    console.error('[inventory/low-stock]', e);
    res.status(500).json({ error: 'low-stock failed' });
  }
});

module.exports = { router };
