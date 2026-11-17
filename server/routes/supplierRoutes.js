const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { randomUUID: uuidv4 } = require('crypto');
const { idem } = require('../services/idempotencyService');
const { fromCents } = require('../money');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { logAudit } = require('../services/auditService');

// Real-time socket emitter shim
let _io = null;
router.setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// Ensure only authorized users can access suppliers
router.use(requireRole('admin', 'manager'));

// GET /api/suppliers
router.get('/', (req, res) => {
  try {
    const suppliers = db
      .prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC')
      .all();
    res.json({ success: true, suppliers });
  } catch (err) {
    console.error('Error fetching suppliers:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers (Create)
router.post('/', (req, res) => {
  try {
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;
    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const {
      id = uuidv4(),
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents = 50000000,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
    } = req.body;

    if (!name) return res.status(400).json({ success: false, error: 'Name is required' });

    let newSupplier;
    db.transaction(() => {
      const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      if (existing) {
        newSupplier = existing;
      } else {
        const stmt = db.prepare(`
          INSERT INTO suppliers (
            id, name, company, phone, email, address, tax_id, 
            category, creditLimitCents, communicationMethod, 
            driverName, paymentTerms, internalNotes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        stmt.run(
          id,
          name,
          company,
          phone,
          email,
          address,
          tax_id,
          category,
          creditLimitCents,
          communicationMethod,
          driverName,
          paymentTerms,
          internalNotes
        );

        newSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      }

      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ supplier: newSupplier }));
      }
    })();

    io.emit(
      'suppliers_updated',
      db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
    );
    res.json({ success: true, supplier: newSupplier });
  } catch (err) {
    if (String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;
      if (idempotencyKey) {
        const again = idem.findOp(idempotencyKey);
        if (again) {
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
        }
      }
    }
    console.error('Error creating supplier:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/suppliers/:id (Update)
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
      status,
    } = req.body;

    const stmt = db.prepare(`
      UPDATE suppliers SET 
        name = coalesce(?, name),
        company = coalesce(?, company),
        phone = coalesce(?, phone),
        email = coalesce(?, email),
        address = coalesce(?, address),
        tax_id = coalesce(?, tax_id),
        category = coalesce(?, category),
        creditLimitCents = coalesce(?, creditLimitCents),
        communicationMethod = coalesce(?, communicationMethod),
        driverName = coalesce(?, driverName),
        paymentTerms = coalesce(?, paymentTerms),
        internalNotes = coalesce(?, internalNotes),
        status = coalesce(?, status),
        updated_at = datetime('now')
      WHERE id = ?
    `);

    stmt.run(
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
      status,
      id
    );

    const updated = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    io.emit(
      'suppliers_updated',
      db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
    );
    res.json({ success: true, supplier: updated });
  } catch (err) {
    console.error('Error updating supplier:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/suppliers/:id/archive (Archive)
router.patch('/:id/archive', (req, res) => {
  try {
    const { id } = req.params;
    const force = Boolean(req.body?.force);

    const supplier = db
      .prepare('SELECT id, name, balanceCents, isArchived FROM suppliers WHERE id = ?')
      .get(id);

    if (!supplier) {
      return res
        .status(404)
        .json({ success: false, error: 'المورد غير موجود', code: 'SUPPLIER_NOT_FOUND' });
    }

    const balanceCents = supplier.balanceCents ?? 0;

    if (balanceCents !== 0 && !force) {
      return res.status(400).json({
        success: false,
        error: 'لا يمكن أرشفة مورد لديه رصيد متبقي أو مستحق إلا بتأكيد صريح',
        code: 'ACTIVE_BALANCE_NOT_ALLOWED',
        balanceCents,
      });
    }

    db.prepare(
      "UPDATE suppliers SET isArchived = 1, updated_at = datetime('now') WHERE id = ?"
    ).run(id);

    if (balanceCents !== 0 && force) {
      logAudit(
        req.user?.username || 'system',
        'SUPPLIER_ARCHIVE_ACTIVE_BALANCE',
        'supplier',
        String(id),
        { balanceCents, name: supplier.name, force: true },
        req.ip
      );
    }

    io.emit(
      'suppliers_updated',
      db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
    );
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/payment (Record Payment)
router.post('/:id/payment', (req, res) => {
  try {
    const { id } = req.params;
    const { reference } = req.body;
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;

    let paymentAmountCents = req.body.amountCents;
    if (paymentAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      paymentAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof paymentAmountCents !== 'number' ||
      !Number.isInteger(paymentAmountCents) ||
      paymentAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: paymentAmountCents,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const supplier = db
      .prepare('SELECT id, name, balanceCents, isArchived, status FROM suppliers WHERE id = ?')
      .get(id);
    if (!supplier) {
      return res.status(404).json({ success: false, error: 'Supplier not found' });
    }
    if (supplier.isArchived === 1 || supplier.status === 'archived') {
      return res.status(400).json({
        success: false,
        code: 'SUPPLIER_ARCHIVED',
        error: `المورد "${supplier.name}" مؤرشف ولا يمكن تسجيل مدفوعات له`,
      });
    }

    const currentBalanceCents = supplier.balanceCents ?? 0;
    const allowAdvancePayment = Boolean(req.body.allowAdvancePayment || req.body.allowOverpayment);
    if (
      currentBalanceCents > 0 &&
      paymentAmountCents > currentBalanceCents &&
      !allowAdvancePayment
    ) {
      return res.status(400).json({
        success: false,
        code: 'PAYMENT_EXCEEDS_BALANCE',
        error: `المبلغ المطلوب سداده (${fromCents(paymentAmountCents)} دج) يتجاوز رصيد المورد المستحق (${fromCents(currentBalanceCents)} دج)`,
      });
    }

    const paymentMetadata = { supplierId: id };
    const userId = req.user?.id || req.user?.uid;
    const shift =
      req && userId
        ? new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          ).findOpenShiftForCashier(userId)
        : undefined;
    if (shift) paymentMetadata.shiftId = shift.id;

    const docId = idempotencyKey || 'DOC-SPAY-' + uuidv4();
    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const totalAmount = fromCents(paymentAmountCents);

    const details = {
      source: 'Supplier Payment',
      amountCents: paymentAmountCents,
      amount: totalAmount,
      reference: reference || null,
      supplierId: id,
      supplierName: supplier.name,
    };

    const resultPayload = {
      docId,
      reference: reference || null,
      supplierId: id,
      amountCents: paymentAmountCents,
    };

    db.transaction(() => {
      // 1. Update supplier balance (reduce debt)
      db.prepare(
        `
        UPDATE suppliers 
        SET balanceCents = balanceCents - ?, updated_at = datetime('now') 
        WHERE id = ?
      `
      ).run(paymentAmountCents, id);

      // 2. Insert document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'payment',
        nowStr,
        totalAmount,
        paymentAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(paymentMetadata)
      );

      // 3. Insert ledger entries (Debit AccountsPayable, Credit Cash)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `تسديد دفعة مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        totalAmount,
        0,
        paymentAmountCents,
        0,
        desc,
        docId
      );

      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        'Cash',
        0,
        totalAmount,
        0,
        paymentAmountCents,
        desc,
        docId
      );

      if (idempotencyKey) {
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(resultPayload));
      }
    })();

    const updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    io.emit(
      'suppliers_updated',
      db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
    );

    res.json({
      success: true,
      docId,
      reference,
      supplier: updatedSupplier,
    });
  } catch (err) {
    console.error('Error recording payment:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/return (Record Return)
router.post('/:id/return', (req, res) => {
  try {
    const { id } = req.params;
    const { reference } = req.body;
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;

    let returnAmountCents = req.body.amountCents;
    if (returnAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      returnAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof returnAmountCents !== 'number' ||
      !Number.isInteger(returnAmountCents) ||
      returnAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: returnAmountCents,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const supplier = db
      .prepare('SELECT id, name, balanceCents, isArchived, status FROM suppliers WHERE id = ?')
      .get(id);
    if (!supplier) {
      return res.status(404).json({ success: false, error: 'Supplier not found' });
    }
    if (supplier.isArchived === 1 || supplier.status === 'archived') {
      return res.status(400).json({
        success: false,
        code: 'SUPPLIER_ARCHIVED',
        error: `المورد "${supplier.name}" مؤرشف ولا يمكن تسجيل مرتجع له`,
      });
    }

    const returnMetadata = { supplierId: id };
    const returnUserId = req.user?.id || req.user?.uid;
    const shift =
      req && returnUserId
        ? new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          ).findOpenShiftForCashier(returnUserId)
        : undefined;
    if (shift) returnMetadata.shiftId = shift.id;

    const docId = idempotencyKey || 'DOC-SRET-' + uuidv4();
    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const totalAmount = fromCents(returnAmountCents);

    const details = {
      source: 'Supplier Return',
      amountCents: returnAmountCents,
      amount: totalAmount,
      reference: reference || null,
      supplierId: id,
      supplierName: supplier.name,
    };

    const resultPayload = {
      docId,
      reference: reference || null,
      supplierId: id,
      amountCents: returnAmountCents,
    };

    const updatedProducts = [];

    db.transaction(() => {
      // 1. Update supplier balance (reduce debt)
      db.prepare(
        `
        UPDATE suppliers 
        SET balanceCents = balanceCents - ?, updated_at = datetime('now') 
        WHERE id = ?
      `
      ).run(returnAmountCents, id);

      // 2. If items were passed, deduct stock, FEFO batches, and record stock ledger entry
      if (Array.isArray(req.body.items) && req.body.items.length > 0) {
        const dbModule = require('../db');
        const { deductBatchFEFO } = require('../services/fefoService');
        const getProd = db.prepare('SELECT * FROM products WHERE id = ?');
        const updateShopStock = db.prepare(
          'UPDATE products SET shopStock = shopStock - ? WHERE id = ?'
        );
        const updateWarehouseStock = db.prepare(
          'UPDATE products SET warehouseStock = warehouseStock - ? WHERE id = ?'
        );
        for (const item of req.body.items) {
          const qty = Number(item.qty || item.quantity);
          const pId = item.productId || item.id;
          if (pId && Number.isFinite(qty) && qty > 0) {
            const prod = getProd.get(pId);
            if (prod) {
              const targetLoc =
                item.location === 'warehouse' || req.body.location === 'warehouse'
                  ? 'warehouse'
                  : 'shop';
              if (targetLoc === 'warehouse') {
                updateWarehouseStock.run(qty, pId);
              } else {
                updateShopStock.run(qty, pId);
              }
              try {
                deductBatchFEFO(db, pId, qty);
              } catch {
                /* ignore if FEFO table not ready */
              }
              dbModule.recordStockLedgerEntry(db, {
                productId: pId,
                location: targetLoc,
                qtyChange: -qty,
                valuationRate: Number(item.buyPrice || item.price || prod.buyPrice || 0),
                voucherType: 'Purchase Return',
                voucherRef: docId,
                createdBy: req.user?.username || 'system',
              });
              const updatedProd = getProd.get(pId);
              if (updatedProd) updatedProducts.push(updatedProd);
            }
          }
        }
      }

      // 3. Insert document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'return',
        nowStr,
        totalAmount,
        returnAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(returnMetadata)
      );

      // 4. Insert ledger entries (Debit AccountsPayable, Credit Inventory)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `مرتجع مشتريات مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        totalAmount,
        0,
        returnAmountCents,
        0,
        desc,
        docId
      );

      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        'Inventory',
        0,
        totalAmount,
        0,
        returnAmountCents,
        desc,
        docId
      );

      if (idempotencyKey) {
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(resultPayload));
      }
    })();

    const updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

    if (updatedProducts.length > 0) {
      io.emit('products_delta', updatedProducts);
    }
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    io.emit(
      'suppliers_updated',
      db.prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC').all()
    );

    res.json({
      success: true,
      docId,
      reference,
      supplier: updatedSupplier,
    });
  } catch (err) {
    console.error('Error recording return:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

const { getSupplierDetail, recordInvoiceItems } = require('../services/supplierDetail.service');

// GET /api/suppliers/:id/detail
router.get('/:id/detail', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  const result = getSupplierDetail(db, req.params.id);
  if (!result.ok) return res.status(404).json(result);
  res.json(result);
});

// POST /api/suppliers/invoices/:invoiceId/items
router.post('/invoices/:invoiceId/items', requireRole('admin', 'manager'), (req, res) => {
  const result = recordInvoiceItems(db, req.params.invoiceId, req.body.items);
  if (!result.ok) return res.status(400).json(result);
  res.status(201).json(result);
});

module.exports = router;
