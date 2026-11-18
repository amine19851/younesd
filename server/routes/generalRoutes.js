const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');
const { io } = require('./ioShim');
const { idem } = require('../services/idempotencyService');
const { toCents, addCents } = require('../money');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { lockDateGuard } = require('../middleware/lockDateGuard');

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
// POST /api/documents/deposit
// ==========================================
router.post('/documents/deposit', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { newDoc, entries, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!newDoc || !entries || !Array.isArray(entries) || entries.length === 0) {
    return res.status(400).json({ error: 'newDoc and entries array required' });
  }

  const seen = idem.findOp(idempotencyKey);
  if (seen) return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });

  const fieldsToReject = {
    'newDoc.amount': newDoc?.amount,
  };
  if (newDoc?.amountCents !== undefined) {
    fieldsToReject['newDoc.amountCents'] = newDoc.amountCents / 100;
  }
  if (Array.isArray(entries)) {
    entries.forEach((e, idx) => {
      fieldsToReject[`entries[${idx}].debit`] = e.debit;
      fieldsToReject[`entries[${idx}].credit`] = e.credit;
      if (e.debitCents !== undefined)
        fieldsToReject[`entries[${idx}].debitCents`] = e.debitCents / 100;
      if (e.creditCents !== undefined)
        fieldsToReject[`entries[${idx}].creditCents`] = e.creditCents / 100;
    });
  }
  const rejected = rejectNonWholeDinars(res, fieldsToReject);
  if (rejected) return;

  let totalDebitCents = 0;
  let totalCreditCents = 0;
  for (const e of entries) {
    const dCents = typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
    const cCents =
      typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
    totalDebitCents = addCents(totalDebitCents, dCents);
    totalCreditCents = addCents(totalCreditCents, cCents);
  }

  if (totalDebitCents !== totalCreditCents) {
    return res.status(400).json({ error: 'Unbalanced ledger entries' });
  }

  try {
    db.transaction(() => {
      const docAmountCents =
        typeof newDoc.amountCents === 'number'
          ? newDoc.amountCents
          : toCents(Number(newDoc.amount) || 0);

      const docMetaObj =
        newDoc.metadata && typeof newDoc.metadata === 'object' ? { ...newDoc.metadata } : {};
      if (!docMetaObj.shiftId && req && (req.user?.id || req.user?.uid)) {
        try {
          const shift = new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          ).findOpenShiftForCashier(req.user.id || req.user.uid);
          if (shift) docMetaObj.shiftId = shift.id;
        } catch {
          /* ignore if shifts table unavailable */
        }
      }

      db.prepare(
        `
        INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        newDoc.id,
        newDoc.type,
        newDoc.date,
        newDoc.amount,
        docAmountCents,
        newDoc.status || 'مكتملة',
        typeof newDoc.details === 'string' ? newDoc.details : JSON.stringify(newDoc.details || ''),
        JSON.stringify(docMetaObj),
        idempotencyKey
      );

      const insertLedger = db.prepare(`
        INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const e of entries) {
        const dCents =
          typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
        const cCents =
          typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
        insertLedger.run(
          e.id,
          e.date,
          e.account,
          e.debit || 0,
          e.credit || 0,
          dCents,
          cCents,
          e.description || '',
          newDoc.id
        );
      }

      idem.record(idempotencyKey, newDoc.id);
      idem.recordOp(idempotencyKey, JSON.stringify({ success: true, documentId: newDoc.id }));
    })();

    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );

    res.json({ success: true, documentId: newDoc.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router };
