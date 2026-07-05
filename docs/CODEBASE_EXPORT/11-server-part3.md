

===== FILE: server/routes/inventoryRoutes.js (1152 lines) =====
```javascript
const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db, recordStockLedgerEntry } = require('../db');
const { idem } = require('../services/idempotencyService');
const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('../constants');
const checkoutLogic = require('../checkoutLogic');
const socketService = require('../services/socketService');
const { activeClients, broadcastWs } = socketService;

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
router.get('/products', (req, res) => {
  try {
    // نرسل البيانات الخام، و React هو من سيقوم بفك التشفير (JSON.parse)
    const products = db.prepare('SELECT * FROM products').all();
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
router.get('/customers', (req, res) => {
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
router.get('/documents', (req, res) => {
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
router.post('/products', requireRole('admin'), (req, res) => {
  try {
    const p = req.body;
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
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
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
  try {
    const { productId, countedShop, countedWarehouse, reason, created_by, sessionId } =
      req.body || {};
    const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'];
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
    const newShop =
      countedShop === undefined || countedShop === null ? oldShop : Number(countedShop);
    const newWarehouse =
      countedWarehouse === undefined || countedWarehouse === null
        ? oldWarehouse
        : Number(countedWarehouse);
    const diffShop = newShop - oldShop;
    const diffWarehouse = newWarehouse - oldWarehouse;
    const unitCost = product.buyPrice || 0;

    // STEP 2: احسب الفارق والقيمة
    const qtyDiff = diffShop + diffWarehouse;
    const valueDiff = qtyDiff * unitCost;

    // STEP 1: الذرّية (Transaction)
    const tx = db.transaction(() => {
      // تحديث الكميات
      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        newShop,
        newWarehouse,
        productId
      );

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
          unitCost,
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
          unitCost,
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
    const totalValueDiff = rows.reduce((s, r) => s + (r.valueDiff || 0), 0);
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
      .prepare('SELECT id, name, category, shopStock, warehouseStock, buyPrice FROM products')
      .all();

    let totalValue = 0;
    let totalQty = 0;
    const categoryBreakdown = {};

    products.forEach(p => {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const value = qty * (p.buyPrice || 0);
      totalValue += value;
      totalQty += qty;

      const cat = p.category || 'غير مصنف';
      if (!categoryBreakdown[cat]) {
        categoryBreakdown[cat] = { qty: 0, value: 0 };
      }
      categoryBreakdown[cat].qty += qty;
      categoryBreakdown[cat].value += value;
    });

    res.json({
      totalValue,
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
  const { products: items, invoiceAmount, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  const seenOp = idem.findOp(idempotencyKey);
  if (seenOp)
    return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });

  try {
    let resultDoc;
    let idMap = {};
    db.transaction(() => {
      const docId = 'DOC-PUR-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      let totalAmount = 0;

      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, shopStock=?, expiryBatches=? WHERE id=?'
      );

      items.forEach(p => {
        const qtyAdded = p.qtyAdded || 0;
        totalAmount += qtyAdded * (p.buyPrice || 0);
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

        if (p.id && typeof p.id === 'string' && p.id.startsWith('tmp_')) {
          idMap[p.id] = existing.id;
        }
      });

      const details = { source: 'Server-Authoritative Purchase', itemsCount: items.length };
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
      ).run(docId, 'purchase', nowStr, totalAmount, 'posted', JSON.stringify(details), '{}');

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'Inventory',
        totalAmount,
        0,
        `زيادة مخزون مشتريات - ${docId}`,
        docId
      );
      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        'AccountsPayable',
        0,
        totalAmount,
        `ذمم موردين - ${docId}`,
        docId
      );

      idem.record(idempotencyKey, docId);
      idem.recordOp(idempotencyKey, JSON.stringify({ document: resultDoc, idMap }));
    })();

    io.emit('products_delta', db.prepare('SELECT * FROM products').all());
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    res.json({ success: true, document: resultDoc, idMap });
  } catch (error) {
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
router.post('/customers', (req, res) => {
  try {
    const c = req.body;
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

router.put('/customers/:id', (req, res) => {
  try {
    const { id } = req.params;
    const c = req.body;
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
  const { amount, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (typeof amount !== 'number' || amount <= 0)
    return res.status(400).json({ error: 'amount must be a positive number' });
  const respondDuplicate = documentId => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch (e) {}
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
      const currentDebt = customer.currentDebt || 0;
      if (amount > currentDebt) throw new Error('Payment exceeds current debt');
      db.prepare('UPDATE customers SET currentDebt = MAX(0, currentDebt - ?) WHERE id = ?').run(
        amount,
        id
      );
      const docId = 'DOC-PAY-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const details = { source: 'Server-Authoritative Payment', amount };
      resultDoc = { id: docId, type: 'payment', date: nowStr, amount, status: 'posted', details };
      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'payment',
        nowStr,
        amount,
        'posted',
        JSON.stringify(details),
        JSON.stringify({ customerId: Number(id) })
      );
      const entries = checkoutLogic.buildLedgerEntries({
        now: Date.now(),
        newDocId: docId,
        isDebtSettlement: true,
        advancePayment: amount,
      });
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      entries.forEach(e =>
        insertLedger.run(e.id, nowStr, e.account, e.debit, e.credit, e.description, e.documentRef)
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
    if (['Customer not found', 'Payment exceeds current debt'].includes(error.message))
      return res.status(400).json({ error: error.message });
    res.status(500).json({ error: 'Transaction Failed', details: error.message });
  }
});

// ==========================================
// 9. جلب كشف حساب زبون مفصل
// ==========================================
router.get('/customers/:id/ledger', (req, res) => {
  try {
    const { id } = req.params;

    // Fetch ledger entries linked to documents of this customer
    // The account logic: if it's a credit sale, debit = amount, credit = 0
    // if it's a payment, debit = 0, credit = amount
    // We select l.account to filter out non-'Accounts Receivable' entries and l.documentRef to link to invoices
    const query = `
      SELECT l.id, l.date, l.account, l.documentRef, d.type as docType, d.amount as docAmount, d.details as docDetails, l.description, l.debit, l.credit
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
      ORDER BY l.date ASC
    `;

    const rows = db.prepare(query).all(Number(id));

    let balance = 0;
    const ledgerEntries = rows
      .map(row => {
        if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT)
          return null;

        const type = row.docType === 'payment' ? 'payment' : 'credit_sale';
        const amount = type === 'payment' ? row.credit : row.debit;

        balance += type === 'credit_sale' ? amount : -amount;

        let parsedDetails = [];
        try {
          parsedDetails = JSON.parse(row.docDetails || '[]');
        } catch (e) {}

        return {
          id: row.id,
          date: row.date,
          type: type,
          amount: amount,
          description: row.description,
          balanceAfter: balance,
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

// GET /inventory/sessions?from=&to=&user=  -> grouped session summaries
router.get('/inventory/sessions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to, user } = req.query;
    let sql = `SELECT sessionId, created_by,
          MIN(created_at) AS started_at,
          COUNT(*) AS itemCount,
          SUM(valueDiff) AS totalValueDiff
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
    const sessions = db.prepare(sql).all(...params);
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
    const totalValueDiff = rows.reduce((s, r) => s + (r.valueDiff || 0), 0);
    res.json({ sessionId: req.params.id, count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/session detail]', e);
    res.status(500).json({ error: 'session detail failed' });
  }
});

