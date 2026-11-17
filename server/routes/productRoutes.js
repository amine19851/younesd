const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { validateProduct } = require('../middleware/validate');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { idem } = require('../services/idempotencyService');
const { io } = require('./ioShim');
const { normalizeSalePriceDinars, validatePricing } = require('../money');

function syncProductBatches(dbInstance, productId, expiryBatches, defaultCost = 0) {
  if (expiryBatches === undefined || expiryBatches === null) return;
  let list = [];
  if (typeof expiryBatches === 'string') {
    try {
      list = JSON.parse(expiryBatches);
    } catch {
      list = [];
    }
  } else if (Array.isArray(expiryBatches)) {
    list = expiryBatches;
  }

  try {
    const existingBatches = dbInstance
      .prepare(
        'SELECT id, batchNumber, quantityCents, expiryDate FROM product_batches WHERE productId = ?'
      )
      .all(productId);

    const existingMap = new Map();
    for (const eb of existingBatches) {
      existingMap.set(eb.batchNumber, eb);
    }

    const seenBatchNumbers = new Set();
    const insertStmt = dbInstance.prepare(`
      INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStmt = dbInstance.prepare(`
      UPDATE product_batches 
      SET quantityCents = ?, expiryDate = ?
      WHERE id = ?
    `);
    const deleteStmt = dbInstance.prepare(`
      DELETE FROM product_batches WHERE id = ?
    `);

    for (const b of list) {
      if (!b || !b.batchNo || !b.expiryDate) continue;
      seenBatchNumbers.add(b.batchNo);
      const qty = typeof b.qty === 'number' ? b.qty : parseFloat(b.qty) || 0;
      const qtyCents = Math.round(qty * 100);
      const costCents = Math.round((typeof b.cost === 'number' ? b.cost : defaultCost) * 100);

      const existing = existingMap.get(b.batchNo);
      if (existing) {
        updateStmt.run(qtyCents, b.expiryDate, existing.id);
      } else {
        const batchId = 'BATCH-' + crypto.randomUUID();
        insertStmt.run(
          batchId,
          productId,
          b.batchNo,
          b.expiryDate,
          qtyCents,
          costCents,
          new Date().toISOString()
        );
      }
    }

    for (const eb of existingBatches) {
      if (!seenBatchNumbers.has(eb.batchNumber)) {
        deleteStmt.run(eb.id);
      }
    }
  } catch {
    /* ignore if product_batches table not migrated */
  }
}

// ==========================================
// GET /api/products
// ==========================================
router.get('/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const products = db
      .prepare("SELECT * FROM products WHERE status IS NULL OR status != 'deleted'")
      .all();

    try {
      const batches = db
        .prepare(
          'SELECT productId, batchNumber as batchNo, quantityCents as qtyCents, expiryDate FROM product_batches WHERE quantityCents > 0'
        )
        .all();
      const batchesByProd = {};
      for (const b of batches) {
        if (!batchesByProd[b.productId]) batchesByProd[b.productId] = [];
        batchesByProd[b.productId].push({
          batchNo: b.batchNo,
          qty: b.qtyCents / 100,
          expiryDate: b.expiryDate,
        });
      }

      const sales = db.prepare('SELECT productId, date, qty FROM product_daily_sales').all();
      const salesByProd = {};
      for (const s of sales) {
        if (!salesByProd[s.productId]) salesByProd[s.productId] = [];
        salesByProd[s.productId].push({ date: s.date, qty: s.qty });
      }

      for (const p of products) {
        p.expiryBatches = batchesByProd[p.id] ? JSON.stringify(batchesByProd[p.id]) : '[]';
        p.salesHistory = salesByProd[p.id] ? JSON.stringify(salesByProd[p.id]) : '[]';
      }
    } catch {
      /* ignore if tables not fully migrated yet */
    }

    res.json(products);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// POST /api/products
// ==========================================
router.post('/products', requireRole('admin'), validateProduct, (req, res) => {
  try {
    const p = req.body;

    if (p.sellPrice !== undefined) p.sellPrice = normalizeSalePriceDinars(p.sellPrice);
    if (p.creditPrice !== undefined) p.creditPrice = normalizeSalePriceDinars(p.creditPrice);
    if (p.wholesalePrice !== undefined)
      p.wholesalePrice = normalizeSalePriceDinars(p.wholesalePrice);
    if (p.semiWholesalePrice !== undefined)
      p.semiWholesalePrice = normalizeSalePriceDinars(p.semiWholesalePrice);
    if (p.idempotencyKey) {
      const existIdem = db
        .prepare('SELECT * FROM products WHERE idempotencyKey = ?')
        .get(p.idempotencyKey);
      if (existIdem)
        return res.json({
          success: true,
          duplicate: true,
          product: existIdem,
          idMap: { [p.id]: existIdem.id },
        });
    }

    const priceCheck = validatePricing(p.buyPrice, {
      sellPrice: p.sellPrice,
      creditPrice: p.creditPrice,
      wholesalePrice: p.wholesalePrice,
      semiWholesalePrice: p.semiWholesalePrice,
    });
    if (!priceCheck.valid && !p.forcePrice) {
      return res.status(400).json({
        error: 'Sale price must be greater than purchase price',
        field: priceCheck.field,
        salePrice: priceCheck.salePrice,
        buyPrice: priceCheck.buyPrice,
        code: priceCheck.code,
      });
    }

    let newProduct;
    let newProductId;
    let idMap = {};
    db.transaction(() => {
      let existingId = null;
      if (p.barcode && p.barcode.trim() !== '') {
        const exist = db.prepare('SELECT id FROM products WHERE barcode = ?').get(p.barcode);
        if (exist) existingId = exist.id;
      }

      if (existingId) {
        const existingProd = db
          .prepare('SELECT expiryBatches, buyPrice FROM products WHERE id = ?')
          .get(existingId);
        let mergedBatches = [];
        try {
          mergedBatches =
            typeof existingProd?.expiryBatches === 'string'
              ? JSON.parse(existingProd.expiryBatches || '[]')
              : existingProd?.expiryBatches || [];
        } catch {
          mergedBatches = [];
        }
        const incomingBatches = Array.isArray(p.expiryBatches) ? p.expiryBatches : [];
        for (const b of incomingBatches) {
          if (b && b.batchNo && b.expiryDate) {
            const idx = mergedBatches.findIndex(mb => mb.batchNo === b.batchNo);
            if (idx >= 0) {
              mergedBatches[idx] = b;
            } else {
              mergedBatches.push(b);
            }
          }
        }

        db.prepare(
          `
          UPDATE products SET 
            wholesaleBarcode = COALESCE(?, wholesaleBarcode), name = COALESCE(?, name), category = COALESCE(?, category),
            unitType = COALESCE(?, unitType), unitsPerPack = COALESCE(?, unitsPerPack),
            buyPrice = COALESCE(?, buyPrice), sellPrice = COALESCE(?, sellPrice), creditPrice = COALESCE(?, creditPrice),
            wholesalePrice = COALESCE(?, wholesalePrice), semiWholesalePrice = COALESCE(?, semiWholesalePrice),
            shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, minStock = COALESCE(?, minStock),
            expiryBatches = ?, status = COALESCE(?, status), imageUrl = COALESCE(?, imageUrl), updated_at = datetime('now')
          WHERE id = ?
        `
        ).run(
          p.wholesaleBarcode,
          p.name,
          p.category,
          p.unitType,
          p.unitsPerPack,
          p.buyPrice,
          p.sellPrice,
          p.creditPrice,
          p.wholesalePrice,
          p.semiWholesalePrice,
          p.shopStock || 0,
          p.warehouseStock || 0,
          p.minStock,
          JSON.stringify(mergedBatches),
          p.status,
          p.imageUrl,
          existingId
        );
        newProductId = existingId;
        if (incomingBatches.length > 0) {
          syncProductBatches(
            db,
            existingId,
            mergedBatches,
            p.buyPrice ?? existingProd?.buyPrice ?? 0
          );
        }
      } else {
        const stmt = db.prepare(`
          INSERT INTO products (
            barcode, wholesaleBarcode, name, category, unitType, unitsPerPack,
            buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice,
            shopStock, warehouseStock, minStock, expiryBatches, salesHistory, status, imageUrl, metadata, idempotencyKey
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const info = stmt.run(
          p.barcode || '',
          p.wholesaleBarcode || '',
          p.name,
          p.category || '',
          p.unitType || 'piece',
          p.unitsPerPack || 1,
          p.buyPrice || 0,
          p.sellPrice || 0,
          p.creditPrice || 0,
          p.wholesalePrice || 0,
          p.semiWholesalePrice || 0,
          p.shopStock || 0,
          p.warehouseStock || 0,
          p.minStock || 10,
          JSON.stringify(p.expiryBatches || []),
          JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]),
          p.status || 'good',
          p.imageUrl || '',
          JSON.stringify(p.metadata || {}),
          p.idempotencyKey || null
        );
        newProductId = info.lastInsertRowid;
        syncProductBatches(db, newProductId, p.expiryBatches, p.buyPrice || 0);
      }
      if (p.shopStock && p.shopStock > 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: newProductId,
          location: 'shop',
          qtyChange: p.shopStock,
          valuationRate: p.buyPrice || 0,
          voucherType: 'Manual Adjustment',
          voucherRef: 'Initial Stock',
          createdBy: req.user?.username || 'system',
        });
      }
      if (p.warehouseStock && p.warehouseStock > 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: newProductId,
          location: 'warehouse',
          qtyChange: p.warehouseStock,
          valuationRate: p.buyPrice || 0,
          voucherType: 'Manual Adjustment',
          voucherRef: 'Initial Stock',
          createdBy: req.user?.username || 'system',
        });
      }
      newProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId);

      if (p.id && typeof p.id === 'string' && p.id.startsWith('tmp_')) {
        idMap[p.id] = newProductId;
      }
      if (p.idempotencyKey) {
        idem.recordOp(p.idempotencyKey, JSON.stringify({ product: newProduct, idMap }));
      }
    })();
    io.emit('products_delta', [newProduct]);
    res.json({ success: true, product: newProduct, idMap });
  } catch (error) {
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تسجيل الرصيد الافتتاحي للمنتج في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      if (req.body.idempotencyKey) {
        const again = idem.findOp(req.body.idempotencyKey);
        if (again)
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// PUT /api/products/:id
// ==========================================
router.put('/products/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const p = req.body;
    if (p.sellPrice !== undefined) p.sellPrice = normalizeSalePriceDinars(p.sellPrice);
    if (p.creditPrice !== undefined) p.creditPrice = normalizeSalePriceDinars(p.creditPrice);
    if (p.wholesalePrice !== undefined)
      p.wholesalePrice = normalizeSalePriceDinars(p.wholesalePrice);
    if (p.semiWholesalePrice !== undefined)
      p.semiWholesalePrice = normalizeSalePriceDinars(p.semiWholesalePrice);

    let checkBuyPrice = p.buyPrice;
    if (checkBuyPrice === undefined) {
      const current = db.prepare('SELECT buyPrice FROM products WHERE id = ?').get(id);
      if (current) checkBuyPrice = current.buyPrice;
    }

    const priceCheck = validatePricing(checkBuyPrice, {
      sellPrice: p.sellPrice,
      creditPrice: p.creditPrice,
      wholesalePrice: p.wholesalePrice,
      semiWholesalePrice: p.semiWholesalePrice,
    });

    if (!priceCheck.valid && !p.forcePrice) {
      return res.status(400).json({
        error: 'Sale price must be greater than purchase price',
        field: priceCheck.field,
        salePrice: priceCheck.salePrice,
        buyPrice: priceCheck.buyPrice,
        code: priceCheck.code,
      });
    }
    let updatedProduct;
    db.transaction(() => {
      const oldProduct = db
        .prepare('SELECT id, shopStock, warehouseStock FROM products WHERE id = ?')
        .get(id);

      const stmt = db.prepare(`
        UPDATE products SET
          barcode = ?, wholesaleBarcode = ?, name = ?, category = ?, unitType = ?, unitsPerPack = ?,
          buyPrice = ?, sellPrice = ?, creditPrice = ?, wholesalePrice = ?, semiWholesalePrice = ?,
          shopStock = ?, warehouseStock = ?, minStock = ?, expiryBatches = ?, salesHistory = ?, status = ?,
          imageUrl = ?, metadata = ?
        WHERE id = ?
      `);
      stmt.run(
        p.barcode,
        p.wholesaleBarcode,
        p.name,
        p.category,
        p.unitType,
        p.unitsPerPack,
        p.buyPrice,
        p.sellPrice,
        p.creditPrice,
        p.wholesalePrice,
        p.semiWholesalePrice,
        p.shopStock,
        p.warehouseStock,
        p.minStock,
        typeof p.expiryBatches === 'string'
          ? p.expiryBatches
          : JSON.stringify(p.expiryBatches || []),
        typeof p.salesHistory === 'string'
          ? p.salesHistory
          : JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]),
        p.status,
        p.imageUrl,
        typeof p.metadata === 'string' ? p.metadata : JSON.stringify(p.metadata || {}),
        id
      );

      if (p.expiryBatches !== undefined) {
        syncProductBatches(db, id, p.expiryBatches, p.buyPrice || 0);
      }

      if (oldProduct) {
        const shopDiff = (p.shopStock || 0) - (oldProduct.shopStock || 0);
        const warehouseDiff = (p.warehouseStock || 0) - (oldProduct.warehouseStock || 0);

        if (shopDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'shop',
            qtyChange: shopDiff,
            valuationRate: p.buyPrice || 0,
            voucherType: 'Manual Adjustment',
            voucherRef: null,
            createdBy: req.user?.username || 'system',
          });
        }
        if (warehouseDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'warehouse',
            qtyChange: warehouseDiff,
            valuationRate: p.buyPrice || 0,
            voucherType: 'Manual Adjustment',
            voucherRef: null,
            createdBy: req.user?.username || 'system',
          });
        }
      }

      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    })();
    io.emit('products_delta', [updatedProduct]);
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تعديل رصيد المخزون في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// DELETE /api/products/:id
// ==========================================
router.delete('/products/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;

    try {
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    } catch (dbErr) {
      if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(id);
      } else {
        throw dbErr;
      }
    }

    io.emit('products_deleted', id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/products/:id/batches
router.get(
  '/products/:id/batches',
  requireRole('admin', 'manager', 'cashier'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const batches = db
      .prepare(
        `
    SELECT id, batchNumber, expiryDate,
           quantityCents / 100.0 as quantity,
           costCents
    FROM product_batches
    WHERE productId = ? AND quantityCents > 0
    ORDER BY expiryDate ASC
  `
      )
      .all(id);
    res.json({ batches });
  })
);

