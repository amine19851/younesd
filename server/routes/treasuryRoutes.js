const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents, addCents, isWholeDinars } = require('../money');
const { validateExpense, validateLoan, validateAsset } = require('../middleware/validate');
const { logAudit } = require('../services/auditService');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');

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

// ==========================================
// GET /api/treasury/balances
// ==========================================
router.get(
  '/treasury/balances',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (!tableExists) {
      return res.json({
        success: true,
        balances: {
          cash: { balanceCents: 0, balance: 0 },
          safe: { balanceCents: 0, balance: 0 },
          bank: { balanceCents: 0, balance: 0 },
        },
        totalLiquidityCents: 0,
        totalLiquidity: 0,
        accounts: {},
      });
    }

    const { hasColumn } = require('../services/inventoryAdjustmentLedger');
    const hasCents = hasColumn(db, 'ledger', 'debitCents');
    const sumExpr = hasCents
      ? 'SUM(COALESCE(debitCents, CAST(ROUND(COALESCE(debit, 0) * 100) AS INTEGER)) - COALESCE(creditCents, CAST(ROUND(COALESCE(credit, 0) * 100) AS INTEGER)))'
      : 'SUM(CAST(ROUND(COALESCE(debit, 0) * 100) AS INTEGER) - CAST(ROUND(COALESCE(credit, 0) * 100) AS INTEGER))';

    const rows = db
      .prepare(
        `SELECT LOWER(account) AS account, CAST(COALESCE(${sumExpr}, 0) AS INTEGER) AS balanceCents
         FROM ledger
         GROUP BY LOWER(account)`
      )
      .all();

    const accounts = {};
    for (const r of rows) {
      if (r.account) {
        accounts[r.account] = {
          balanceCents: r.balanceCents,
          balance: r.balanceCents / 100,
        };
      }
    }

    const cashCents = accounts.cash?.balanceCents || 0;
    const safeCents = accounts.safe?.balanceCents || 0;
    const bankCents = accounts.bank?.balanceCents || 0;
    const totalLiquidityCents = cashCents + safeCents + bankCents;

    res.json({
      success: true,
      balances: {
        cash: { balanceCents: cashCents, balance: cashCents / 100 },
        safe: { balanceCents: safeCents, balance: safeCents / 100 },
        bank: { balanceCents: bankCents, balance: bankCents / 100 },
      },
      totalLiquidityCents,
      totalLiquidity: totalLiquidityCents / 100,
      accounts,
    });
  })
);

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
  lockDateGuard,
  validateAsset,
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

    const targetDomainAmount =
      newDoc && newDoc.type === 'depreciation' && newDoc.amount !== undefined
        ? newDoc.amount
        : asset.purchaseValue;
    const val = validateFinancials(targetDomainAmount, newDoc, entries);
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
        const docAmountCents =
          typeof newDoc.amountCents === 'number'
            ? newDoc.amountCents
            : toCents(Number(newDoc.amount) || 0);
        const touchesCash =
          Array.isArray(entries) &&
          entries.some(e => String(e.account || '').toLowerCase() === 'cash');
        const shift =
          touchesCash && req && (req.user?.id || req.user?.uid)
            ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                db
              ).findOpenShiftForCashier(req.user.id || req.user.uid)
            : undefined;
        const assetMetadata = { assetId: asset.id };
        if (shift) assetMetadata.shiftId = shift.id;
        if (req.user?.id || req.user?.uid) assetMetadata.recordedBy = req.user.id || req.user.uid;
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          docAmountCents,
          newDoc.status,
          typeof newDoc.reference === 'string' ? newDoc.reference : '',
          JSON.stringify(assetMetadata)
        );
      }

      // 3. Insert Ledger if provided
      insertTreasuryLedgerEntries(entries);

      idem.record(idempotencyKey, asset.id);
    })();

    if (io) {
      io.emit('treasury_delta', { type: 'asset', data: asset });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, asset });
  })
);

