const express = require('express');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const dbModule = require('../db');
const { db } = dbModule;
const { logAudit } = require('../services/auditService');
const {
  normalizeSalePriceDinars,
  validatePricing,
  toCents,
  fromCents,
  addCents,
  mulCents,
} = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { recordInventoryVarianceDocAndLedger } = require('../services/inventoryAdjustmentLedger');
const { recordCustomerOpeningBalance } = require('../services/customerOpeningBalanceService');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { findProductByBarcode } = require('../services/mobileCountService');
const { isFractionalUnitType } = require('../checkoutGuards');
const { io } = require('./ioShim');
const crypto = require('crypto');
const { sendInternalError } = require('../utils/sendInternalError');

const router = express.Router();

/**
 * Bulk import products
 */
router.post('/products', requireRole('admin'), lockDateGuard, (req, res) => {
  const { products, roundTo5 } = req.body;
  const shouldRoundTo5 = roundTo5 !== false;
  if (!Array.isArray(products) || products.length === 0) {
    return res.status(400).json({ error: 'مصفوفة المنتجات فارغة أو غير صالحة' });
  }

  try {
    const result = db.transaction(prods => {
      let imported = 0;
      let skipped = 0;
      let errors = [];
      const createdProducts = [];
      let totalImportValueCents = 0;

      const insertStmt = db.prepare(`
      INSERT INTO products (
        barcode, name, category,
        buyPrice, sellPrice, buyPriceCents, sellPriceCents,
        shopStock, warehouseStock, minStock, status, idempotencyKey
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

      let adjustmentDocId = null;
      let zeroCostCount = 0;

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i];
        try {
          const cleanName =
            typeof p.name === 'string' ? p.name.trim() : String(p.name || '').trim();
          const barcode = String(p.barcode || '').trim();
          const category = String(p.category || 'عام').trim() || 'عام';
          if (
            !cleanName ||
            !barcode ||
            p.price === undefined ||
            p.price === null ||
            p.price === ''
          ) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: بيانات مفقودة`);
            continue;
          }

          // Ensure unique barcode across primary, wholesale, and additional barcodes
          const existing = findProductByBarcode(db, barcode);
          if (existing) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: الباركود ${barcode} موجود مسبقاً`);
            continue;
          }

          const rawPrice = Number(p.price);
          if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: سعر البيع يجب أن يكون أكبر من 0`);
            continue;
          }
          const sellPrice = shouldRoundTo5 ? normalizeSalePriceDinars(rawPrice) : rawPrice;
          const buyPrice =
            p.cost !== undefined && p.cost !== '' && p.cost !== null ? Number(p.cost) : 0;
          if (!Number.isFinite(buyPrice) || buyPrice < 0) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: سعر التكلفة غير صالح`);
            continue;
          }
          const shopStock =
            p.stock !== undefined && p.stock !== '' && p.stock !== null ? Number(p.stock) : 0;
          const warehouseStock =
            p.warehouseStock !== undefined && p.warehouseStock !== '' && p.warehouseStock !== null
              ? Number(p.warehouseStock)
              : 0;
          if (
            !Number.isFinite(shopStock) ||
            shopStock < 0 ||
            !Number.isFinite(warehouseStock) ||
            warehouseStock < 0
          ) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: كمية المخزون لا يمكن أن تكون سالبة`);
            continue;
          }
          const allowsFraction =
            p.isScale === true || p.isScale === 1 || isFractionalUnitType(p.unitType);
          if (
            !allowsFraction &&
            (!Number.isInteger(shopStock) || !Number.isInteger(warehouseStock))
          ) {
            skipped++;
            errors.push(
              `السطر ${p.row || i + 1}: كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً`
            );
            continue;
          }

          const sellPriceCents = toCents(sellPrice);
          const buyPriceCents = toCents(buyPrice);
          const idempotencyKey = crypto.randomUUID();

          // Validate pricing
          const priceCheck = validatePricing(buyPrice, { sellPrice });
          if (!priceCheck.valid) {
            skipped++;
            errors.push(`السطر ${p.row || i + 1}: سعر البيع أقل من سعر التكلفة`);
            continue;
          }

          const totalQty = shopStock + warehouseStock;
          const initialStatus = totalQty <= 0 ? 'out' : totalQty <= 10 ? 'low' : 'good';

          const info = insertStmt.run(
            barcode,
            cleanName,
            category,
            buyPrice,
            sellPrice,
            buyPriceCents,
            sellPriceCents,
            shopStock,
            warehouseStock,
            10, // default minStock
            initialStatus,
            idempotencyKey
          );

          const newId = info.lastInsertRowid;

          // If there's initial stock in shop and/or warehouse, record stock ledger and valuation
          if (shopStock > 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: newId,
              location: 'shop',
              qtyChange: shopStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: req.user?.username || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, shopStock)
            );
          }
          if (warehouseStock > 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: newId,
              location: 'warehouse',
              qtyChange: warehouseStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: req.user?.username || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, warehouseStock)
            );
          }
          if ((shopStock > 0 || warehouseStock > 0) && buyPriceCents <= 0) {
            zeroCostCount++;
          }

          createdProducts.push({ id: newId, name: cleanName, barcode });
          imported++;
        } catch (err) {
          if (isStockLedgerError(err)) throw err;
          skipped++;
          errors.push(`السطر ${p.row || i + 1}: ${err.message}`);
        }
      }

      if (totalImportValueCents > 0) {
        const docRes = recordInventoryVarianceDocAndLedger(db, {
          rawValueCents: totalImportValueCents,
          docPrefix: 'DOC-INV-CSV',
          voucherType: 'CSV Import',
          reference: 'CSV_IMPORT',
          description: 'استيراد أرصدة افتتاحية للمنتجات',
          metadata: { importedCount: imported, zeroCostCount, voucherRef: 'CSV_IMPORT' },
          actorId: req.user?.id ?? null,
        });
        adjustmentDocId = docRes?.docId || null;
      }

      logAudit(
        req.user?.username ||
          req.user?.fullName ||
          String(req.user?.id ?? req.user?.uid ?? 'system'),
        'IMPORT_PRODUCTS',
        'products',
        null,
        { imported, skipped, zeroCostCount },
        req.ip
      );
      return { imported, skipped, errors, createdProducts, adjustmentDocId, zeroCostCount };
    })(products);

    if (result.imported > 0) {
      if (
        Array.isArray(result.createdProducts) &&
        result.createdProducts.length > 0 &&
        result.createdProducts.length <= 200
      ) {
        const ids = result.createdProducts.map(p => p.id).filter(Boolean);
        if (ids.length > 0) {
          const placeholders = ids.map(() => '?').join(', ');
          const rows = db
            .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
            .all(...ids);
          if (rows.length > 0) io.emit('products_delta', rows);
        } else {
          io.emit('products_updated', { refresh: true });
        }
      } else {
        io.emit('products_updated', { refresh: true });
      }
      io.emit('stock_ledger_updated', true);
    }

    if (result.adjustmentDocId) {
      emitDocumentsDelta(io, db, [result.adjustmentDocId]);
      emitLedgerDelta(io, db, result.adjustmentDocId);
    }

    res.json({ success: true, ...result });
  } catch (err) {
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل الأرصدة الافتتاحية للمنتجات المستوردة في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    sendInternalError(res, err, 'importRoutes');
  }
});

