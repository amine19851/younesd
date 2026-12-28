const express = require('express');
const { requireRole } = require('../middleware/auth');
const { validateCustomer, validateCustomerUpdate } = require('../middleware/validate');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { extractIdempotencyKey } = require('../idempotency');
const { io } = require('./ioShim');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('../constants');
const checkoutLogic = require('../checkoutLogic');
const { requireCents, fromCents, toCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { recordCustomerOpeningBalance } = require('../services/customerOpeningBalanceService');
const { appendFromActor } = require('../services/auditLog.service');
const { getNowAlgiersStamp } = require('../utils/time');
const { sendInternalError } = require('../utils/sendInternalError');
const {
  formatCustomerForSync,
  emitCustomersDelta,
  emitCustomerDeleted,
  emitDocumentsDelta,
  emitLedgerDelta,
} = require('../services/realtimeDelta');

// ==========================================
// GET /api/customers
// ==========================================
router.get('/customers', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'")
      .get();
    if (!tableExists) {
      return res.json(
        req.query.paginated === '1' ? { items: [], hasMore: false, nextCursor: null } : []
      );
    }

    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), 5000)
        : paginated
          ? 200
          : 5000;
    const lastId = Number(req.query.last_id || req.query.lastId || req.query.cursor) || 0;
    const search = (req.query.search || '').toString().trim();

    const clauses = ["(status IS NULL OR status != 'archived')"];
    const params = [];
    if (search) {
      clauses.push('(name LIKE ? OR phone LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (lastId > 0) {
      clauses.push('id > ?');
      params.push(lastId);
    }

    const whereSql = clauses.join(' AND ');
    const fetchLimit = paginated ? limit + 1 : limit;
    const rows = db
      .prepare(`SELECT * FROM customers WHERE ${whereSql} ORDER BY id ASC LIMIT ?`)
      .all(...params, fetchLimit);

    if (!paginated) {
      return res.json(rows.map(formatCustomerForSync));
    }
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map(formatCustomerForSync);
    const last = items[items.length - 1];
    return res.json({
      items,
      hasMore,
      nextCursor: last ? { lastId: last.id } : null,
    });
  } catch (err) {
    sendInternalError(res, err, 'GET /customers');
  }
});

function openingDebtLockDateGuard(req, res, next) {
  const hasOpeningDebt = Number(req.body?.debt) > 0 || Number(req.body?.currentDebtCents) > 0;
  if (!hasOpeningDebt) return next();
  return lockDateGuard(req, res, next);
}

