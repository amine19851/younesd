const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { idem } = require('../services/idempotencyService');
const { io } = require('./ioShim');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue } = require('../checkoutGuards');
const { fromCents, toCents, addCents, mulCents } = require('../money');
const AppError = require('../errors/AppError');
const crypto = require('crypto');

// ==========================================
// POST /api/purchase
// ==========================================
router.post('/purchase', requireRole('admin', 'manager'), (req, res) => {
  const { products, items, idempotencyKey, supplierId, location: defaultLocation } = req.body;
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

      let supplierName = '';
      let supplierObj = null;
      if (supplierId) {
        const supplier = db
          .prepare(
            'SELECT id, name, isArchived, status, balanceCents, creditLimitCents FROM suppliers WHERE id = ?'
          )
          .get(supplierId);
        if (!supplier)
          throw new AppError(`Supplier ${supplierId} not found`, 404, 'SUPPLIER_NOT_FOUND');
        if (supplier.isArchived === 1 || supplier.status === 'archived') {
          throw new AppError(
            `المورد "${supplier.name}" مؤرشف ولا يمكن إنشاء فواتير شراء له`,
            400,
            'SUPPLIER_ARCHIVED'
          );
        }
        supplierName = supplier.name;
        supplierObj = supplier;
      }

      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateShopProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, shopStock=?, expiryBatches=? WHERE id=?'
      );
      const updateWarehouseProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, warehouseStock=?, expiryBatches=? WHERE id=?'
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
        if (
          p.batchNumber &&
          p.expiryDate &&
          !mergedBatches.some(mb => mb.batchNo === p.batchNumber)
        ) {
          mergedBatches.push({
            batchNo: p.batchNumber,
            qty: qtyAdded,
            expiryDate: p.expiryDate,
          });
        }

        const targetLoc =
          p.location === 'warehouse' || defaultLocation === 'warehouse' ? 'warehouse' : 'shop';
        if (targetLoc === 'warehouse') {
          updateWarehouseProductStmt.run(
            p.buyPrice,
            (existing.warehouseStock || 0) + qtyAdded,
            JSON.stringify(mergedBatches),
            existing.id
          );
        } else {
          updateShopProductStmt.run(
            p.buyPrice,
            (existing.shopStock || 0) + qtyAdded,
            JSON.stringify(mergedBatches),
            existing.id
          );
        }

        if (qtyAdded > 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: existing.id,
            location: targetLoc,
            qtyChange: qtyAdded,
            valuationRate: p.buyPrice || 0,
            voucherType: 'Purchase Receipt',
            voucherRef: docId,
            createdBy: req.user?.username || 'system',
          });
        }

        if (p.batchNumber && p.expiryDate) {
          const batchId = 'BATCH-' + crypto.randomUUID();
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

      if (supplierObj) {
        const currentBalanceCents = supplierObj.balanceCents ?? 0;
        const creditLimitCents = supplierObj.creditLimitCents ?? 0;
        const newBalanceCents = currentBalanceCents + roundedTotalCents;
        const allowOverCreditLimit = Boolean(req.body.allowOverCreditLimit);

        if (creditLimitCents > 0 && newBalanceCents > creditLimitCents && !allowOverCreditLimit) {
          throw new AppError(
            `تجاوز الحد الائتماني للمورد "${supplierObj.name}". الرصيد الحالي: ${fromCents(currentBalanceCents)} دج، الفاتورة: ${fromCents(roundedTotalCents)} دج، المجموع: ${fromCents(newBalanceCents)} دج، الحد المسموح: ${fromCents(creditLimitCents)} دج`,
            400,
            'SUPPLIER_CREDIT_LIMIT_EXCEEDED'
          );
        }
      }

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
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        error: error.message,
        code: error.code,
      });
    }
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تسجيل حركة المخزون لفاتورة الشراء؛ تم إلغاء العملية.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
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
// POST /api/supplier-invoices
// ==========================================
router.post('/supplier-invoices', requireRole('admin', 'manager'), (req, res) => {
  const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
  if (idempotencyKey) {
    const seen = idem.findOp(idempotencyKey);
    if (seen) {
      return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }
  }

  try {
    const {
      id = 'INV-' + crypto.randomUUID(),
      supplierId,
      poId,
      purchaseOrderId,
      invoiceNumber,
      date = new Date().toISOString(),
      dueDate,
      totalAmount = 0,
      totalAmountCents,
      paidAmount = 0,
      paidAmountCents,
      status = 'غير مدفوعة',
      items = [],
      notes = '',
    } = req.body || {};

    if (!supplierId) {
      return res.status(400).json({ success: false, error: 'supplierId is required' });
    }

    const resolvedTotalCents =
      typeof totalAmountCents === 'number'
        ? Math.round(totalAmountCents)
        : toCents(Number(totalAmount) || 0);
    const resolvedPaidCents =
      typeof paidAmountCents === 'number'
        ? Math.round(paidAmountCents)
        : toCents(Number(paidAmount) || 0);
    const resolvedDueCents = Math.max(0, resolvedTotalCents - resolvedPaidCents);

    let savedInvoice;
    db.transaction(() => {
      const supExists = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(String(supplierId));
      if (!supExists) {
        db.prepare(
          'INSERT OR IGNORE INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)'
        ).run(String(supplierId), String(req.body?.supplierName || 'مورد'), 'active');
      }

      const rawPoId = poId || purchaseOrderId || null;
      let validPoId = null;
      if (rawPoId) {
        const poExists = db
          .prepare('SELECT id FROM purchase_orders WHERE id = ?')
          .get(String(rawPoId));
        if (poExists) validPoId = String(rawPoId);
      }

      const metaNotes = JSON.stringify({
        invoiceNumber: invoiceNumber || id,
        poId: rawPoId,
        dueDate: dueDate || null,
        notes: notes || '',
      });

      db.prepare(
        `INSERT OR REPLACE INTO supplier_invoices
          (id, supplierId, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        String(id),
        String(supplierId),
        validPoId,
        String(date),
        String(status),
        resolvedTotalCents,
        resolvedPaidCents,
        resolvedDueCents,
        metaNotes
      );

      if (Array.isArray(items) && items.length > 0) {
        db.prepare('DELETE FROM supplier_invoice_items WHERE invoiceId = ?').run(String(id));
        const insertItem = db.prepare(
          `INSERT INTO supplier_invoice_items
            (id, invoiceId, productId, productName, quantity, unitPriceCents, discountCents, lineTotalCents)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of items) {
          const qty = Number(it.qty ?? it.quantity ?? 1) || 1;
          const unitCents =
            typeof it.unitPriceCents === 'number'
              ? Math.round(it.unitPriceCents)
              : toCents(Number(it.unitPrice ?? it.buyPrice ?? 0) || 0);
          const discCents = typeof it.discountCents === 'number' ? Math.round(it.discountCents) : 0;
          const lineCents = Math.max(0, Math.round(qty * unitCents) - discCents);
          const numericProdId = Number(it.productId ?? it.id);
          const validProdId =
            Number.isInteger(numericProdId) && numericProdId > 0 ? numericProdId : null;
          insertItem.run(
            'SII-' + crypto.randomUUID(),
            String(id),
            validProdId,
            String(it.productName || it.name || 'صنف'),
            qty,
            unitCents,
            discCents,
            lineCents
          );
        }
      }

      savedInvoice = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(String(id));
      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ invoice: savedInvoice }));
      }
    })();

    return res.json({ success: true, invoice: savedInvoice });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// POST /api/supplier-invoices/:id/payment