// Depreciation batch — atomic: update N assets + insert 1 document + 2 ledger entries
router.post(
  '/assets/depreciation/batch',
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, date, totalDepreciationAmount, items, newDoc, entries } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
    if (!Array.isArray(items) || items.length === 0)
      return res.status(400).json({ error: 'items array required', code: 'INVALID_ITEMS' });
    if (!Number.isFinite(Number(totalDepreciationAmount)) || Number(totalDepreciationAmount) <= 0)
      return res
        .status(400)
        .json({ error: 'totalDepreciationAmount must be positive', code: 'INVALID_AMOUNT' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true });

    db.transaction(() => {
      // 1. Update each affected asset atomically
      const updateAsset = db.prepare(
        `UPDATE fixed_assets
         SET accumulatedDepreciation = ?,
             accumulatedDepreciationCents = ?,
             lastDepreciationDate = ?,
             status = ?
         WHERE id = ?`
      );
      for (const item of items) {
        updateAsset.run(
          item.newAccumulated,
          toCents(Number(item.newAccumulated) || 0),
          date,
          item.newStatus,
          item.assetId
        );
      }

      // 2. Insert single depreciation document
      if (newDoc) {
        const docAmountCents =
          typeof newDoc.amountCents === 'number'
            ? newDoc.amountCents
            : toCents(Number(newDoc.amount) || 0);
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          docAmountCents,
          newDoc.status,
          newDoc.reference || '',
          JSON.stringify({ batchDepreciation: true, assetCount: items.length })
        );
      }

      // 3. Insert shared ledger entries
      insertTreasuryLedgerEntries(entries);

      idem.record(idempotencyKey, `batch-${date}`);
    })();

    if (io) {
      io.emit('treasury_delta', {
        type: 'depreciation_batch',
        data: { date, totalDepreciationAmount, count: items.length },
      });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, count: items.length });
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
  lockDateGuard,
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
        const loanCents = toCents(Number(loan.totalAmount) || 0);
        const shift =
          req && (req.user?.id || req.user?.uid)
            ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                db
              ).findOpenShiftForCashier(req.user.id || req.user.uid)
            : undefined;

        const docMetadata = { loanId: loan.id };
        if (shift) docMetadata.shiftId = shift.id;
        if (req.user?.id) docMetadata.recordedBy = req.user.id;

        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          loanCents,
          newDoc.status,
          newDoc.reference || '',
          JSON.stringify(docMetadata)
        );
      }

      insertTreasuryLedgerEntries(entries);

      idem.record(idempotencyKey, loan.id);
    })();

    if (io) {
      io.emit('treasury_delta', { type: 'loan', data: loan });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, loan });
  })
);

router.post(
  '/loans/:id/payment',
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { idempotencyKey, newDoc, entries, payment } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true });

    if (!payment || typeof payment !== 'object') {
      return res.status(400).json({ error: 'payment object required', code: 'INVALID_PAYMENT' });
    }
    const numAmount = Number(payment.amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res
        .status(400)
        .json({ error: 'payment.amount must be a positive number', code: 'INVALID_AMOUNT' });
    }

    const rejected = rejectNonWholeDinars(res, {
      'payment.amount': payment?.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(payment.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    const existingLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);
    if (!existingLoan) {
      return res.status(404).json({ error: 'Loan not found', code: 'LOAN_NOT_FOUND' });
    }
    const currentPaidCents =
      existingLoan.paidAmountCents ?? toCents(Number(existingLoan.paidAmount) || 0);
    const totalCents =
      existingLoan.totalAmountCents ?? toCents(Number(existingLoan.totalAmount) || 0);
    const remainingCents = Math.max(0, totalCents - currentPaidCents);
    const paymentCents = toCents(numAmount);

    if (remainingCents > 0 && paymentCents > remainingCents) {
      return res.status(400).json({
        error: `المبلغ المدفوع (${numAmount} دج) يتجاوز الرصيد المتبقي للقرض (${remainingCents / 100} دج)`,
        code: 'OVERPAYMENT_NOT_ALLOWED',
        remainingCents,
      });
    }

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

      const docId = newDoc?.id || `DOC-LPAY-${payment.id || Date.now()}`;
      const docDate =
        newDoc?.date || payment.date || new Date().toISOString().replace('T', ' ').substring(0, 16);
      const docAmount = newDoc?.amount ?? numAmount;
      const docAmountCents = toCents(docAmount);

      const shift =
        req && (req.user?.id || req.user?.uid)
          ? new (require('../repositories/shifts.repository').ShiftsRepository)(
              db
            ).findOpenShiftForCashier(req.user.id || req.user.uid)
          : undefined;
      const loanMetadata = { loanId: id };
      if (shift) loanMetadata.shiftId = shift.id;

      db.prepare(
        'INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        newDoc?.type || 'loan_payment',
        docDate,
        docAmount,
        docAmountCents,
        newDoc?.status || 'posted',
        newDoc?.reference || `سداد سلفة: ${existingLoan.employeeName}`,
        JSON.stringify(loanMetadata)
      );

      if (entries && Array.isArray(entries) && entries.length > 0) {
        insertTreasuryLedgerEntries(entries);
      } else if (paymentApplied) {
        // Auto-generate balanced entries to keep ledger in sync
        const insertLedger = db.prepare(
          'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        insertLedger.run(
          `LED-${docId}-1`,
          docDate,
          'Cash',
          docAmount,
          0,
          docAmountCents,
          0,
          `دخول نقدية سداد سلفة: ${existingLoan.employeeName}`,
          docId
        );
        insertLedger.run(
          `LED-${docId}-2`,
          docDate,
          'LoansReceivable',
          0,
          docAmount,
          0,
          docAmountCents,
          `سداد سلفة: ${existingLoan.employeeName}`,
          docId
        );
      }

      idem.record(idempotencyKey, payment.id);
    })();

    if (io) {
      if (updatedLoan) io.emit('treasury_delta', { type: 'loan', data: updatedLoan });
      const resolvedLoanDocId = newDoc?.id || (payment?.id ? `DOC-LPAY-${payment.id}` : null);
      if (resolvedLoanDocId) emitDocumentsDelta(io, db, [resolvedLoanDocId]);
      if (entries && entries.length > 0) {
        emitLedgerDelta(io, entries);
      } else if (resolvedLoanDocId) {
        emitLedgerDelta(io, db, resolvedLoanDocId);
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
    const expenses = db.prepare('SELECT * FROM expenses ORDER BY date DESC, id DESC').all();
    res.json({ success: true, expenses });
  })
);