// POST /api/products/:id/batches
router.post(
  '/products/:id/batches',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { batchNo, expiryDate, qty, cost } = req.body;
    if (!batchNo || !expiryDate) {
      return res.status(400).json({ error: 'batchNo and expiryDate are required' });
    }
    const qtyVal = parseFloat(qty) || 0;
    const qtyCents = Math.round(qtyVal * 100);
    const costCents = Math.round((parseFloat(cost) || 0) * 100);

    let batches = [];
    let updatedProduct = null;
    let notFound = false;
    db.transaction(() => {
      const product = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (!product) {
        notFound = true;
        return;
      }

      const existing = db
        .prepare('SELECT id FROM product_batches WHERE productId = ? AND batchNumber = ?')
        .get(id, batchNo);

      if (existing) {
        db.prepare('UPDATE product_batches SET quantityCents = ?, expiryDate = ? WHERE id = ?').run(
          qtyCents,
          expiryDate,
          existing.id
        );
      } else {
        const batchId = 'BATCH-' + crypto.randomUUID();
        db.prepare(
          `
          INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `
        ).run(batchId, id, batchNo, expiryDate, qtyCents, costCents, new Date().toISOString());
      }

      batches = db
        .prepare(
          'SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate FROM product_batches WHERE productId = ? AND quantityCents > 0 ORDER BY expiryDate ASC'
        )
        .all(id)
        .map(b => ({ batchNo: b.batchNo, qty: b.qtyCents / 100, expiryDate: b.expiryDate }));
      db.prepare('UPDATE products SET expiryBatches = ? WHERE id = ?').run(
        JSON.stringify(batches),
        id
      );
      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    })();

    if (notFound) {
      return res.status(404).json({ error: 'Product not found' });
    }
    if (updatedProduct) {
      io.emit('products_delta', [updatedProduct]);
    }
    res.json({ success: true, batches, product: updatedProduct });
  })
);