// ==========================================
router.post('/supplier-invoices/:id/payment', requireRole('admin', 'manager'), (req, res) => {
  const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
  if (idempotencyKey) {
    const seen = idem.findOp(idempotencyKey);
    if (seen) {
      return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }
  }

  try {
    const invoiceId = String(req.params.id);
    const { allocatedAmount, newPaidAmount, newStatus } = req.body || {};

    let updatedInvoice = null;
    db.transaction(() => {
      const existing = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(invoiceId);
      if (existing) {
        const nextPaidCents =
          newPaidAmount !== undefined
            ? toCents(Number(newPaidAmount) || 0)
            : (existing.paidAmountCents || 0) + toCents(Number(allocatedAmount) || 0);
        const nextDueCents = Math.max(0, (existing.totalAmountCents || 0) - nextPaidCents);
        const resolvedStatus =
          newStatus ||
          (nextDueCents === 0 ? 'مدفوعة' : nextPaidCents > 0 ? 'دفع جزئي' : 'غير مدفوعة');

        db.prepare(
          `UPDATE supplier_invoices
           SET paidAmountCents = ?, dueAmountCents = ?, status = ?
           WHERE id = ?`
        ).run(nextPaidCents, nextDueCents, resolvedStatus, invoiceId);

        updatedInvoice = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(invoiceId);
      }
      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ invoice: updatedInvoice }));
      }
    })();

    return res.json({ success: true, invoice: updatedInvoice });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = { router };
