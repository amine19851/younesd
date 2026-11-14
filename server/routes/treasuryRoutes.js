const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents, addCents, isWholeDinars } = require('../money');
const { validateExpense, validateLoan } = require('../middleware/validate');

let io;
function setIo(socketIo) {
  io = socketIo;
}

// MONEY-REJECT-CENTIMES-01 (owner decision, 2026-07-30, scope: treasury only).
// The dinar has no usable subunit in this shop, so every treasury amount that
// arrives from a client MUST be a whole number of dinars. We reject with HTTP
// 400 instead of silently rounding: silent rounding is exactly how the 525
// stray-centime rows measured on 2026-07-30 (MONEY-STRAY-DEDUP-01) appeared.
// Server-derived amounts are deliberately NOT validated here. They are made
// whole at the point of division (splitCents), not at the request boundary.
function findNonWholeDinarField(fields) {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (value === '') {
      // S-2 CHECK — empty string must not reach SQLite uncaught
      return { field, value: '' };
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { field, value: null };
    }
    if (!isWholeDinars(toCents(num))) {
      return { field, value: num };
    }
  }
  return null;
}

function rejectNonWholeDinars(res, fields) {
  const bad = findNonWholeDinarField(fields);
  if (!bad) return false;
  res.status(400).json({
    code: 'NON_WHOLE_DINARS',
    field: bad.field,
    value: bad.value,
    error: `Amount must be a whole number of dinars: ${bad.field}`,
  });
  return true;
}

// Amounts carried by the optional document / ledger payload of every treasury POST.
function ledgerAmountFields(newDoc, entries) {
  const fields = {};
  if (newDoc) {
    fields['newDoc.amount'] = newDoc.amount;
    if (newDoc.amountCents !== undefined) {
      fields['newDoc.amountCents'] = newDoc.amountCents / 100;
    }
  }
  if (Array.isArray(entries)) {
    entries.forEach((entry, index) => {
      fields[`entries[${index}].debit`] = entry.debit;
      fields[`entries[${index}].credit`] = entry.credit;
      if (entry.debitCents !== undefined) {
        fields[`entries[${index}].debitCents`] = entry.debitCents / 100;
      }
      if (entry.creditCents !== undefined) {
        fields[`entries[${index}].creditCents`] = entry.creditCents / 100;
      }
    });
  }
  return fields;
}

function insertTreasuryLedgerEntries(entries) {
  if (!entries || !Array.isArray(entries) || entries.length === 0) return;
  const insertLedger = db.prepare(
    'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  entries.forEach(e => {
    const dCents = typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
    const cCents =
      typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
    insertLedger.run(
      e.id,
      e.date,
      e.account,
      e.debit !== undefined ? e.debit : dCents / 100,
      e.credit !== undefined ? e.credit : cCents / 100,
      dCents,
      cCents,
      e.description,
      e.documentRef
    );
  });
}

// MONEY-FLOAT-EQ-01: every comparison below is done on integer cents.
// Comparing floats with !== made balanced entries look unbalanced.
function validateFinancials(domainAmount, newDoc, entries) {
  const amountCents = toCents(Number(domainAmount) || 0);

  if (entries && Array.isArray(entries) && entries.length > 0) {
    let debitCents = 0;
    let creditCents = 0;
    for (const e of entries) {
      const dCents =
        typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
      const cCents =
        typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
      debitCents = addCents(debitCents, dCents);
      creditCents = addCents(creditCents, cCents);
    }
    if (debitCents !== creditCents) {
      return { valid: false, error: 'Unbalanced ledger entries: debits do not equal credits' };
    }
    if (debitCents !== amountCents) {
      return { valid: false, error: 'Ledger entries sum does not match the record amount' };
    }
  }

  if (newDoc) {
    const docCents =
      typeof newDoc.amountCents === 'number'
        ? newDoc.amountCents
        : toCents(Number(newDoc.amount) || 0);
    if (docCents !== amountCents) {
      return { valid: false, error: 'Document amount does not match the record amount' };
    }
  }

  return { valid: true };
}