// DELETE /api/products/:id/batches/:batchNo
router.delete(
  '/products/:id/batches/:batchNo',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { id, batchNo } = req.params;
    let batches = [];
    let updatedProduct = null;
    let notFound = false;

    db.transaction(() => {
      const product = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (!product) {
        notFound = true;
        return;
      }

      db.prepare('DELETE FROM product_batches WHERE productId = ? AND batchNumber = ?').run(
        id,
        batchNo
      );

      batches = db
        .prepare(
          'SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate FROM product_batches WHERE productId = ? AND quantityCents > 0 ORDER BY expiryDate ASC'
        )
        .all(id)
        .map(b => ({ batchNo: b.batchNo, qty: b.qtyCents / 100, expiryDate: b.expiryDate }));
      db.prepare('UPDATE products SET expiryBatches = ? WHERE id = ?').run(
        JSON.stringify(batches),
        id
      );
      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    })();

    if (notFound) {
      return res.status(404).json({ error: 'Product not found' });
    }
    if (updatedProduct) {
      io.emit('products_delta', [updatedProduct]);
    }
    res.json({ success: true, batches, product: updatedProduct });
  })
);

// GET /api/batches/expiring
router.get(
  '/batches/expiring',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const days = parseInt(req.query.days) || 30;
    const cutoff = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const batches = db
      .prepare(
        `
    SELECT pb.*, p.name as productName
    FROM product_batches pb
    JOIN products p ON p.id = pb.productId
    WHERE pb.expiryDate <= ? AND pb.quantityCents > 0
    ORDER BY pb.expiryDate ASC
  `
      )
      .all(cutoff);
    res.json({ batches, cutoffDate: cutoff, daysAhead: days });
  })
);

module.exports = { router };
