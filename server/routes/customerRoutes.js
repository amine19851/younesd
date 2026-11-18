const express = require('express');
const { requireRole } = require('../middleware/auth');
const { validateCustomer } = require('../middleware/validate');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { io } = require('./ioShim');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('../constants');
const checkoutLogic = require('../checkoutLogic');
const { requireCents, fromCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');

// ==========================================
// GET /api/customers
// ==========================================
router.get('/customers', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'")
      .get();
    if (tableExists) {
      const rows = db
        .prepare("SELECT * FROM customers WHERE status IS NULL OR status != 'archived'")
        .all();
      res.json(
        rows.map(c => {
          const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
          delete out.currentDebt;
          return out;
        })
      );
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// POST /api/customers
// ==========================================
router.post('/customers', requireRole('admin', 'manager'), validateCustomer, (req, res) => {
  try {
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
      debt: c.debt,
      lifetimeValue: c.lifetimeValue,
    });
    if (rejected) return;
    if (c.idempotencyKey) {
      const seen = idem.findOp(c.idempotencyKey);
      if (seen)
        return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }

    let formattedCust;
    let idMap = {};
    db.transaction(() => {
      const info = db
        .prepare(
          `
        INSERT INTO customers (
          name, phone, category, creditLimit, currentDebt, loyaltyPoints, lifetimeValue, blacklist, address, note, nif, nis, rc, art
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
        )
        .run(
          c.name,
          c.phone || '',
          c.category || 'عادي',
          c.creditLimit || 10000,
          c.debt || 0,
          c.loyaltyPoints || 0,
          c.lifetimeValue || 0,
          c.blacklist ? 1 : 0,
          c.address || '',
          c.note || '',
          c.nif || null,
          c.nis || null,
          c.rc || null,
          c.art || null
        );

      const newCustId = info.lastInsertRowid;
      const newCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(newCustId);
      formattedCust = { ...newCust, debt: newCust.currentDebt, blacklist: !!newCust.blacklist };
      delete formattedCust.currentDebt;

      if (
        c.id &&
        typeof c.id === 'string' &&
        (c.id.startsWith('tmp_') || c.id.startsWith('TMP-') || c.id.includes('tmp_'))
      ) {
        idMap[c.id] = newCustId;
      }
      if (c.idempotencyKey) {
        idem.recordOp(c.idempotencyKey, JSON.stringify({ customer: formattedCust, idMap }));
      }
    })();

    const allCustomers = db
      .prepare("SELECT * FROM customers WHERE status IS NULL OR status != 'archived'")
      .all()
      .map(c => {
        const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    res.json({ success: true, customer: formattedCust, idMap });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      if (req.body.idempotencyKey) {
        const again = idem.findOp(req.body.idempotencyKey);
        if (again)
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    res.status(500).json({ error: error.message });
  }
});

// GET /api/customers/:id
router.get('/customers/:id', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    res.json({ success: true, customer });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// PUT /api/customers/:id
router.put('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
    });
    if (rejected) return;

    const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Customer not found' });
    }

    const creditLimitVal =
      c.creditLimit !== undefined ? Number(c.creditLimit) : existing.creditLimit || 10000;
    const creditLimitCents =
      c.creditLimitCents !== undefined
        ? Number(c.creditLimitCents)
        : Math.round(creditLimitVal * 100);

    db.prepare(
      `
      UPDATE customers SET
        name = ?, phone = ?, category = ?, creditLimit = ?, creditLimitCents = ?, loyaltyPoints = ?,
        blacklist = ?, address = ?, note = ?, nif = ?, nis = ?, rc = ?, art = ?
      WHERE id = ?
    `
    ).run(
      c.name !== undefined ? c.name : existing.name,
      c.phone !== undefined ? c.phone : existing.phone,
      c.category !== undefined ? c.category : existing.category,
      creditLimitVal,
      creditLimitCents,
      c.loyaltyPoints !== undefined ? Number(c.loyaltyPoints) : existing.loyaltyPoints,
      c.blacklist !== undefined ? (c.blacklist ? 1 : 0) : existing.blacklist,
      c.address !== undefined ? c.address : existing.address,
      c.note !== undefined ? c.note : existing.note,
      c.nif !== undefined ? c.nif : existing.nif,
      c.nis !== undefined ? c.nis : existing.nis,
      c.rc !== undefined ? c.rc : existing.rc,
      c.art !== undefined ? c.art : existing.art,
      id
    );
    const allCustomers = db
      .prepare('SELECT * FROM customers')
      .all()
      .map(cust => {
        const out = { ...cust, debt: cust.currentDebt, blacklist: !!cust.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    const updatedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    const formattedCust = {
      ...updatedCust,
      debt: updatedCust.currentDebt,
      blacklist: !!updatedCust.blacklist,
    };
    delete formattedCust.currentDebt;
    res.json({ success: true, customer: formattedCust });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/customers/:id
router.delete('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!customer) {
      return res.status(404).json({ error: 'الزبون غير موجود' });
    }

    const hasDebt =
      (customer.currentDebtCents && customer.currentDebtCents > 0) ||
      (customer.debt && customer.debt > 0);
    const hasCredit = customer.creditBalanceCents && customer.creditBalanceCents > 0;
    if (hasDebt || hasCredit) {
      return res.status(400).json({
        error:
          'لا يمكن حذف الزبون لوجود رصيد مالي قائم (ديون أو رصيد دائن). يرجى تسوية الحساب أولاً.',
        code: 'CUSTOMER_HAS_BALANCE',
      });
    }

    const hasHistory = db
      .prepare(
        `SELECT 1 FROM documents 
         WHERE json_extract(metadata, '$.customerId') = ? 
            OR json_extract(metadata, '$.customerId') = CAST(? AS TEXT) 
         LIMIT 1`
      )
      .get(id, id);
    if (hasHistory) {
      db.prepare("UPDATE customers SET status = 'archived' WHERE id = ?").run(id);
    } else {
      db.prepare('DELETE FROM customers WHERE id = ?').run(id);
    }

    const allCustomers = db
      .prepare("SELECT * FROM customers WHERE status IS NULL OR status != 'archived'")
      .all();
    io.emit('customers_updated', allCustomers);
    res.json({ success: true, archived: !!hasHistory });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// POST /api/customers/:id/payment
// ==========================================
router.post(
  '/customers/:id/payment',
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  (req, res) => {
    const { id } = req.params;
    const { amount, idempotencyKey, amountCents } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    let paymentAmountCents = amountCents;
    if (paymentAmountCents == null && typeof amount === 'number' && amount > 0) {
      paymentAmountCents = Math.round(amount * 100);
    }

    if (typeof paymentAmountCents !== 'number' || paymentAmountCents <= 0) {
      return res.status(400).json({ error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, { amount, amountCents });
    if (rejected) return;

    const respondDuplicate = documentId => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
      if (doc && typeof doc.details === 'string') {
        try {
          doc.details = JSON.parse(doc.details);
        } catch {
          /* ignored */
        }
      }
      return res.json({ success: true, duplicate: true, document: doc });
    };
    const seen = idem.find(idempotencyKey);
    if (seen) return respondDuplicate(seen.document_id);

    try {
      let resultDoc;
      db.transaction(() => {
        const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
        if (!customer) throw new Error('Customer not found');

        let currentDebtCents = requireCents(customer, 'currentDebtCents', 'الدين الحالي') || 0;
        let creditBalanceCents = requireCents(customer, 'creditBalanceCents', 'الرصيد الدائن') || 0;

        let surplus = 0;
        if (paymentAmountCents > currentDebtCents) {
          surplus = paymentAmountCents - currentDebtCents;
          currentDebtCents = 0;
          creditBalanceCents += surplus;
        } else {
          currentDebtCents -= paymentAmountCents;
        }

        db.prepare(
          'UPDATE customers SET currentDebt = ?, currentDebtCents = ?, creditBalance = ?, creditBalanceCents = ? WHERE id = ?'
        ).run(
          fromCents(currentDebtCents),
          currentDebtCents,
          fromCents(creditBalanceCents),
          creditBalanceCents,
          id
        );

        const docId = 'DOC-PAY-' + require('crypto').randomUUID();
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
        const details = {
          source: 'Server-Authoritative Payment',
          amountCents: paymentAmountCents,
          amount: fromCents(paymentAmountCents),
        };

        const paymentMetadata = { customerId: Number(id) };
        const shift =
          req && req.user
            ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                db
              ).findOpenShiftForCashier(req.user.id)
            : undefined;
        if (shift) paymentMetadata.shiftId = shift.id;

        resultDoc = {
          id: docId,
          type: 'payment',
          date: nowStr,
          amount: fromCents(paymentAmountCents),
          amountCents: paymentAmountCents,
          status: 'posted',
          details,
          metadata: paymentMetadata,
        };

        db.prepare(
          'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          docId,
          'payment',
          nowStr,
          fromCents(paymentAmountCents),
          paymentAmountCents,
          'posted',
          JSON.stringify(details),
          JSON.stringify(paymentMetadata)
        );

        const entries = checkoutLogic.buildLedgerEntries({
          now: Date.now(),
          newDocId: docId,
          isDebtSettlement: true,
          advancePayment: paymentAmountCents,
        });

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(
            e.id,
            nowStr,
            e.account,
            fromCents(e.debit),
            fromCents(e.credit),
            e.debit,
            e.credit,
            e.description,
            e.documentRef
          )
        );

        idem.record(idempotencyKey, docId);
      })();
      io.emit(
        'customers_updated',
        db.prepare("SELECT * FROM customers WHERE status IS NULL OR status != 'archived'").all()
      );
      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit(
        'ledger_updated',
        db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
      );
      res.json({ success: true, document: resultDoc });
    } catch (error) {
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = idem.findOp(idempotencyKey);
        if (again) return respondDuplicate(again.document_id);
      }
      if (['Customer not found'].includes(error.message))
        return res.status(400).json({ error: error.message });
      res.status(500).json({ error: 'Transaction Failed', details: error.message });
    }
  }
);

// GET /api/customers/:id/ledger
router.get('/customers/:id/ledger', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const { id } = req.params;

    const query = `
      SELECT l.id, l.date, l.account, l.documentRef, d.type as docType, d.amount as docAmount, d.details as docDetails, l.description, l.debit, l.credit, l.debitCents, l.creditCents
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
        AND (d.status IS NULL OR d.status NOT IN ('cancelled', 'ملغاة'))
        AND l.id NOT LIKE 'LED-CANCEL-%'
      ORDER BY l.date ASC
    `;

    const rows = db.prepare(query).all(Number(id));

    let balanceCents = 0;
    const ledgerEntries = rows
      .map(row => {
        if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT)
          return null;

        const debitCents = requireCents(row, 'debitCents', 'مدين');
        const creditCents = requireCents(row, 'creditCents', 'دائن');

        let type;
        if (debitCents > 0) {
          type = 'credit_sale';
        } else if (creditCents > 0) {
          type = row.docType === 'return' ? 'return_credit' : 'payment';
        } else {
          return null;
        }

        const amountCents = type === 'credit_sale' ? debitCents : creditCents;
        balanceCents += type === 'credit_sale' ? amountCents : -amountCents;

        let parsedDetails = [];
        try {
          parsedDetails = JSON.parse(row.docDetails || '[]');
        } catch {
          /* ignored */
        }

        return {
          id: row.id,
          date: row.date,
          type: type,
          amount: fromCents(amountCents),
          amountCents: amountCents,
          description: row.description,
          balanceAfter: fromCents(balanceCents),
          balanceAfterCents: balanceCents,
          details: parsedDetails,
          documentRef: row.documentRef,
        };
      })
      .filter(Boolean);

    res.json(ledgerEntries);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/customers/:id/reconcile
router.get('/customers/:id/reconcile', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;

    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    let currentDebtCents = requireCents(customer, 'currentDebtCents', 'الدين الحالي') || 0;
    let creditBalanceCents = requireCents(customer, 'creditBalanceCents', 'الرصيد الدائن') || 0;

    const query = `
      SELECT l.debit, l.credit, l.debitCents, l.creditCents, l.account
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
    `;
    const rows = db.prepare(query).all(Number(id));

    let sumDebit = 0;
    let sumCredit = 0;
    rows.forEach(row => {
      if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT) return;
      sumDebit += requireCents(row, 'debitCents', 'مدين');
      sumCredit += requireCents(row, 'creditCents', 'دائن');
    });

    const calculatedDebt = sumDebit - sumCredit;

    let expectedCurrentDebt = 0;
    let expectedCreditBalance = 0;
    if (calculatedDebt > 0) {
      expectedCurrentDebt = calculatedDebt;
    } else {
      expectedCreditBalance = Math.abs(calculatedDebt);
    }

    const isClean =
      expectedCurrentDebt === currentDebtCents && expectedCreditBalance === creditBalanceCents;

    res.json({
      success: true,
      reconciled: isClean,
      calculated: { debtCents: expectedCurrentDebt, creditCents: expectedCreditBalance },
      actual: { debtCents: currentDebtCents, creditCents: creditBalanceCents },
      discrepancyCents: currentDebtCents - creditBalanceCents - calculatedDebt,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = { router };
