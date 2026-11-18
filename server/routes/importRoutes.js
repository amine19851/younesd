const express = require('express');
const { requireRole } = require('../middleware/auth');
const dbModule = require('../db');
const { db } = dbModule;
const { logAudit } = require('../services/auditService');
const { normalizeSalePriceDinars, validatePricing } = require('../money');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { io } = require('./ioShim');
const crypto = require('crypto');

const router = express.Router();

/**
 * Bulk import products
 */
router.post('/products', requireRole('admin'), (req, res) => {
  const { products } = req.body;
  if (!Array.isArray(products) || products.length === 0) {
    return res.status(400).json({ error: 'مصفوفة المنتجات فارغة أو غير صالحة' });
  }

  try {
    const result = db.transaction(prods => {
      let imported = 0;
      let skipped = 0;
      let errors = [];
      const createdProducts = [];

      const insertStmt = db.prepare(`
      INSERT INTO products (
        barcode, name, category,
        buyPrice, sellPrice, buyPriceCents, sellPriceCents,
        shopStock, minStock, idempotencyKey
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i];
        try {
          if (!p.name || !p.barcode || p.price === undefined) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: بيانات مفقودة`);
            continue;
          }

          // Ensure unique barcode
          const existing = db.prepare('SELECT id FROM products WHERE barcode = ?').get(p.barcode);
          if (existing) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: الباركود ${p.barcode} موجود مسبقاً`);
            continue;
          }

          const sellPrice = normalizeSalePriceDinars(Number(p.price) || 0);
          const buyPrice = Number(p.cost) || 0; // if cost provided
          const sellPriceCents = Math.round(sellPrice * 100);
          const buyPriceCents = Math.round(buyPrice * 100);
          const shopStock = Number(p.stock) || 0;
          const idempotencyKey = crypto.randomUUID();

          // Validate pricing
          const priceCheck = validatePricing(buyPrice, { sellPrice });
          if (!priceCheck.valid) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: سعر البيع أقل من سعر التكلفة`);
            continue;
          }

          const info = insertStmt.run(
            p.barcode,
            String(p.name).trim(),
            p.category || 'عام',
            buyPrice,
            sellPrice,
            buyPriceCents,
            sellPriceCents,
            shopStock,
            10, // default minStock
            idempotencyKey
          );

          const newId = info.lastInsertRowid;

          // If there's initial stock, record ledger
          if (shopStock > 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: newId,
              location: 'shop',
              qtyChange: shopStock,
              valuationRate: buyPrice,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: req.user?.username || 'system',
            });
          }

          createdProducts.push({ id: newId, name: p.name, barcode: p.barcode });
          imported++;
        } catch (err) {
          if (isStockLedgerError(err)) throw err;
          skipped++;
          errors.push(`السطر ${p.row || i + 1}: ${err.message}`);
        }
      }

      logAudit(
        req.user?.username ||
          req.user?.fullName ||
          String(req.user?.id ?? req.user?.uid ?? 'system'),
        'IMPORT_PRODUCTS',
        'products',
        null,
        { imported, skipped },
        req.ip
      );
      return { imported, skipped, errors, createdProducts };
    })(products);

    if (result.imported > 0) {
      io.emit(
        'products_updated',
        db.prepare("SELECT * FROM products WHERE status IS NULL OR status != 'deleted'").all()
      );
      io.emit('stock_ledger_updated', true);
    }

    res.json({ success: true, ...result });
  } catch (err) {
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل الأرصدة الافتتاحية للمنتجات المستوردة في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    res.status(500).json({ error: err.message });
  }
});

/**
 * Bulk import customers
 */
router.post('/customers', requireRole('admin', 'manager'), (req, res) => {
  const { customers } = req.body;
  if (!Array.isArray(customers) || customers.length === 0) {
    return res.status(400).json({ error: 'مصفوفة الزبائن فارغة أو غير صالحة' });
  }

  const result = db.transaction(custs => {
    let imported = 0;
    let skipped = 0;
    let errors = [];

    const insertStmt = db.prepare(`
      INSERT INTO customers (
        name, phone, address, creditLimit, creditLimitCents, currentDebt, currentDebtCents
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < custs.length; i++) {
      const c = custs[i];
      try {
        if (!c.name) {
          skipped++;
          errors.push(`السطر ${c.row || i + 1}: الاسم مفقود`);
          continue;
        }

        const phone = c.barcode || c.phone || ''; // in UI we mapped phone to barcode field for preview

        // Ensure unique phone if provided
        if (phone) {
          const existing = db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
          if (existing) {
            skipped++;
            errors.push(`السطر ${c.row || i + 1}: الهاتف ${phone} موجود مسبقاً`);
            continue;
          }
        }

        const creditLimit = Number(c.creditLimit) || 10000;
        const creditLimitCents = Math.round(creditLimit * 100);
        const currentDebt = Number(c.debt || c.balance) || 0;
        const currentDebtCents = Math.round(currentDebt * 100);

        insertStmt.run(
          String(c.name).trim(),
          phone,
          c.address || '',
          creditLimit,
          creditLimitCents,
          currentDebt,
          currentDebtCents
        );

        imported++;
      } catch (err) {
        skipped++;
        errors.push(`السطر ${c.row || i + 1}: ${err.message}`);
      }
    }

    logAudit(
      req.user?.username || req.user?.fullName || String(req.user?.id ?? req.user?.uid ?? 'system'),
      'IMPORT_CUSTOMERS',
      'customers',
      null,
      { imported, skipped },
      req.ip
    );
    return { imported, skipped, errors };
  })(customers);

  res.json({ success: true, ...result });
});

module.exports = router;
