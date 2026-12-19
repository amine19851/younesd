const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');
const { io } = require('./ioShim');
const { idem } = require('../services/idempotencyService');
const { extractIdempotencyKey } = require('../idempotency');
const { toCents, addCents, fromCents } = require('../money');
const { appendFromActor } = require('../services/auditLog.service');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  formatDocumentForSync,
} = require('../services/realtimeDelta');
const { getAlgiersDate } = require('../services/profitService');
const { sendInternalError } = require('../utils/sendInternalError');

function resolveSafeLimit(raw, defaultLimit, maxLimit = 5000) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return defaultLimit;
  return Math.min(Math.floor(n), maxLimit);
}

function shiftIsoDay(ymd, deltaDays) {
  const parts = String(ymd || '')
    .split('-')
    .map(Number);
  if (parts.length !== 3 || parts.some(p => !Number.isFinite(p))) return null;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays, 12, 0, 0));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function appendAlgiersDateBounds(clauses, params, fromRaw, toRaw, dateColumn = 'date') {
  const fromYmd = fromRaw ? getAlgiersDate(fromRaw) || String(fromRaw).slice(0, 10) : '';
  const toYmd = toRaw ? getAlgiersDate(toRaw) || String(toRaw).slice(0, 10) : '';

  if (/^\d{4}-\d{2}-\d{2}$/.test(fromYmd)) {
    const wideStart = shiftIsoDay(fromYmd, -1) || fromYmd;
    clauses.push(`${dateColumn} >= ?`);
    params.push(wideStart);
  } else if (fromRaw) {
    clauses.push(`${dateColumn} >= ?`);
    params.push(fromRaw);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(toYmd)) {
    const wideEnd = shiftIsoDay(toYmd, 2) || `${toYmd} 23:59:59`;
    clauses.push(`${dateColumn} < ?`);
    params.push(wideEnd);
  } else if (toRaw) {
    clauses.push(`${dateColumn} <= ?`);
    params.push(toRaw);
  }

  return {
    fromYmd: /^\d{4}-\d{2}-\d{2}$/.test(fromYmd) ? fromYmd : '',
    toYmd: /^\d{4}-\d{2}-\d{2}$/.test(toYmd) ? toYmd : '',
  };
}

function filterRowsByAlgiersRange(rows, fromYmd, toYmd) {
  if (!fromYmd && !toYmd) return rows;
  return rows.filter(row => {
    const algiersYmd = getAlgiersDate(row.date);
    if (!algiersYmd) return false;
    if (fromYmd && algiersYmd < fromYmd) return false;
    if (toYmd && algiersYmd > toYmd) return false;
    return true;
  });
}

function resolveDocumentCashier(row) {
  if (!row || typeof row !== 'object') return row;
  let cashier = row.cashier_name || row.cashier || '';
  let approverName = row.approver_name || row.approverName || '';
  if (!cashier && row.details) {
    try {
      const d = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
      if (d && !Array.isArray(d)) {
        cashier = d.cashier || d.cashierName || '';
      }
    } catch {
      /* ignore */
    }
  }
  if ((!cashier || !approverName) && row.metadata) {
    try {
      const m = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
      if (m && !Array.isArray(m)) {
        if (!cashier) cashier = m.cashier || m.cashierName || '';
        if (!approverName) approverName = m.approvedByName || m.approverName || '';
      }
    } catch {
      /* ignore */
    }
  }
  const { cashier_name: _ignoredCashier, approver_name: _ignoredApprover, ...rest } = row;
  return {
    ...rest,
    ...(cashier ? { cashier: String(cashier) } : {}),
    ...(approverName ? { approverName: String(approverName) } : {}),
  };
}