// GET /inventory/low-stock  -> products below minStock
router.get('/inventory/low-stock', (req, res) => {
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

module.exports = { router, setIo };

```


===== FILE: server/routes/phoneRoutes.js (188 lines) =====
```javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { genAI, getGeminiModelName } = require('../services/aiService');
const { getLiveTickerData } = require('../services/statsService');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

let isPOSLocked = false;

router.post('/phone/barcode', (req, res) => {
  try {
    const { barcode } = req.body;
    if (!barcode) return res.status(400).json({ success: false, error: 'No barcode' });

    // Query local DB
    const stmt = db.prepare(
      'SELECT * FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1'
    );
    const product = stmt.get(barcode, barcode);

    if (product) {
      // Parse JSON fields
      product.expiryBatches = JSON.parse(product.expiryBatches || '[]');
      product.salesHistory = JSON.parse(product.salesHistory || '[]');
      product.metadata = JSON.parse(product.metadata || '{}');

      // Emit to desktop
      io.emit('phone_scan_barcode', product);
      return res.json({ success: true, product });
    } else {
      return res.json({ success: false, error: 'Product not found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

const { requireRole } = require('../middleware/auth');

router.post('/phone/ocr', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'No text' });

    const geminiModelName = getGeminiModelName ? getGeminiModelName() : 'gemini-1.5-flash';

    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });
    const prompt = `Extract wholesale invoice items from the following raw text scanned via OCR. 
    Format the output as a clean JSON array containing objects with: { productName, barcode, buyingPrice, quantity }.
    Context: Algerian retail market (DZD). Raw Text: ${text}`;

    const result = await model.generateContent(prompt);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    const invoiceDraft = JSON.parse(jsonStr);

    io.emit('phone_scan_ocr_invoice', invoiceDraft);
    res.json({ success: true, items: invoiceDraft });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 🚀 قفل الكاشير عن بعد
router.post('/phone/remote-lock', requireRole('admin'), (req, res) => {
  isPOSLocked = !isPOSLocked;
  io.emit('remote_lock', { locked: isPOSLocked });
  res.json({ success: true, locked: isPOSLocked });
});

// 🚀 جلب حالة قفل الكاشير الحالية
router.get('/phone/remote-status', (req, res) => {
  res.json({ locked: isPOSLocked });
});

//  محادثة الذكاء الاصطناعي الإدارية (تحليل بيانات المحل للمالك)
router.post('/phone/analytics', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ success: false, error: 'لا يوجد سؤال.' });

    const products = db
      .prepare('SELECT name, shopStock, warehouseStock, buyPrice, sellPrice FROM products')
      .all();
    const lowStock = products.filter(p => p.shopStock + p.warehouseStock <= 10).slice(0, 10);
    const stats = getLiveTickerData();

    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
    const prompt = `أنت الخبير المالي ومساعد المدير الذكي لمتجر YounesPOS. 
    قم بالإجابة على سؤال المدير التالي باللغة العربية بذكاء واختصار وبطريقة مهنية بناءً على بيانات المتجر الحالية:
    
    البيانات الحالية للمحل:
    - إجمالي مبيعات اليوم: ${stats.dailyRevenue} د.ج
    - إجمالي أرباح اليوم التقريبية: ${stats.dailyProfit} د.ج
    - عدد عمليات اليوم: ${stats.recentTransactionsCount} عملية
    - عدد المنتجات الإجمالي: ${products.length} منتج
    - عينة من المنتجات منخفضة المخزون: ${JSON.stringify(lowStock)}
    
    سؤال المدير: "${query}"
    الإجابة:`;

    const result = await model.generateContent(prompt);
    res.json({ success: true, answer: result.response.text().trim() });
  } catch (error) {
    console.error('Analytics Error:', error);
    res.status(500).json({ success: false, error: 'فشل مساعد الذكاء الاصطناعي.' });
  }
});

router.post('/ghost-items', (req, res) => {
  try {
    const { barcode, imageBase64, createdAt } = req.body;
    const stmt = db.prepare(
      `INSERT INTO ghost_items (barcode, imageBase64, createdAt) VALUES (?, ?, ?)`
    );
    const info = stmt.run(
      barcode || '',
      imageBase64 || null,
      createdAt || new Date().toISOString()
    );
    res.json({ id: info.lastInsertRowid, barcode, status: 'pending' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/ghost-items', (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, barcode, createdAt, status FROM ghost_items WHERE status = 'pending' ORDER BY createdAt DESC`
      )
      .all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo };

```