// ==========================================
// POST /api/customers
// ==========================================
router.post(
  '/customers',
  requireRole('admin', 'manager', 'cashier'),
  validateCustomer,
  openingDebtLockDateGuard,
  (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req);
    try {
      const c = req.body;
      const actorRole =
        typeof req.user?.role === 'string'
          ? req.user.role.trim().toLowerCase()
          : String(req.user?.role?.name || '')
              .trim()
              .toLowerCase();
      if (actorRole === 'cashier') {
        const hasOpeningBalance =
          Number(c.debt || 0) !== 0 ||
          Number(c.currentDebtCents || 0) !== 0 ||
          Number(c.creditBalance || 0) !== 0 ||
          Number(c.creditBalanceCents || 0) !== 0;
        if (hasOpeningBalance) {
          return res.status(403).json({
            success: false,
            code: 'OPENING_BALANCE_FORBIDDEN_FOR_CASHIER',
            error: 'لا يملك الكاشير صلاحية إدخال رصيد دين أو رصيد افتتاحي عند إنشاء زبون جديد',
          });
        }
      }
      const rejected = rejectNonWholeDinars(res, {
        creditLimit: c.creditLimit,
        debt: c.debt,
        lifetimeValue: c.lifetimeValue,
      });
      if (rejected) return;
      if (idempotencyKey) {
        const seen = idem.findOp(idempotencyKey);
        if (seen)
          return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
      }

      let formattedCust;
      let idMap = {};
      let openingDoc = null;
      db.transaction(() => {
        const openingDebtDzd = Number(c.debt) || 0;
        const openingDebtCents = toCents(openingDebtDzd);
        const creditLimitDzd =
          c.creditLimit !== undefined && c.creditLimit !== null ? Number(c.creditLimit) : 10000;
        const creditLimitCents =
          c.creditLimitCents !== undefined && c.creditLimitCents !== null
            ? Number(c.creditLimitCents)
            : toCents(creditLimitDzd);
        const info = db
          .prepare(
            `
        INSERT INTO customers (
          name, phone, category, creditLimit, creditLimitCents, currentDebt, currentDebtCents, loyaltyPoints, lifetimeValue, blacklist, address, note, nif, nis, rc, art
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
          )
          .run(
            c.name,
            c.phone || '',
            c.category || 'عادي',
            creditLimitDzd,
            creditLimitCents,
            openingDebtDzd,
            openingDebtCents,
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
        if (openingDebtCents > 0) {
          openingDoc = recordCustomerOpeningBalance(db, {
            customerId: newCustId,
            customerName: c.name,
            openingDebtCents,
            actorId: req.user?.id ?? null,
          });
        }
        const newCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(newCustId);
        formattedCust = formatCustomerForSync(newCust);

        if (
          c.id &&
          typeof c.id === 'string' &&
          (c.id.startsWith('tmp_') ||
            c.id.startsWith('TMP-') ||
            c.id.startsWith('cust-offline-') ||
            c.id.includes('tmp_'))
        ) {
          idMap[c.id] = newCustId;
        }
        if (idempotencyKey) {
          idem.recordOp(idempotencyKey, JSON.stringify({ customer: formattedCust, idMap }));
        }
      })();

      emitCustomersDelta(io, [formattedCust]);
      if (openingDoc?.docId) {
        emitDocumentsDelta(io, db, [openingDoc.docId]);
        emitLedgerDelta(io, db, openingDoc.docId);
      }
      res.json({ success: true, customer: formattedCust, idMap });
    } catch (error) {
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        if (idempotencyKey) {
          const again = idem.findOp(idempotencyKey);
          if (again)
            return res.json({
              success: true,
              duplicate: true,
              ...JSON.parse(again.result_payload),
            });
        }
      }
      sendInternalError(res, error, 'POST /customers');
    }
  }
);

// GET /api/customers/:id
router.get('/customers/:id', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    res.json({ success: true, customer });
  } catch (error) {
    sendInternalError(res, error, 'GET /customers/:id', { includeSuccessFalse: true });
  }
});

// PUT /api/customers/:id
router.put(
  '/customers/:id',
  requireRole('admin', 'manager'),
  validateCustomerUpdate,
  (req, res) => {
    try {
      const { id } = req.params;
      const c = req.body;
      const rejected = rejectNonWholeDinars(res, {
        creditLimit: c.creditLimit,
      });
      if (rejected) return;

      let formattedCust;
      let isArchived = false;

      db.transaction(() => {
        const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
        if (!existing) {
          const err = new Error('Customer not found');
          err.code = 'NOT_FOUND';
          throw err;
        }

        if (existing.status === 'archived' && c.status !== 'active') {
          const err = new Error('لا يمكن تعديل زبون مؤرشف');
          err.code = 'CUSTOMER_ARCHIVED';
          throw err;
        }

        if (c.status === 'archived' && existing.status !== 'archived') {
          const hasDebt =
            (existing.currentDebtCents && existing.currentDebtCents > 0) ||
            (existing.debt && existing.debt > 0);
          const hasCredit = existing.creditBalanceCents && existing.creditBalanceCents > 0;
          if (hasDebt || hasCredit) {
            const err = new Error(
              'لا يمكن أرشفة الزبون لوجود رصيد مالي قائم (ديون أو رصيد دائن). يرجى تسوية الحساب أولاً.'
            );
            err.code = 'CUSTOMER_HAS_BALANCE';
            throw err;
          }
        }

        const creditLimitVal =
          c.creditLimit !== undefined && c.creditLimit !== null
            ? Number(c.creditLimit)
            : (existing.creditLimit ?? 10000);
        const creditLimitCents =
          c.creditLimitCents !== undefined && c.creditLimitCents !== null
            ? Number(c.creditLimitCents)
            : toCents(creditLimitVal);

        // loyaltyPoints are audit-controlled via loyalty_ledger and cannot be overwritten via PUT
        db.prepare(
          `
          UPDATE customers SET
            name = ?, phone = ?, category = ?, creditLimit = ?, creditLimitCents = ?,
            blacklist = ?, address = ?, note = ?, nif = ?, nis = ?, rc = ?, art = ?,
            status = COALESCE(?, status)
          WHERE id = ?
        `
        ).run(
          c.name !== undefined ? c.name : existing.name,
          c.phone !== undefined ? c.phone : existing.phone,
          c.category !== undefined ? c.category : existing.category,
          creditLimitVal,
          creditLimitCents,
          c.blacklist !== undefined ? (c.blacklist ? 1 : 0) : existing.blacklist,
          c.address !== undefined ? c.address : existing.address,
          c.note !== undefined ? c.note : existing.note,
          c.nif !== undefined ? c.nif : existing.nif,
          c.nis !== undefined ? c.nis : existing.nis,
          c.rc !== undefined ? c.rc : existing.rc,
          c.art !== undefined ? c.art : existing.art,
          c.status !== undefined ? c.status : null,
          id
        );
        const updatedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
        formattedCust = formatCustomerForSync(updatedCust);
        isArchived = updatedCust?.status === 'archived';
      })();

      if (isArchived) {
        emitCustomerDeleted(io, id);
      } else {
        emitCustomersDelta(io, [formattedCust]);
      }
      res.json({ success: true, customer: formattedCust });
    } catch (error) {
      if (error.code === 'NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'Customer not found' });
      }
      if (error.code === 'CUSTOMER_ARCHIVED' || error.code === 'CUSTOMER_HAS_BALANCE') {
        return res.status(400).json({ success: false, error: error.message, code: error.code });
      }
      sendInternalError(res, error, 'PUT /customers/:id');
    }
  }
);

// DELETE /api/customers/:id
router.delete('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    let hasHistory = false;

    db.transaction(() => {
      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      if (!customer) {
        const err = new Error('الزبون غير موجود');
        err.code = 'NOT_FOUND';
        throw err;
      }

      const hasDebt =
        (customer.currentDebtCents && customer.currentDebtCents > 0) ||
        (customer.debt && customer.debt > 0);
      const hasCredit = customer.creditBalanceCents && customer.creditBalanceCents > 0;
      if (hasDebt || hasCredit) {
        const err = new Error(
          'لا يمكن حذف الزبون لوجود رصيد مالي قائم (ديون أو رصيد دائن). يرجى تسوية الحساب أولاً.'
        );
        err.code = 'CUSTOMER_HAS_BALANCE';
        throw err;
      }

      hasHistory = !!db
        .prepare(
          `SELECT 1 FROM documents 
           WHERE json_valid(metadata) = 1
             AND (json_extract(metadata, '$.customerId') = ? 
              OR json_extract(metadata, '$.customerId') = CAST(? AS TEXT)) 
           LIMIT 1`
        )
        .get(id, id);

      if (hasHistory) {
        db.prepare("UPDATE customers SET status = 'archived' WHERE id = ?").run(id);
      } else {
        db.prepare('DELETE FROM customers WHERE id = ?').run(id);
      }
    })();

    emitCustomerDeleted(io, id);
    res.json({ success: true, archived: hasHistory });
  } catch (error) {
    if (error.code === 'NOT_FOUND') {
      return res.status(404).json({ error: error.message });
    }
    if (error.code === 'CUSTOMER_HAS_BALANCE') {
      return res.status(400).json({ error: error.message, code: error.code });
    }
    sendInternalError(res, error, 'DELETE /customers/:id');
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
    const { amount, amountCents, paymentMethod: rawPaymentMethod } = req.body;
    const idempotencyKey = extractIdempotencyKey(req);
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const methodNorm = String(rawPaymentMethod || 'cash')
      .trim()
      .toLowerCase();
    const debitAccountByMethod = {
      cash: 'Cash',
      safe: 'Safe',
      bank: 'Bank',
      baridimob: 'Bank',
      card: 'Bank',
    };
    const debitAccount = debitAccountByMethod[methodNorm];
    if (!debitAccount) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PAYMENT_METHOD',
        error: 'طريقة الدفع غير صالحة (المسموح: cash, safe, bank, baridimob, card)',
      });
    }

    let paymentAmountCents = amountCents;
    if (paymentAmountCents == null && typeof amount === 'number' && amount > 0) {
      paymentAmountCents = Math.round(amount * 100);
    }

    if (
      typeof paymentAmountCents !== 'number' ||
      !Number.isInteger(paymentAmountCents) ||
      paymentAmountCents <= 0
    ) {
      return res.status(400).json({ error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount,
      amountCents: paymentAmountCents / 100,
    });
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
        if (!customer) {
          const err = new Error('Customer not found');
          err.code = 'CUSTOMER_NOT_FOUND';
          throw err;
        }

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
        const nowStr = getNowAlgiersStamp();
        const details = {
          source: 'Server-Authoritative Payment',
          amountCents: paymentAmountCents,
          amount: fromCents(paymentAmountCents),
          paymentMethod: methodNorm,
          debitAccount,
        };

        const paymentMetadata = {
          customerId: Number(id),
          ...(rawPaymentMethod != null ? { paymentMethod: methodNorm } : {}),
        };
        if (debitAccount === 'Cash') {
          const shift =
            req && req.user
              ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                  db
                ).findOpenShiftForCashier(req.user.id)
              : undefined;
          if (shift) paymentMetadata.shiftId = shift.id;
        }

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

        const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
        const verifiedPayActorId =
          candidateActorId !== null &&
          candidateActorId !== undefined &&
          db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateActorId)
            ? candidateActorId
            : null;
        const { hasColumn } = require('../services/inventoryAdjustmentLedger');
        if (hasColumn(db, 'documents', 'cashier_user_id')) {
          db.prepare(
            'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          ).run(
            docId,
            'payment',
            nowStr,
            fromCents(paymentAmountCents),
            paymentAmountCents,
            'posted',
            JSON.stringify(details),
            JSON.stringify(paymentMetadata),
            verifiedPayActorId
          );
        } else {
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
        }

        const entries =
          debitAccount === 'Safe'
            ? [
                {
                  date: nowStr,
                  account: 'Safe',
                  debit: paymentAmountCents,
                  credit: 0,
                  description: 'دفع دين إلى الخزنة',
                  documentRef: docId,
                },
                {
                  date: nowStr,
                  account: 'AccountsReceivable',
                  debit: 0,
                  credit: paymentAmountCents,
                  description: 'سداد دين',
                  documentRef: docId,
                },
              ]
            : checkoutLogic.buildLedgerEntries({
                now: Date.now(),
                newDocId: docId,
                isDebtSettlement: true,
                advancePayment: debitAccount === 'Cash' ? paymentAmountCents : 0,
                cardAmount: debitAccount === 'Bank' ? paymentAmountCents : 0,
              });

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        const payUuid = docId.replace('DOC-PAY-', '');
        entries.forEach((e, idx) =>
          insertLedger.run(
            `LED-PAY-${payUuid}-${idx + 1}`,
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

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'CUSTOMER_PAYMENT',
          entityType: 'document',
          entityId: docId,
          ip: req.ip,
          details: {
            customerId: Number(id),
            amount: fromCents(paymentAmountCents),
            debitAccount,
            paymentMethod: methodNorm,
          },
        });

        idem.record(idempotencyKey, docId);
      })();
      const updatedCustomerRow = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      const savedDocRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(resultDoc.id);
      if (updatedCustomerRow) emitCustomersDelta(io, [updatedCustomerRow]);
      if (savedDocRow) emitDocumentsDelta(io, [savedDocRow]);
      emitLedgerDelta(io, db, resultDoc.id);
      res.json({ success: true, document: resultDoc });
    } catch (error) {
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = idem.find(idempotencyKey);
        if (again) return respondDuplicate(again.document_id);
      }
      if (error.code === 'CUSTOMER_NOT_FOUND' || error.message === 'Customer not found') {
        return res.status(404).json({ error: 'Customer not found', code: 'CUSTOMER_NOT_FOUND' });
      }
      sendInternalError(res, error, 'POST /customers/:id/payment');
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
      WHERE json_valid(d.metadata) = 1
        AND (json_extract(d.metadata, '$.customerId') = ? OR json_extract(d.metadata, '$.customerId') = CAST(? AS TEXT))
        AND (d.status IS NULL OR d.status NOT IN ('cancelled', 'ملغاة'))
        AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
        AND l.id NOT LIKE 'LED-CANCEL-%'
      ORDER BY l.date ASC
    `;

    const rows = db.prepare(query).all(Number(id), id);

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
          docType: row.docType,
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
    sendInternalError(res, error, 'GET /customers/:id/ledger');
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
      WHERE json_valid(d.metadata) = 1
        AND (json_extract(d.metadata, '$.customerId') = ? OR json_extract(d.metadata, '$.customerId') = CAST(? AS TEXT))
        AND (d.status IS NULL OR d.status NOT IN ('cancelled', 'ملغاة'))
        AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
        AND l.id NOT LIKE 'LED-CANCEL-%'
    `;
    const rows = db.prepare(query).all(Number(id), id);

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
    sendInternalError(res, error, 'GET /customers/:id/reconcile');
  }
});

module.exports = { router };