// ==========================================
// GET /api/ledger
// ==========================================
router.get('/ledger', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (!tableExists) {
      return res.json(
        req.query.paginated === '1' ? { items: [], hasMore: false, nextCursor: null } : []
      );
    }

    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const limit = resolveSafeLimit(req.query.limit, paginated ? 200 : 500, 2000);
    const cursorDate = req.query.before || req.query.cursor || '';
    const cursorId = req.query.last_id || req.query.lastId || '';
    const account = (req.query.account || '').toString().trim();
    const from = (req.query.from || '').toString().trim();
    const to = (req.query.to || '').toString().trim();

    const clauses = [];
    const params = [];
    if (account) {
      clauses.push('LOWER(account) = LOWER(?)');
      params.push(account);
    }
    const { fromYmd, toYmd } = appendAlgiersDateBounds(clauses, params, from, to, 'date');
    if (cursorDate) {
      if (cursorId) {
        clauses.push('(date < ? OR (date = ? AND id < ?))');
        params.push(cursorDate, cursorDate, cursorId);
      } else {
        clauses.push('date < ?');
        params.push(cursorDate);
      }
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const hasAlgiersWindow = Boolean(fromYmd || toYmd);
    const fetchLimit = hasAlgiersWindow
      ? Math.min(limit + 300, 2500)
      : paginated
        ? limit + 1
        : limit;
    const rawRows = db
      .prepare(`SELECT * FROM ledger ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
      .all(...params, fetchLimit);
    const rows = filterRowsByAlgiersRange(rawRows, fromYmd, toYmd);

    if (!paginated) {
      return res.json(rows.slice(0, limit));
    }

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    return res.json({
      items,
      hasMore,
      nextCursor: last ? { before: last.date, lastId: last.id } : null,
    });
  } catch (err) {
    sendInternalError(res, err, 'generalRoutes');
  }
});

// ==========================================
// GET /api/documents/:id
// ==========================================
router.get('/documents/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    let doc;
    try {
      doc = db
        .prepare(
          `SELECT d.*,
                  COALESCE(NULLIF(TRIM(u.full_name), ''), u.username) AS cashier_name,
                  COALESCE(NULLIF(TRIM(au.full_name), ''), au.username) AS approver_name
           FROM documents d
           LEFT JOIN users u ON u.id = d.cashier_user_id
           LEFT JOIN users au ON au.id = d.approver_id
           WHERE d.id = ?`
        )
        .get(String(req.params.id));
    } catch {
      try {
        doc = db
          .prepare(
            `SELECT d.*, COALESCE(NULLIF(TRIM(u.full_name), ''), u.username) AS cashier_name
             FROM documents d
             LEFT JOIN users u ON u.id = d.cashier_user_id
             WHERE d.id = ?`
          )
          .get(String(req.params.id));
      } catch {
        doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(String(req.params.id));
      }
    }
    if (!doc) return res.status(404).json({ success: false, error: 'المستند غير موجود' });
    return res.json(formatDocumentForSync(resolveDocumentCashier(doc)));
  } catch (err) {
    return sendInternalError(res, err, 'GET /documents/:id');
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
    if (!tableExists) {
      return res.json(
        req.query.paginated === '1' ? { items: [], hasMore: false, nextCursor: null } : []
      );
    }

    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const limit = resolveSafeLimit(req.query.limit, paginated ? 100 : 2000, 5000);
    const cursorDate = req.query.before || req.query.cursor || '';
    const cursorId = req.query.last_id || req.query.lastId || '';
    const type = (req.query.type || '').toString().trim();
    const status = (req.query.status || '').toString().trim();
    const from = (req.query.from || '').toString().trim();
    const to = (req.query.to || '').toString().trim();
    const search = (req.query.search || '').toString().trim();

    const clauses = [];
    const params = [];

    if (req.query.excludeCarts === '1') {
      clauses.push("(d.type IS NULL OR d.type NOT IN ('parked_sale', 'suspended_sale'))");
    }
    if (type && type !== 'all') {
      clauses.push('d.type = ?');
      params.push(type);
    }
    if (status && status !== 'all') {
      clauses.push('d.status = ?');
      params.push(status);
    }
    const { fromYmd, toYmd } = appendAlgiersDateBounds(clauses, params, from, to, 'd.date');
    if (search) {
      clauses.push('(d.id LIKE ? OR d.details LIKE ? OR d.metadata LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (cursorDate) {
      if (cursorId) {
        clauses.push('(d.date < ? OR (d.date = ? AND d.id < ?))');
        params.push(cursorDate, cursorDate, cursorId);
      } else {
        clauses.push('d.date < ?');
        params.push(cursorDate);
      }
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const hasAlgiersWindow = Boolean(fromYmd || toYmd);
    const fetchLimit = hasAlgiersWindow
      ? Math.min(limit + 300, 5500)
      : paginated
        ? limit + 1
        : limit;

    let rawRows;
    try {
      rawRows = db
        .prepare(
          `SELECT d.*,
                  COALESCE(NULLIF(TRIM(u.full_name), ''), u.username) AS cashier_name,
                  COALESCE(NULLIF(TRIM(au.full_name), ''), au.username) AS approver_name
           FROM documents d
           LEFT JOIN users u ON u.id = d.cashier_user_id
           LEFT JOIN users au ON au.id = d.approver_id
           ${whereSql}
           ORDER BY d.date DESC, d.id DESC
           LIMIT ?`
        )
        .all(...params, fetchLimit);
    } catch {
      try {
        rawRows = db
          .prepare(
            `SELECT d.*, COALESCE(NULLIF(TRIM(u.full_name), ''), u.username) AS cashier_name
             FROM documents d
             LEFT JOIN users u ON u.id = d.cashier_user_id
             ${whereSql}
             ORDER BY d.date DESC, d.id DESC
             LIMIT ?`
          )
          .all(...params, fetchLimit);
      } catch {
        const plainWhereSql = whereSql.replace(/\bd\./g, '');
        rawRows = db
          .prepare(`SELECT * FROM documents ${plainWhereSql} ORDER BY date DESC, id DESC LIMIT ?`)
          .all(...params, fetchLimit);
      }
    }

    const rows = filterRowsByAlgiersRange(rawRows, fromYmd, toYmd).map(resolveDocumentCashier);

    if (!paginated) {
      return res.json(rows.slice(0, limit));
    }

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    return res.json({
      items,
      hasMore,
      nextCursor: last ? { before: last.date, lastId: last.id } : null,
    });
  } catch (err) {
    sendInternalError(res, err, 'generalRoutes');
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
    if (!tableExists) {
      return res.json(
        req.query.paginated === '1' ? { items: [], hasMore: false, nextCursor: null } : []
      );
    }

    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const limit = resolveSafeLimit(req.query.limit, paginated ? 200 : 2000, 5000);
    const cursorDate = req.query.before || req.query.cursor || '';
    const clauses = cursorDate ? ['date < ?'] : [];
    const params = cursorDate ? [cursorDate] : [];
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const fetchLimit = paginated ? limit + 1 : limit;

    const rows = db
      .prepare(`SELECT * FROM transactions ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
      .all(...params, fetchLimit);

    if (!paginated) {
      return res.json(rows);
    }
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    return res.json({
      items,
      hasMore,
      nextCursor: last ? { before: last.date, lastId: last.id } : null,
    });
  } catch (err) {
    sendInternalError(res, err, 'generalRoutes');
  }
});

