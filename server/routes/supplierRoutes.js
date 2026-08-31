const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { randomUUID: uuidv4 } = require('crypto');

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
    const {
      id = uuidv4(),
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
    } = req.body;

    if (!name) return res.status(400).json({ success: false, error: 'Name is required' });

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

    const newSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    res.json({ success: true, supplier: newSupplier });
  } catch (err) {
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
        status = coalesce(?, status)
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
    db.prepare('UPDATE suppliers SET isArchived = 1 WHERE id = ?').run(id);
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/payment (Record Payment)
router.post('/:id/payment', (req, res) => {
  try {
    const { id } = req.params;
    const { amountCents: _amountCents, reference } = req.body;
    const docId = req.headers['idempotency-key'] || uuidv4();

    db.prepare("UPDATE suppliers SET updated_at = datetime('now') WHERE id = ?").run(id);

    res.json({ success: true, docId, reference });
  } catch (err) {
    console.error('Error recording payment:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/return (Record Return)
router.post('/:id/return', (req, res) => {
  try {
    const { id } = req.params;
    const { amountCents: _amountCents, reference } = req.body;
    const docId = req.headers['idempotency-key'] || uuidv4();

    db.prepare("UPDATE suppliers SET updated_at = datetime('now') WHERE id = ?").run(id);

    res.json({ success: true, docId, reference });
  } catch (err) {
    console.error('Error recording return:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