router.post(
  '/expenses',
  requireRole('admin', 'manager'),
  lockDateGuard,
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

    const paymentSource = expense.paymentSource || 'cash';
    const recipient = expense.recipient ? String(expense.recipient).trim() : null;
    const amountCents = toCents(Number(expense.amount) || 0);

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expenses (
          id, amount, amountCents,
          date, notes, category, reference,
          paymentSource, recipient
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        expense.id,
        expense.amount,
        amountCents,
        expense.date,
        expense.notes || '',
        expense.category || '',
        expense.reference || '',
        paymentSource,
        recipient
      );

      if (newDoc) {
        const expenseCents = amountCents;
        const shift =
          req && (req.user?.id || req.user?.uid)
            ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                db
              ).findOpenShiftForCashier(req.user.id || req.user.uid)
            : undefined;

        const docMetadata = {
          category: expense.category || 'expense',
          paymentSource,
          recipient: recipient || undefined,
        };
        if (shift) docMetadata.shiftId = shift.id;
        if (req.user?.id) docMetadata.recordedBy = req.user.id;

        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          expenseCents,
          newDoc.status || 'posted',
          newDoc.reference || '',
          JSON.stringify(docMetadata),
          idempotencyKey
        );
      }

      insertTreasuryLedgerEntries(entries);

      idem.record(idempotencyKey, expense.id);
    })();

    const savedExpense = {
      ...expense,
      amountCents,
      paymentSource,
      recipient,
    };

    if (io) {
      io.emit('treasury_delta', { type: 'expense', data: savedExpense });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, expense: savedExpense });
  })
);

// Expense Templates
router.get(
  '/expense-templates',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const templates = db.prepare('SELECT * FROM expense_templates ORDER BY name ASC').all();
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

    const tplAmountCents = toCents(Number(template.amount) || 0);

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
        tplAmountCents,
        template.category || '',
        template.frequency || 'adhoc',
        template.isFixed ? 1 : 0
      );
      idem.record(idempotencyKey, template.id);
    })();

    const mapped = { ...template, amountCents: tplAmountCents, isFixed: !!template.isFixed };
    if (io) {
      io.emit('treasury_delta', { type: 'expense_template', data: mapped });
    }

    res.json({ success: true, duplicate: false, template: mapped });
  })
);

router.delete(
  '/expense-templates/:id',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const templateId = String(req.params.id || '').trim();
    if (!templateId) {
      return res.status(400).json({ error: 'template id required' });
    }

    const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
    if (idempotencyKey) {
      const seen = idem.find(idempotencyKey);
      if (seen) {
        return res.json({ success: true, duplicate: true, deletedId: templateId });
      }
    }

    let deletedChanges = 0;
    db.transaction(() => {
      const info = db.prepare('DELETE FROM expense_templates WHERE id = ?').run(templateId);
      deletedChanges = info.changes;
      if (deletedChanges > 0) {
        if (idempotencyKey) {
          idem.record(idempotencyKey, templateId);
        }
        logAudit(
          req.user?.fullName || req.user?.username || 'system',
          'DELETE_EXPENSE_TEMPLATE',
          'expense_template',
          templateId,
          { deleted: true },
          req.ip
        );
      }
    })();

    if (deletedChanges === 0) {
      return res.status(404).json({ error: 'Expense template not found' });
    }

    if (io) {
      io.emit('treasury_delta', { type: 'expense_template_deleted', data: { id: templateId } });
    }

    res.json({
      success: true,
      duplicate: false,
      deletedId: templateId,
      deleted: true,
    });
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
