const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { extractRouteBoilerplate } = require('../utils/routeBoilerplate');
const {
  insertDocument,
  insertLedgerEntries,
  emitTreasuryUpdates,
} = require('../utils/financialWrites');

module.exports = function createRouter(dbCtx) {
  const { db, idem, router } = extractRouteBoilerplate(dbCtx);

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

  // --- Generic list helper (table names are FIXED literals only) ---
  function list(table, key, mapRow) {
    return asyncHandler(async (req, res) => {
      const rows = db.prepare(`SELECT * FROM ${table}`).all();
      res.json({ success: true, [key]: mapRow ? rows.map(mapRow) : rows });
    });
  }

  // --- Generic financial-write factory ---
  function financialWrite({ emitType, responseKey, getAmount, persist }) {
    return [
      requireRole('admin', 'manager'),
      asyncHandler(async (req, res) => {
        const { idempotencyKey, newDoc, entries, ...rest } = req.body;
        if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

        const seen = idem.find(idempotencyKey);
        if (seen) {
          const dupResp = { success: true, duplicate: true };
          if (responseKey) dupResp[responseKey] = null;
          return res.json(dupResp);
        }

        const amount = getAmount(rest, req);
        const val = validateFinancials(amount, newDoc, entries);
        if (!val.valid) return res.status(400).json({ error: val.error });

        const { data, idemValue, emitData } = persist(db, rest, req);

        db.transaction(() => {
          data(); // execute the domain insert
          insertDocument(db, newDoc);
          insertLedgerEntries(db, entries);
          idem.record(idempotencyKey, idemValue);
        })();

        const finalData = emitData ? emitData() : rest;
        emitTreasuryUpdates(io, db, { emitType, data: finalData, newDoc, entries });

        const resp = { success: true, duplicate: false };
        if (responseKey) resp[responseKey] = finalData;
        res.json(resp);
      }),
    ];
  }

  // Fixed Assets
  router.get('/assets', list('fixed_assets', 'assets'));

  router.post(
    '/assets',
    ...financialWrite({
      emitType: 'asset',
      responseKey: 'asset',
      getAmount: asset => asset.purchaseValue,
      persist: (db, asset) => ({
        data: () =>
          db
            .prepare(
              `INSERT OR REPLACE INTO fixed_assets (id, name, category, purchaseDate, purchaseValue, salvageValue, usefulLifeMonths, accumulatedDepreciation, lastDepreciationDate, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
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
            ),
        idemValue: asset.id,
      }),
    })
  );

  // Loans
  router.get('/loans', list('loans', 'loans'));

  router.post(
    '/loans',
    ...financialWrite({
      emitType: 'loan',
      responseKey: 'loan',
      getAmount: loan => loan.totalAmount,
      persist: (db, loan) => ({
        data: () =>
          db
            .prepare(
              `INSERT OR REPLACE INTO loans (id, employeeName, issueDate, totalAmount, paidAmount, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              loan.id,
              loan.employeeName,
              loan.issueDate,
              loan.totalAmount,
              loan.paidAmount,
              loan.status,
              loan.notes || ''
            ),
        idemValue: loan.id,
      }),
    })
  );

  // Loan Payment — uses custom handler because of unique persist logic (UPDATE + SELECT)
  router.post(
    '/loans/:id/payment',
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { idempotencyKey, newDoc, entries, payment } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

      const seen = idem.find(idempotencyKey);
      // CONTRACT: loan-payment duplicate response has NO entity key
      if (seen) return res.json({ success: true, duplicate: true });

      const val = validateFinancials(payment?.amount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });

      let updatedLoan = null;
      db.transaction(() => {
        db.prepare(
          `INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, notes) VALUES (?, ?, ?, ?, ?)`
        ).run(payment.id, id, payment.date, payment.amount, payment.notes || '');

        db.prepare(`UPDATE loans SET paidAmount = paidAmount + ? WHERE id = ?`).run(
          payment.amount,
          id
        );

        // If paid amount >= totalAmount, mark as paid
        db.prepare(
          `UPDATE loans SET status = 'paid' WHERE id = ? AND paidAmount >= totalAmount`
        ).run(id);

        updatedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);

        insertDocument(db, newDoc);
        insertLedgerEntries(db, entries);
        idem.record(idempotencyKey, payment.id);
      })();

      if (io && updatedLoan) {
        io.emit('treasury_delta', { type: 'loan', data: updatedLoan });
      }
      emitTreasuryUpdates(io, db, { newDoc, entries });

      res.json({ success: true, duplicate: false, loan: updatedLoan });
    })
  );

  // Expenses
  router.get('/expenses', list('expenses', 'expenses'));

  router.post(
    '/expenses',
    ...financialWrite({
      emitType: 'expense',
      responseKey: 'expense',
      getAmount: expense => expense.amount,
      persist: (db, expense) => ({
        data: () =>
          db
            .prepare(
              `INSERT OR REPLACE INTO expenses (id, amount, date, notes, category, reference) VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(
              expense.id,
              expense.amount,
              expense.date,
              expense.notes || '',
              expense.category || '',
              expense.reference || ''
            ),
        idemValue: expense.id,
      }),
    })
  );

  // Expense Templates
  router.get(
    '/expense-templates',
    list('expense_templates', 'templates', t => ({ ...t, isFixed: t.isFixed === 1 }))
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
          `INSERT OR REPLACE INTO expense_templates (id, name, amount, category, frequency, isFixed) VALUES (?, ?, ?, ?, ?, ?)`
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
