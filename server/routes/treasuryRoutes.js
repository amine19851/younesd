const express = require('express');
const getIdempotency = require('../services/idempotencyService');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
module.exports = function createRouter(dbCtx) {
  const { db, recordStockLedgerEntry } = dbCtx;
  const idem = typeof getIdempotency !== 'undefined' ? getIdempotency(db) : null;
  const router = express.Router();

  let io;
  function setIo(socketIo) {
    io = socketIo;
  }

  function validateFinancials(domainAmount, newDoc, entries) {
    const amount = Number(domainAmount) || 0;

    if (entries && Array.isArray(entries) && entries.length > 0) {
      let debitSum = 0;
      let creditSum = 0;
      for (const e of entries) {
        debitSum += Number(e.debit) || 0;
        creditSum += Number(e.credit) || 0;
      }
      if (debitSum !== creditSum) {
        return { valid: false, error: 'Unbalanced ledger entries: debits do not equal credits' };
      }
      if (debitSum !== amount) {
        return { valid: false, error: 'Ledger entries sum does not match the record amount' };
      }
    }

    if (newDoc) {
      if (Number(newDoc.amount) !== amount) {
        return { valid: false, error: 'Document amount does not match the record amount' };
      }
    }

    return { valid: true };
  }

  // Fixed Assets
  router.get(
    '/assets',
    asyncHandler(async (req, res) => {
      const assets = db.prepare('SELECT * FROM fixed_assets').all();
      res.json({ success: true, assets });
    })
  );

  router.post(
    '/assets',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { idempotencyKey, newDoc, entries, ...asset } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      if (seen) return res.json({ success: true, duplicate: true, asset: null });

      const val = validateFinancials(asset.purchaseValue, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });

      db.transaction(() => {
        // 1. Insert/Update Asset
        db.prepare(
          `
        INSERT OR REPLACE INTO fixed_assets (id, name, category, purchaseDate, purchaseValue, salvageValue, usefulLifeMonths, accumulatedDepreciation, lastDepreciationDate, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
        ).run(
          asset.id,
          asset.name,
          asset.category,
          asset.purchaseDate,
          asset.purchaseValue,
          asset.salvageValue,
          asset.usefulLifeMonths,
          asset.accumulatedDepreciation,
          asset.lastDepreciationDate,
          asset.status
        );

        // 2. Insert Document if provided
        if (newDoc) {
          db.prepare(
            'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            typeof newDoc.reference === 'string' ? newDoc.reference : '',
            '{}'
          );
        }

        // 3. Insert Ledger if provided
        if (entries && entries.length > 0) {
          const insertLedger = db.prepare(
            'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              e.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );
        }

        idem.record(idempotencyKey, asset.id);
      })();

      if (io) {
        io.emit('treasury_delta', { type: 'asset', data: asset });
        if (newDoc || (entries && entries.length > 0)) {
          io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
          io.emit(
            'ledger_updated',
            db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
          );
        }
      }

      res.json({ success: true, duplicate: false, asset });
    })
  );

  // Loans
  router.get(
    '/loans',
    asyncHandler(async (req, res) => {
      const loans = db.prepare('SELECT * FROM loans').all();
      res.json({ success: true, loans });
    })
  );

  router.post(
    '/loans',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { idempotencyKey, newDoc, entries, ...loan } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      if (seen) return res.json({ success: true, duplicate: true, loan: null });

      const val = validateFinancials(loan.totalAmount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });

      db.transaction(() => {
        db.prepare(
          `
        INSERT OR REPLACE INTO loans (id, employeeName, issueDate, totalAmount, paidAmount, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
        ).run(
          loan.id,
          loan.employeeName,
          loan.issueDate,
          loan.totalAmount,
          loan.paidAmount,
          loan.status,
          loan.notes || ''
        );

        if (newDoc) {
          db.prepare(
            'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            newDoc.reference || '',
            '{}'
          );
        }

        if (entries && entries.length > 0) {
          const insertLedger = db.prepare(
            'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              e.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );
        }

        idem.record(idempotencyKey, loan.id);
      })();

      if (io) {
        io.emit('treasury_delta', { type: 'loan', data: loan });
        if (newDoc || entries) {
          io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
          io.emit(
            'ledger_updated',
            db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
          );
        }
      }

      res.json({ success: true, duplicate: false, loan });
    })
  );

  router.post(
    '/loans/:id/payment',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { idempotencyKey, newDoc, entries, payment } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      if (seen) return res.json({ success: true, duplicate: true });

      const val = validateFinancials(payment?.amount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });

      let updatedLoan = null;
      db.transaction(() => {
        db.prepare(
          `
        INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, notes)
        VALUES (?, ?, ?, ?, ?)
      `
        ).run(payment.id, id, payment.date, payment.amount, payment.notes || '');

        db.prepare(
          `
        UPDATE loans SET paidAmount = paidAmount + ? WHERE id = ?
      `
        ).run(payment.amount, id);

        // If paid amount >= totalAmount, mark as paid
        db.prepare(
          `
        UPDATE loans SET status = 'paid' WHERE id = ? AND paidAmount >= totalAmount
      `
        ).run(id);

        updatedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);

        if (newDoc) {
          db.prepare(
            'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            newDoc.reference || '',
            '{}'
          );
        }

        if (entries && entries.length > 0) {
          const insertLedger = db.prepare(
            'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              e.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );
        }

        idem.record(idempotencyKey, payment.id);
      })();

      if (io) {
        if (updatedLoan) io.emit('treasury_delta', { type: 'loan', data: updatedLoan });
        if (newDoc || entries) {
          io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
          io.emit(
            'ledger_updated',
            db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
          );
        }
      }

      res.json({ success: true, duplicate: false, loan: updatedLoan });
    })
  );

  // Expenses
  router.get(
    '/expenses',
    asyncHandler(async (req, res) => {
      const expenses = db.prepare('SELECT * FROM expenses').all();
      res.json({ success: true, expenses });
    })
  );

  router.post(
    '/expenses',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { idempotencyKey, newDoc, entries, ...expense } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      if (seen) return res.json({ success: true, duplicate: true, expense: null });

      const val = validateFinancials(expense.amount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });

      db.transaction(() => {
        db.prepare(
          `
        INSERT OR REPLACE INTO expenses (id, amount, date, notes, category, reference)
        VALUES (?, ?, ?, ?, ?, ?)
      `
        ).run(
          expense.id,
          expense.amount,
          expense.date,
          expense.notes || '',
          expense.category || '',
          expense.reference || ''
        );

        if (newDoc) {
          db.prepare(
            'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            newDoc.reference || '',
            '{}'
          );
        }

        if (entries && entries.length > 0) {
          const insertLedger = db.prepare(
            'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              e.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );
        }

        idem.record(idempotencyKey, expense.id);
      })();

      if (io) {
        io.emit('treasury_delta', { type: 'expense', data: expense });
        if (newDoc || entries) {
          io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
          io.emit(
            'ledger_updated',
            db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
          );
        }
      }

      res.json({ success: true, duplicate: false, expense });
    })
  );

  // Expense Templates
  router.get(
    '/expense-templates',
    asyncHandler(async (req, res) => {
      const templates = db.prepare('SELECT * FROM expense_templates').all();
      // SQLite returns 0/1 for booleans.
      const mapped = templates.map(t => ({ ...t, isFixed: t.isFixed === 1 }));
      res.json({ success: true, templates: mapped });
    })
  );

  router.post(
    '/expense-templates',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { idempotencyKey, ...template } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      if (seen) return res.json({ success: true, duplicate: true, template: null });

      db.transaction(() => {
        db.prepare(
          `
        INSERT OR REPLACE INTO expense_templates (id, name, amount, category, frequency, isFixed)
        VALUES (?, ?, ?, ?, ?, ?)
      `
        ).run(
          template.id,
          template.name,
          template.amount,
          template.category || '',
          template.frequency || 'adhoc',
          template.isFixed ? 1 : 0
        );
        idem.record(idempotencyKey, template.id);
      })();

      const mapped = { ...template, isFixed: !!template.isFixed };
      if (io) {
        io.emit('treasury_delta', { type: 'expense_template', data: mapped });
      }

      res.json({ success: true, duplicate: false, template: mapped });
    })
  );

  return { router, setIo };
};
