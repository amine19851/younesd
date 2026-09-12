const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { validateProduct, validateCustomer } = require('../middleware/validate');
const router = express.Router();
const { db, recordStockLedgerEntry } = require('../db');
const { idem } = require('../services/idempotencyService');
const { logAudit } = require('../services/auditService');
const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('../constants');
const checkoutLogic = require('../checkoutLogic');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue } = require('../checkoutGuards');
const {
  readMoneyCents,
  fromCents,
  toCents,
  addCents,
  mulCents,
  normalizeSalePriceDinars,
  validatePricing,
} = require('../money');

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// ==========================================
// GET /api/products
// ==========================================
router.get('/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    // نرسل البيانات الخام، و React هو من سيقوم بفك التشفير (JSON.parse)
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
// GET /api/ledger
// ==========================================
router.get('/ledger', requireRole('admin'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (tableExists) {
      const ledger = db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all();
      res.json(ledger);
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/customers
// ==========================================
router.get('/customers', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'")
      .get();
    if (tableExists) {
      const rows = db.prepare('SELECT * FROM customers').all();
      res.json(
        rows.map(c => {
          const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
          delete out.currentDebt;
          return out;
        })
      );
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/documents
// ==========================================
router.get('/documents', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM documents').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/transactions
// ==========================================
router.get('/transactions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM transactions').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 1. إضافة منتج جديد
// ==========================================
router.post('/products', requireRole('admin'), validateProduct, (req, res) => {
  try {
    const p = req.body;

    // Normalize sale prices to nearest 5 dinars only if specified (business rule from DZD reality)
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
        db.prepare(
          `
          UPDATE products SET 
            wholesaleBarcode = COALESCE(?, wholesaleBarcode), name = COALESCE(?, name), category = COALESCE(?, category),
            unitType = COALESCE(?, unitType), unitsPerPack = COALESCE(?, unitsPerPack),
            buyPrice = COALESCE(?, buyPrice), sellPrice = COALESCE(?, sellPrice), creditPrice = COALESCE(?, creditPrice),
            wholesalePrice = COALESCE(?, wholesalePrice), semiWholesalePrice = COALESCE(?, semiWholesalePrice),
            shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, minStock = COALESCE(?, minStock),
            status = COALESCE(?, status), imageUrl = COALESCE(?, imageUrl), updated_at = datetime('now')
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
          p.status,
          p.imageUrl,
          existingId
        );
        newProductId = existingId;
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
      }
      if (p.shopStock && p.shopStock > 0) {
        recordStockLedgerEntry(
          newProductId,
          'shop',
          p.shopStock,
          p.buyPrice || 0,
          'Manual Adjustment',
          'Initial Stock'
        );
      }
      if (p.warehouseStock && p.warehouseStock > 0) {
        recordStockLedgerEntry(
          newProductId,
          'warehouse',
          p.warehouseStock,
          p.buyPrice || 0,
          'Manual Adjustment',
          'Initial Stock'
        );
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
// 2. تعديل منتج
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

    // For PUT, if buyPrice is omitted, fetch current from db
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
        .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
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

      if (oldProduct) {
        const shopDiff = (p.shopStock || 0) - (oldProduct.shopStock || 0);
        const warehouseDiff = (p.warehouseStock || 0) - (oldProduct.warehouseStock || 0);

        if (shopDiff !== 0) {
          recordStockLedgerEntry(id, 'shop', shopDiff, p.buyPrice || 0, 'Manual Adjustment');
        }
        if (warehouseDiff !== 0) {
          recordStockLedgerEntry(
            id,
            'warehouse',
            warehouseDiff,
            p.buyPrice || 0,
            'Manual Adjustment'
          );
        }
      }

      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    })();
    io.emit('products_delta', [updatedProduct]);
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 3. حذف منتج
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

    // لإرسال حدث الحذف للمزامنة، نرسل معرف المنتج المحذوف
    io.emit('products_deleted', id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 4. تعبئة وتفريغ مخزون (Pack / Unpack)
// ==========================================
router.post('/inventory/pack-unpack', requireRole('admin'), (req, res) => {
  try {
    const { productId, shopStock, warehouseStock } = req.body;
    let updatedProduct;
    db.transaction(() => {
      const oldProduct = db
        .prepare('SELECT shopStock, warehouseStock, buyPrice FROM products WHERE id = ?')
        .get(productId);
      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        shopStock,
        warehouseStock,
        productId
      );

      if (oldProduct) {
        const shopDiff = shopStock - (oldProduct.shopStock || 0);
        const warehouseDiff = warehouseStock - (oldProduct.warehouseStock || 0);

        if (shopDiff !== 0) {
          recordStockLedgerEntry(
            productId,
            'shop',
            shopDiff,
            oldProduct.buyPrice || 0,
            'Manual Adjustment',
            'Pack/Unpack'
          );
        }
        if (warehouseDiff !== 0) {
          recordStockLedgerEntry(
            productId,
            'warehouse',
            warehouseDiff,
            oldProduct.buyPrice || 0,
            'Manual Adjustment',
            'Pack/Unpack'
          );
        }
      }

      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    })();
    io.emit('products_delta', [updatedProduct]);
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 5. تسجيل تسوية جرد (Server-Authoritative)
// ==========================================
router.post('/inventory/adjust', requireRole('admin'), (req, res) => {
  const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'];
  try {
    const {
      productId,
      countedShop,
      countedWarehouse,
      baseShop: reqBaseShop,
      baseWarehouse: reqBaseWarehouse,
      reason,
      sessionId,
    } = req.body || {};
    // Server-authoritative audit field: the actor comes from the authenticated
    // session (requireRole guarantees req.user), never from the client payload.
    const created_by = req.user?.username || 'unknown';

    if (!productId || !idempotencyKey)
      return res.status(400).json({ error: 'productId and idempotencyKey are required' });

    // Idempotency: same key -> return stored result without re-applying
    const existing = db
      .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
      .get(idempotencyKey);
    if (existing) return res.json({ ok: true, duplicate: true, adjustment: existing });

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) return res.status(404).json({ error: 'product not found' });

    const oldShop = product.shopStock || 0;
    const oldWarehouse = product.warehouseStock || 0;
    let newShop = oldShop;
    if (countedShop !== undefined && countedShop !== null) {
      const v = Number(countedShop);
      if (v === 0) {
        newShop = 0;
      } else {
        newShop = assertValidQuantityValue(v, {
          productId,
          isScale: req.body.isScale === true,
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
          isScale: req.body.isScale === true,
          barcode: product.barcode,
          productBarcode: product.barcode,
        });
      }
    }
    const baseShop = reqBaseShop !== undefined ? Number(reqBaseShop) : oldShop;
    const diffShop = newShop - baseShop;
    const baseWarehouse = reqBaseWarehouse !== undefined ? Number(reqBaseWarehouse) : oldWarehouse;
    const diffWarehouse = newWarehouse - baseWarehouse;
    const unitCost = readMoneyCents(product, 'buyPriceCents', 'buyPrice');

    // STEP 2: احسب الفارق والقيمة
    const qtyDiff = diffShop + diffWarehouse;
    // D2PLUS-FIX-01: rounds fromCents(mulCents(unitCost, qtyDiff)) to whole dinars
    // (signed-magnitude ceiling) so the ledger INSERT satisfies the S-2 CHECK constraints.
    const rawValueDiffCents = mulCents(unitCost, qtyDiff);
    const wholeDinarValueDiffCents =
      rawValueDiffCents === 0
        ? 0
        : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
    const valueDiff = fromCents(wholeDinarValueDiffCents);

    // STEP 1: الذرّية (Transaction)
    const tx = db.transaction(() => {
      // تحديث الكميات
      db.prepare(
        'UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?'
      ).run(diffShop, diffWarehouse, productId);

      const info = db
        .prepare(
          `INSERT INTO inventory_adjustments
        (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, reason, created_by, sessionId, idempotencyKey)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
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
          reason || '',
          created_by || '',
          sessionId || null,
          idempotencyKey
        );

      const adjId = info.lastInsertRowid;
      const docRef = `ADJ-${idempotencyKey}`;
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const txTime = Date.now();

      // STEP 3: دفتر المخزون
      if (diffShop !== 0) {
        recordStockLedgerEntry(
          productId,
          'shop',
          diffShop,
          fromCents(unitCost),
          'Manual Adjustment',
          docRef,
          created_by
        );
      }
      if (diffWarehouse !== 0) {
        recordStockLedgerEntry(
          productId,
          'warehouse',
          diffWarehouse,
          fromCents(unitCost),
          'Manual Adjustment',
          docRef,
          created_by
        );
      }

      // STEP 4: القيد المحاسبي
      if (valueDiff !== 0) {
        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const absValue = Math.abs(valueDiff);

        if (valueDiff < 0) {
          // Shrinkage: Debit Inventory Shrinkage, Credit Inventory
          insertLedger.run(
            `LED-${txTime}-SHR`,
            nowStr,
            'Inventory Shrinkage',
            absValue,
            0,
            'تسوية نقص مخزون',
            docRef
          );
          insertLedger.run(
            `LED-${txTime}-INV`,
            nowStr,
            'Inventory',
            0,
            absValue,
            'تسوية نقص مخزون',
            docRef
          );
        } else {
          // Gain: Debit Inventory, Credit Inventory Gain
          insertLedger.run(
            `LED-${txTime}-INV`,
            nowStr,
            'Inventory',
            absValue,
            0,
            'تسوية زيادة مخزون',
            docRef
          );
          insertLedger.run(
            `LED-${txTime}-GAIN`,
            nowStr,
            'Inventory Gain',
            0,
            absValue,
            'تسوية زيادة مخزون',
            docRef
          );
        }
      }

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

      return adjId;
    });

    const id = tx();
    const adjustment = db.prepare('SELECT * FROM inventory_adjustments WHERE id = ?').get(id);

    io.emit('products_delta', db.prepare('SELECT * FROM products WHERE id = ?').all(productId));
    io.emit('stock_ledger_updated', true);
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );

    res.json({ ok: true, duplicate: false, adjustment });
  } catch (e) {
    if (e && e.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    // Race-condition guard: if two concurrent requests both pass the
    // pre-tx duplicate check, the second INSERT hits SQLITE_CONSTRAINT
    // on the UNIQUE idempotencyKey.  Return the stored result instead of 500.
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

// ==========================================
// تقرير تعديلات الجرد
// ==========================================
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
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(readMoneyCents(r, 'valueDiffCents', 'valueDiff')),
      0
    );
    res.json({ count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/adjustments]', e);
    res.status(500).json({ error: 'report failed' });
  }
});

// ==========================================
// جلب دفتر قيود المخزون
// ==========================================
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

// ==========================================
// جرد وتسوية المخزون الجماعي
// ==========================================
router.post('/inventory/reconcile', requireRole('admin'), (req, res) => {
  try {
    const { reconciliationItems } = req.body;
    if (!Array.isArray(reconciliationItems)) {
      return res.status(400).json({ error: 'reconciliationItems must be an array' });
    }

    db.transaction(() => {
      const getProduct = db.prepare(
        'SELECT shopStock, warehouseStock, buyPrice FROM products WHERE id=?'
      );
      const updateProduct = db.prepare(
        'UPDATE products SET shopStock=?, warehouseStock=? WHERE id=?'
      );

      reconciliationItems.forEach(item => {
        const p = getProduct.get(item.productId);
        if (p) {
          const shopDiff = item.shopStock - p.shopStock;
          const warehouseDiff = item.warehouseStock - p.warehouseStock;

          if (shopDiff !== 0) {
            recordStockLedgerEntry(
              item.productId,
              'shop',
              shopDiff,
              item.buyPrice || p.buyPrice || 0,
              'Stock Reconciliation',
              'Bulk Reconcile'
            );
          }
          if (warehouseDiff !== 0) {
            recordStockLedgerEntry(
              item.productId,
              'warehouse',
              warehouseDiff,
              item.buyPrice || p.buyPrice || 0,
              'Stock Reconciliation',
              'Bulk Reconcile'
            );
          }

          updateProduct.run(item.shopStock, item.warehouseStock, item.productId);
        }
      });
    })();

    io.emit('products_delta', db.prepare('SELECT * FROM products').all());
    io.emit('stock_ledger_updated', true);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// تقرير تقييم المخزون المالي
// ==========================================
router.get('/inventory/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare(
        'SELECT id, name, category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
      )
      .all();

    let totalValueCents = 0;
    let totalQty = 0;
    const categoryBreakdown = {};

    products.forEach(p => {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const valueCents = mulCents(readMoneyCents(p, 'buyPriceCents', 'buyPrice'), qty);
      totalValueCents += valueCents;
      totalQty += qty;

      const cat = p.category || 'غير مصنف';
      if (!categoryBreakdown[cat]) {
        categoryBreakdown[cat] = { qty: 0, value: 0 };
      }
      categoryBreakdown[cat].qty += qty;
      categoryBreakdown[cat].value += fromCents(valueCents);
    });

    res.json({
      totalValue: fromCents(totalValueCents),
      totalQty,
      categoryBreakdown,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 6. تسجيل فاتورة توريد من مورد (Purchase Invoice)
// ==========================================
router.post('/purchase', requireRole('admin'), (req, res) => {
  const { products, items, idempotencyKey, supplierId } = req.body;
  const productsList = products || items;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!productsList || !Array.isArray(productsList))
    return res.status(400).json({ error: 'products/items array required' });
  const seenOp = idem.findOp(idempotencyKey);
  if (seenOp)
    return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });

  try {
    let resultDoc;
    let idMap = {};
    db.transaction(() => {
      const docId = 'DOC-PUR-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      let totalAmountCents = 0;

      // Early supplier validation
      let supplierName = '';
      if (supplierId) {
        const supplier = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(supplierId);
        if (!supplier) throw new Error(`Supplier ${supplierId} not found`);
        supplierName = supplier.name;
      }

      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, shopStock=?, expiryBatches=? WHERE id=?'
      );

      productsList.forEach(p => {
        if (p.buyPrice !== undefined && p.buyPrice !== null && Number(p.buyPrice) < 0) {
          throw new Error('buyPrice cannot be negative');
        }

        const qtyAdded = assertValidQuantityValue(p.qtyAdded || 0, {
          productId: p.productId || p.id,
          isScale: p.isScale === true,
          barcode: p.barcode,
        });
        totalAmountCents = addCents(totalAmountCents, mulCents(toCents(p.buyPrice || 0), qtyAdded));
        const existing = getProductStmt.get(p.productId || p.id);
        if (!existing) throw new Error(`Product ${p.productId || p.id} not found`);

        const expiryBatches =
          typeof existing.expiryBatches === 'string'
            ? JSON.parse(existing.expiryBatches || '[]')
            : existing.expiryBatches || [];
        const incomingBatches =
          typeof p.expiryBatches === 'string'
            ? JSON.parse(p.expiryBatches || '[]')
            : p.expiryBatches || [];
        const mergedBatches = [...expiryBatches];
        incomingBatches.forEach(b => {
          if (!mergedBatches.some(mb => mb.batchNo === b.batchNo)) mergedBatches.push(b);
        });

        updateProductStmt.run(
          p.buyPrice,
          existing.shopStock + qtyAdded,
          JSON.stringify(mergedBatches),
          existing.id
        );
        if (qtyAdded > 0) {
          recordStockLedgerEntry(
            existing.id,
            'shop',
            qtyAdded,
            p.buyPrice || 0,
            'Purchase Receipt',
            docId
          );
        }

        if (p.batchNumber && p.expiryDate) {
          const batchId = 'BATCH-' + require('crypto').randomUUID();
          const qtyStored = Math.round((p.qtyAdded || 0) * 100);
          const costC = toCents(p.buyPrice || 0);
          db.prepare(
            `
            INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `
          ).run(
            batchId,
            existing.id,
            p.batchNumber,
            p.expiryDate,
            qtyStored,
            costC,
            new Date().toISOString()
          );
        }
      });

      const roundedTotalCents = ceilToDinarCents(totalAmountCents);
      const totalAmount = fromCents(roundedTotalCents);

      const details = { source: 'Server-Authoritative Purchase', itemsCount: productsList.length };
      const metadata = supplierId ? { supplierId } : {};

      resultDoc = {
        id: docId,
        type: 'purchase',
        date: nowStr,
        amount: totalAmount,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'purchase',
        nowStr,
        totalAmount,
        'posted',
        JSON.stringify(details),
        JSON.stringify(metadata)
      );

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'Inventory',
        totalAmount,
        0,
        `وصل استلام مشتريات - ${docId}`,
        docId
      );

      const apDesc = supplierName
        ? `ذمم موردين - ${supplierName} - ${docId}`
        : `ذمم موردين - ${docId}`;

      insertLedger.run(`LED-${docId}-2`, nowStr, 'AccountsPayable', 0, totalAmount, apDesc, docId);

      if (supplierId) {
        db.prepare('UPDATE suppliers SET balanceCents = balanceCents + ? WHERE id = ?').run(
          roundedTotalCents,
          supplierId
        );
      }

      idem.record(idempotencyKey, docId);
      idem.recordOp(idempotencyKey, JSON.stringify({ document: resultDoc, idMap }));
    })();

    io.emit('products_delta', db.prepare('SELECT * FROM products').all());
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    if (supplierId) {
      io.emit(
        'suppliers_updated',
        db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
      );
    }
    res.json({ success: true, document: resultDoc, idMap });
  } catch (error) {
    if (error && error.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.findOp(idempotencyKey);
      if (again)
        return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
    }
    res.status(500).json({ error: 'Transaction Failed', details: error.message });
  }
});

// ==========================================
// 7. إدارة الزبائن
// ==========================================
router.post('/customers', requireRole('admin', 'manager'), validateCustomer, (req, res) => {
  try {
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
      debt: c.debt,
      lifetimeValue: c.lifetimeValue,
    });
    if (rejected) return;
    if (c.idempotencyKey) {
      const seen = idem.findOp(c.idempotencyKey);
      if (seen)
        return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }

    let formattedCust;
    let idMap = {};
    db.transaction(() => {
      const info = db
        .prepare(
          `
        INSERT INTO customers (
          name, phone, category, creditLimit, currentDebt, loyaltyPoints, lifetimeValue, blacklist, address, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
        )
        .run(
          c.name,
          c.phone || '',
          c.category || 'عادي',
          c.creditLimit || 10000,
          c.debt || 0,
          c.loyaltyPoints || 0,
          c.lifetimeValue || 0,
          c.blacklist ? 1 : 0,
          c.address || '',
          c.note || ''
        );

      const newCustId = info.lastInsertRowid;
      const newCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(newCustId);
      formattedCust = { ...newCust, debt: newCust.currentDebt, blacklist: !!newCust.blacklist };
      delete formattedCust.currentDebt;

      if (c.id && typeof c.id === 'string' && c.id.startsWith('tmp_')) {
        idMap[c.id] = newCustId;
      }
      if (c.idempotencyKey) {
        idem.recordOp(c.idempotencyKey, JSON.stringify({ customer: formattedCust, idMap }));
      }
    })();

    const allCustomers = db
      .prepare('SELECT * FROM customers')
      .all()
      .map(c => {
        const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    res.json({ success: true, customer: formattedCust, idMap });
  } catch (error) {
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

router.get('/customers/:id', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    res.json({ success: true, customer });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
      debt: c.debt,
      lifetimeValue: c.lifetimeValue,
    });
    if (rejected) return;
    db.prepare(
      `
      UPDATE customers SET
        name = ?, phone = ?, category = ?, creditLimit = ?, currentDebt = ?, loyaltyPoints = ?,
        lifetimeValue = ?, blacklist = ?, address = ?, note = ?
      WHERE id = ?
    `
    ).run(
      c.name,
      c.phone,
      c.category,
      c.creditLimit,
      c.debt,
      c.loyaltyPoints,
      c.lifetimeValue,
      c.blacklist ? 1 : 0,
      c.address,
      c.note,
      id
    );
    const allCustomers = db
      .prepare('SELECT * FROM customers')
      .all()
      .map(c => {
        const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    const updatedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    const formattedCust = {
      ...updatedCust,
      debt: updatedCust.currentDebt,
      blacklist: !!updatedCust.blacklist,
    };
    delete formattedCust.currentDebt;
    res.json({ success: true, customer: formattedCust });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
    const allCustomers = db.prepare('SELECT * FROM customers').all();
    io.emit('customers_updated', allCustomers);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 8. تسديد دفعات الديون للزبائن
// ==========================================
router.post('/customers/:id/payment', requireRole('admin', 'manager'), (req, res) => {
  const { id } = req.params;
  const { amount, idempotencyKey, amountCents } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

  let paymentAmountCents = amountCents;
  if (paymentAmountCents == null && typeof amount === 'number' && amount > 0) {
    paymentAmountCents = Math.round(amount * 100);
  }

  if (typeof paymentAmountCents !== 'number' || paymentAmountCents <= 0) {
    return res.status(400).json({ error: 'amountCents must be a positive integer' });
  }

  // Check the original amount field for backwards compatibility with non-whole dinars
  const rejected = rejectNonWholeDinars(res, { amount, amountCents });
  if (rejected) return;

  const respondDuplicate = documentId => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch {
        /* ignored */
      }
    }
    return res.json({ success: true, duplicate: true, document: doc });
  };
  const seen = idem.find(idempotencyKey);
  if (seen) return respondDuplicate(seen.document_id);

  try {
    let resultDoc;
    db.transaction(() => {
      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      if (!customer) throw new Error('Customer not found');

      let currentDebtCents = readMoneyCents(customer, 'currentDebtCents', 'currentDebt') || 0;
      let creditBalanceCents = readMoneyCents(customer, 'creditBalanceCents', 'creditBalance') || 0;

      let surplus = 0;
      if (paymentAmountCents > currentDebtCents) {
        surplus = paymentAmountCents - currentDebtCents;
        currentDebtCents = 0;
        creditBalanceCents += surplus;
      } else {
        currentDebtCents -= paymentAmountCents;
      }

      db.prepare(
        'UPDATE customers SET currentDebt = ?, currentDebtCents = ?, creditBalance = ?, creditBalanceCents = ? WHERE id = ?'
      ).run(
        fromCents(currentDebtCents),
        currentDebtCents,
        fromCents(creditBalanceCents),
        creditBalanceCents,
        id
      );

      const docId = 'DOC-PAY-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const details = {
        source: 'Server-Authoritative Payment',
        amountCents: paymentAmountCents,
        amount: fromCents(paymentAmountCents),
      };

      resultDoc = {
        id: docId,
        type: 'payment',
        date: nowStr,
        amount: fromCents(paymentAmountCents),
        amountCents: paymentAmountCents,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'payment',
        nowStr,
        fromCents(paymentAmountCents),
        paymentAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify({ customerId: Number(id) })
      );

      const entries = checkoutLogic.buildLedgerEntries({
        now: Date.now(),
        newDocId: docId,
        isDebtSettlement: true,
        advancePayment: paymentAmountCents,
      });

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      entries.forEach(e =>
        insertLedger.run(
          e.id,
          nowStr,
          e.account,
          fromCents(e.debit),
          fromCents(e.credit),
          e.debit,
          e.credit,
          e.description,
          e.documentRef
        )
      );

      idem.record(idempotencyKey, docId);
    })();
    io.emit('customers_updated', db.prepare('SELECT * FROM customers').all());
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    res.json({ success: true, document: resultDoc });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.find(idempotencyKey);
      if (again) return respondDuplicate(again.document_id);
    }
    if (['Customer not found'].includes(error.message))
      return res.status(400).json({ error: error.message });
    res.status(500).json({ error: 'Transaction Failed', details: error.message });
  }
});

// ==========================================
// 9. جلب كشف حساب زبون مفصل
// ==========================================
router.get('/customers/:id/ledger', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;

    const query = `
      SELECT l.id, l.date, l.account, l.documentRef, d.type as docType, d.amount as docAmount, d.details as docDetails, l.description, l.debit, l.credit, l.debitCents, l.creditCents
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
      ORDER BY l.date ASC
    `;

    const rows = db.prepare(query).all(Number(id));

    let balanceCents = 0;
    const ledgerEntries = rows
      .map(row => {
        if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT)
          return null;

        const debitCents = readMoneyCents(row, 'debitCents', 'debit');
        const creditCents = readMoneyCents(row, 'creditCents', 'credit');

        let type;
        if (debitCents > 0) {
          type = 'credit_sale';
        } else if (creditCents > 0) {
          type = row.docType === 'return' ? 'return_credit' : 'payment';
        } else {
          return null;
        }

        const amountCents = type === 'credit_sale' ? debitCents : creditCents;
        balanceCents += type === 'credit_sale' ? amountCents : -amountCents;

        let parsedDetails = [];
        try {
          parsedDetails = JSON.parse(row.docDetails || '[]');
        } catch {
          /* ignored */
        }

        return {
          id: row.id,
          date: row.date,
          type: type,
          amount: fromCents(amountCents),
          amountCents: amountCents,
          description: row.description,
          balanceAfter: fromCents(balanceCents),
          balanceAfterCents: balanceCents,
          details: parsedDetails,
          documentRef: row.documentRef,
        };
      })
      .filter(Boolean);

    res.json(ledgerEntries);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/customers/:id/reconcile', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;

    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    let currentDebtCents = readMoneyCents(customer, 'currentDebtCents', 'currentDebt') || 0;
    let creditBalanceCents = readMoneyCents(customer, 'creditBalanceCents', 'creditBalance') || 0;

    const query = `
      SELECT l.debit, l.credit, l.debitCents, l.creditCents, l.account
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
    `;
    const rows = db.prepare(query).all(Number(id));

    let sumDebit = 0;
    let sumCredit = 0;
    rows.forEach(row => {
      if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT) return;
      sumDebit += readMoneyCents(row, 'debitCents', 'debit');
      sumCredit += readMoneyCents(row, 'creditCents', 'credit');
    });

    const calculatedDebt = sumDebit - sumCredit;

    // Calculated debt could be negative if creditBalanceCents > 0
    let expectedCurrentDebt = 0;
    let expectedCreditBalance = 0;
    if (calculatedDebt > 0) {
      expectedCurrentDebt = calculatedDebt;
    } else {
      expectedCreditBalance = Math.abs(calculatedDebt);
    }

    const isClean =
      expectedCurrentDebt === currentDebtCents && expectedCreditBalance === creditBalanceCents;

    res.json({
      success: true,
      reconciled: isClean,
      calculated: { debtCents: expectedCurrentDebt, creditCents: expectedCreditBalance },
      actual: { debtCents: currentDebtCents, creditCents: creditBalanceCents },
      discrepancyCents: currentDebtCents - creditBalanceCents - calculatedDebt,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /inventory/sessions?from=&to=&user=  -> grouped session summaries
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
    // Remove intermediate cents field from API response
    sessions.forEach(s => {
      delete s.totalValueDiffCents;
    });
    res.json({ count: sessions.length, sessions });
  } catch (e) {
    console.error('[inventory/sessions]', e);
    res.status(500).json({ error: 'sessions failed' });
  }
});

// GET /inventory/sessions/:id  -> all adjustments of one session (with product name)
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
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(readMoneyCents(r, 'valueDiffCents', 'valueDiff')),
      0
    );
    res.json({ sessionId: req.params.id, count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/session detail]', e);
    res.status(500).json({ error: 'session detail failed' });
  }
});

// GET /inventory/low-stock  -> products below minStock
router.get('/inventory/low-stock', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, name, barcode, shopStock, warehouseStock, minStock,
          (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) AS totalStock,
          (minStock - (COALESCE(shopStock,0) + COALESCE(warehouseStock,0))) AS deficit
        FROM products
        WHERE minStock IS NOT NULL AND minStock > 0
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

// GET /api/products/:id/batches — دفعات منتج مع تواريخ الصلاحية
router.get(
  '/products/:id/batches',
  requireRole('admin'),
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

// GET /api/batches/expiring?days=30 — سلع تنتهي صلاحيتها قريباً
router.get(
  '/batches/expiring',
  requireRole('admin'),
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

module.exports = { router, setIo };
