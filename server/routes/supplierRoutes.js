const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { readMoneyCents } = require('../money');

// ============================================
// Suppliers CRUD
// ============================================

// GET /api/suppliers
router.get('/', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY name ASC').all();
    res.json(suppliers);
  } catch (err) {
    console.error('[GET /api/suppliers]', err);
    res.status(500).json({ error: 'Failed to fetch suppliers' });
  }
});

// POST /api/suppliers
router.post('/', requireRole('admin', 'manager'), (req, res) => {
  const { id, name, company, phone, email, address, tax_id, status, idempotencyKey } = req.body;
  if (!id || !name) return res.status(400).json({ error: 'Missing id or name' });

  try {
    const isProcessed = idem.find(idempotencyKey);
    if (isProcessed) {
      return res.json({
        success: true,
        message: 'Already processed',
        id: isProcessed.document_id || id,
      });
    }

    db.prepare(
      `
      INSERT INTO suppliers (id, name, company, phone, email, address, tax_id, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      name,
      company || null,
      phone || null,
      email || null,
      address || null,
      tax_id || null,
      status || 'active'
    );

    if (idempotencyKey) {
      idem.record(idempotencyKey, id);
    }

    res.json({ success: true, id });
  } catch (err) {
    console.error('[POST /api/suppliers]', err);
    if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      // update instead
      db.prepare(
        `
        UPDATE suppliers
        SET name = ?, company = ?, phone = ?, email = ?, address = ?, tax_id = ?, status = ?
        WHERE id = ?
      `
      ).run(
        name,
        company || null,
        phone || null,
        email || null,
        address || null,
        tax_id || null,
        status || 'active',
        id
      );
      return res.json({ success: true, updated: true, id });
    }
    res.status(500).json({ error: err.message });
  }
});

// ============================================
// Purchase Orders CRUD
// ============================================

router.get('/orders', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const orders = db.prepare('SELECT * FROM purchase_orders ORDER BY date DESC LIMIT 100').all();
    res.json(orders);
  } catch (err) {
    console.error('[GET /api/suppliers/orders]', err);
    res.status(500).json({ error: 'Failed to fetch purchase orders' });
  }
});

router.post('/orders', requireRole('admin', 'manager'), (req, res) => {
  const {
    id,
    supplierId,
    date,
    status,
    totalAmountCents,
    expectedDelivery,
    notes,
    idempotencyKey,
  } = req.body;
  if (!id || !supplierId || !date)
    return res.status(400).json({ error: 'Missing required fields' });

  try {
    const isProcessed = idem.find(idempotencyKey);
    if (isProcessed)
      return res.json({
        success: true,
        message: 'Already processed',
        id: isProcessed.document_id || id,
      });

    db.prepare(
      `
      INSERT INTO purchase_orders (id, supplierId, date, status, totalAmountCents, expectedDelivery, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      supplierId,
      date,
      status || 'pending',
      totalAmountCents || 0,
      expectedDelivery || null,
      notes || null
    );

    if (idempotencyKey) idem.record(idempotencyKey, id);
    res.json({ success: true, id });
  } catch (err) {
    console.error('[POST /api/suppliers/orders]', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================
// Supplier Invoices CRUD
// ============================================

router.get('/invoices', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const invoices = db
      .prepare('SELECT * FROM supplier_invoices ORDER BY date DESC LIMIT 100')
      .all();
    res.json(invoices);
  } catch (err) {
    console.error('[GET /api/suppliers/invoices]', err);
    res.status(500).json({ error: 'Failed to fetch supplier invoices' });
  }
});

router.post('/invoices', requireRole('admin', 'manager'), (req, res) => {
  const {
    id,
    supplierId,
    purchaseOrderId,
    date,
    status,
    totalAmountCents,
    paidAmountCents,
    dueAmountCents,
    ocr_raw_text,
    notes,
    idempotencyKey,
  } = req.body;
  if (
    !id ||
    !supplierId ||
    !date ||
    typeof totalAmountCents !== 'number' ||
    typeof dueAmountCents !== 'number'
  ) {
    return res.status(400).json({ error: 'Missing required fields or invalid amounts' });
  }

  try {
    const isProcessed = idem.find(idempotencyKey);
    if (isProcessed)
      return res.json({
        success: true,
        message: 'Already processed',
        id: isProcessed.document_id || id,
      });

    const totalCents = readMoneyCents(totalAmountCents);
    const paidCents = readMoneyCents(paidAmountCents || 0);
    const dueCents = readMoneyCents(dueAmountCents);

    // Using transaction to maintain integrity
    db.exec('BEGIN;');

    db.prepare(
      `
      INSERT INTO supplier_invoices (id, supplierId, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, ocr_raw_text, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      supplierId,
      purchaseOrderId || null,
      date,
      status || 'unpaid',
      totalCents,
      paidCents,
      dueCents,
      ocr_raw_text || null,
      notes || null
    );

    // Update supplier balance if invoice is posted and not cancelled
    if (status !== 'cancelled') {
      db.prepare(
        `
        UPDATE suppliers
        SET balanceCents = balanceCents + ?
        WHERE id = ?
      `
      ).run(dueCents, supplierId);
    }

    db.exec('COMMIT;');

    if (idempotencyKey) idem.record(idempotencyKey, id);
    res.json({ success: true, id });
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[POST /api/suppliers/invoices]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