// Fixed Assets
router.get(
  '/assets',
  requireRole('admin', 'manager'),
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

    const rejected = rejectNonWholeDinars(res, {
      purchaseValue: asset.purchaseValue,
      salvageValue: asset.salvageValue,
      accumulatedDepreciation: asset.accumulatedDepreciation,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(asset.purchaseValue, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      // 1. Insert/Update Asset
      db.prepare(
        `
        INSERT OR REPLACE INTO fixed_assets (
          id, name, category, purchaseDate,
          purchaseValue, purchaseValueCents,
          salvageValue, salvageValueCents,
          usefulLifeMonths,
          accumulatedDepreciation, accumulatedDepreciationCents,
          lastDepreciationDate, status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        asset.id,
        asset.name,
        asset.category,
        asset.purchaseDate,
        asset.purchaseValue,
        toCents(Number(asset.purchaseValue) || 0),
        asset.salvageValue,
        toCents(Number(asset.salvageValue) || 0),
        asset.usefulLifeMonths,
        asset.accumulatedDepreciation,
        toCents(Number(asset.accumulatedDepreciation) || 0),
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
      insertTreasuryLedgerEntries(entries);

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
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const loans = db.prepare('SELECT * FROM loans').all();
    res.json({ success: true, loans });
  })
);

router.post(
  '/loans',
  requireRole('admin', 'manager'),
  validateLoan,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...loan } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, loan: null });

    const rejected = rejectNonWholeDinars(res, {
      totalAmount: loan.totalAmount,
      paidAmount: loan.paidAmount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(loan.totalAmount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO loans (
          id, employeeName, issueDate,
          totalAmount, totalAmountCents,
          paidAmount, paidAmountCents,
          status, notes
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        loan.id,
        loan.employeeName,
        loan.issueDate,
        loan.totalAmount,
        toCents(Number(loan.totalAmount) || 0),
        loan.paidAmount,
        toCents(Number(loan.paidAmount) || 0),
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

      insertTreasuryLedgerEntries(entries);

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

    const rejected = rejectNonWholeDinars(res, {
      'payment.amount': payment?.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(payment?.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    let updatedLoan = null;
    let paymentApplied = false;
    db.transaction(() => {
      // LOAN-PAYMENT-DOUBLE-01: the payment row is inserted with OR IGNORE, so a
      // replayed payment id inserts nothing. The balance must move ONLY when the
      // row was actually written, otherwise the same payment is counted twice.
      const inserted = db
        .prepare(
          `
        INSERT OR IGNORE INTO loan_payments (
          id, loan_id, date,
          amount, amountCents,
          notes
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `
        )
        .run(
          payment.id,
          id,
          payment.date,
          payment.amount,
          toCents(Number(payment.amount) || 0),
          payment.notes || ''
        );

      paymentApplied = inserted.changes > 0;

      if (paymentApplied) {
        // MONEY-FLOAT-EQ-01: cents is the source of truth; derive legacy float from cents.
        const paymentCents = toCents(Number(payment.amount) || 0);
        db.prepare(
          `
        UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
        WHERE id = ?
      `
        ).run(paymentCents, paymentCents, id);

        // MONEY-FLOAT-EQ-01: compare integer cents, never floats.
        db.prepare(
          `
        UPDATE loans SET status = 'paid'
        WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)
      `
        ).run(id);
      }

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

      insertTreasuryLedgerEntries(entries);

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

    res.json({ success: true, duplicate: false, applied: paymentApplied, loan: updatedLoan });
  })
);

// Expenses
router.get(
  '/expenses',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const expenses = db.prepare('SELECT * FROM expenses').all();
    res.json({ success: true, expenses });
  })
);

router.post(
  '/expenses',
  requireRole('admin', 'manager'),
  validateExpense,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...expense } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, expense: null });

    const rejected = rejectNonWholeDinars(res, {
      amount: expense.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(expense.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expenses (
          id, amount, amountCents,
          date, notes, category, reference
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        expense.id,
        expense.amount,
        toCents(Number(expense.amount) || 0),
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

      insertTreasuryLedgerEntries(entries);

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
  requireRole('admin', 'manager'),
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

    const rejected = rejectNonWholeDinars(res, {
      amount: template.amount,
    });
    if (rejected) return;

    if (template.amount !== undefined && Number(template.amount) <= 0) {
      return res.status(400).json({ error: 'amount must be positive' });
    }

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expense_templates (
          id, name, amount, amountCents,
          category, frequency, isFixed
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        template.id,
        template.name,
        template.amount,
        toCents(Number(template.amount) || 0),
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

module.exports = {
  router,
  setIo,
  findNonWholeDinarField,
  rejectNonWholeDinars,
  ledgerAmountFields,
  validateFinancials,
};