const ALLOWED_DEPOSIT_ACCOUNTS = new Set([
  'cash',
  'safe',
  'bank',
  'capital',
  'owner_equity',
  'petty_cash',
]);

// ==========================================
// POST /api/documents/deposit
// ==========================================
router.post('/documents/deposit', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { newDoc, entries } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);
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

  if (totalDebitCents <= 0) {
    return res.status(400).json({
      error: 'قيمة الإيداع يجب أن تكون موجبة',
      code: 'INVALID_DEPOSIT_AMOUNT',
    });
  }

  for (const e of entries) {
    const acctNorm = String(e?.account || '')
      .trim()
      .toLowerCase();
    if (!acctNorm || !ALLOWED_DEPOSIT_ACCOUNTS.has(acctNorm)) {
      return res.status(400).json({
        error: 'حساب القيد غير مسموح به في عمليات الإيداع والتحويل المالي',
        code: 'INVALID_DEPOSIT_ACCOUNT',
        account: e?.account ?? null,
      });
    }
    const dCents = typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
    const cCents =
      typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
    if (dCents < 0 || cCents < 0 || (dCents === 0 && cCents === 0)) {
      return res.status(400).json({
        error: 'قيم القيود المحاسبية غير صالحة',
        code: 'INVALID_DEPOSIT_AMOUNT',
      });
    }
  }

  try {
    let savedDoc = null;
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

      try {
        db.prepare(
          `
          INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          docAmountCents,
          newDoc.status || 'مكتملة',
          typeof newDoc.details === 'string'
            ? newDoc.details
            : JSON.stringify(newDoc.details || ''),
          JSON.stringify(docMetaObj),
          idempotencyKey
        );
      } catch (docErr) {
        if (String(docErr?.code || '').startsWith('SQLITE_CONSTRAINT')) {
          const conflictErr = new Error('معرّف المستند المالي مستخدم مسبقاً');
          conflictErr.status = 409;
          conflictErr.code = 'DUPLICATE_DOCUMENT_ID';
          throw conflictErr;
        }
        throw docErr;
      }

      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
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

      appendFromActor(db, {
        actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
        action: 'TREASURY_DEPOSIT',
        entityType: 'document',
        entityId: newDoc.id,
        ip: req.ip,
        details: {
          type: newDoc.type || 'deposit',
          amount: fromCents(docAmountCents),
          accounts: entries.map(e => String(e.account)),
        },
      });

      idem.record(idempotencyKey, newDoc.id);
      idem.recordOp(idempotencyKey, JSON.stringify({ success: true, documentId: newDoc.id }));
      savedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(newDoc.id);
    })();

    emitDocumentsDelta(io, savedDoc ? [savedDoc] : []);
    emitLedgerDelta(io, db, newDoc.id);

    res.json({ success: true, documentId: newDoc.id });
  } catch (err) {
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({
        error: 'معرّف قيد اليومية أو المستند مستخدم مسبقاً',
        code: 'DUPLICATE_LEDGER_ENTRY_ID',
      });
    }
    sendInternalError(res, err, 'POST /documents/deposit');
  }
});

module.exports = { router };