/**
 * Bulk import customers
 */
router.post('/customers', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { customers } = req.body;
  if (!Array.isArray(customers) || customers.length === 0) {
    return res.status(400).json({ error: 'مصفوفة الزبائن فارغة أو غير صالحة' });
  }

  try {
    const result = db.transaction(custs => {
      let imported = 0;
      let skipped = 0;
      let errors = [];
      const openingDocIds = [];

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

          const phone = String(c.phone || c.barcode || '').trim();

          // Ensure unique phone among active (non-archived) customers if provided
          if (phone) {
            const existing = db
              .prepare(
                "SELECT id FROM customers WHERE phone = ? AND (status IS NULL OR status != 'archived')"
              )
              .get(phone);
            if (existing) {
              skipped++;
              errors.push(`السطر ${c.row || i + 1}: الهاتف ${phone} موجود مسبقاً`);
              continue;
            }
          }

          const hasExplicitLimit =
            c.creditLimit !== undefined && c.creditLimit !== null && c.creditLimit !== '';
          const creditLimit = hasExplicitLimit ? Number(c.creditLimit) : 10000;
          const rawDebt = Number(c.debt ?? c.balance ?? 0);
          if (!Number.isFinite(creditLimit) || creditLimit < 0) {
            skipped++;
            errors.push(`السطر ${c.row || i + 1}: سقف الائتمان غير صالح`);
            continue;
          }
          if (!Number.isFinite(rawDebt) || rawDebt < 0) {
            skipped++;
            errors.push(`السطر ${c.row || i + 1}: مبلغ الدين لا يمكن أن يكون سالباً`);
            continue;
          }
          const creditLimitCents = toCents(creditLimit);
          const rawDebtCents = toCents(rawDebt);
          const wholeDebtCents = rawDebtCents > 0 ? ceilToDinarCents(rawDebtCents) : 0;
          const currentDebt = fromCents(wholeDebtCents);

          const info = insertStmt.run(
            String(c.name).trim(),
            phone,
            c.address || '',
            creditLimit,
            creditLimitCents,
            currentDebt,
            wholeDebtCents
          );

          if (wholeDebtCents > 0) {
            const openingDoc = recordCustomerOpeningBalance(db, {
              customerId: info.lastInsertRowid,
              customerName: String(c.name).trim(),
              openingDebtCents: wholeDebtCents,
              actorId: req.user?.id ?? null,
              source: 'Customer CSV Opening Balance',
            });
            if (openingDoc?.docId) {
              openingDocIds.push(openingDoc.docId);
            }
          }

          imported++;
        } catch (err) {
          skipped++;
          errors.push(`السطر ${c.row || i + 1}: ${err.message}`);
        }
      }

      logAudit(
        req.user?.username ||
          req.user?.fullName ||
          String(req.user?.id ?? req.user?.uid ?? 'system'),
        'IMPORT_CUSTOMERS',
        'customers',
        null,
        { imported, skipped },
        req.ip
      );
      return { imported, skipped, errors, openingDocIds };
    })(customers);

    if (result.openingDocIds.length > 0) {
      emitDocumentsDelta(io, db, result.openingDocIds);
      for (const docId of result.openingDocIds) {
        emitLedgerDelta(io, db, docId);
      }
    }

    if (result.imported > 0) {
      io.emit('customers_updated', { refresh: true });
    }

    res.json({
      success: true,
      imported: result.imported,
      skipped: result.skipped,
      errors: result.errors,
    });
  } catch (err) {
    sendInternalError(res, err, 'POST /import/customers');
  }
});

router.setIo = require('./ioShim').setIo;

module.exports = router;
