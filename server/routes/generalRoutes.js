const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');
const { io } = require('./ioShim');
const { idem } = require('../services/idempotencyService');
const { extractIdempotencyKey } = require('../idempotency');
const { toCents, addCents } = require('../money');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  formatDocumentForSync,
} = require('../services/realtimeDelta');

function resolveSafeLimit(raw, defaultLimit, maxLimit = 5000) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return defaultLimit;
  return Math.min(Math.floor(n), maxLimit);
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
      clauses.push('account = ?');
      params.push(account);
    }
    if (from) {
      clauses.push('date >= ?');
      params.push(from);
    }
    if (to) {
      clauses.push('date <= ?');
      params.push(to.length === 10 ? `${to} 23:59:59` : to);
    }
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
    const fetchLimit = paginated ? limit + 1 : limit;
    const rows = db
      .prepare(`SELECT * FROM ledger ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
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
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/documents/:id
// ==========================================
router.get('/documents/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(String(req.params.id));
    if (!doc) return res.status(404).json({ success: false, error: 'المستند غير موجود' });
    return res.json(formatDocumentForSync(doc));
  } catch (err) {
    return res.status(500).json({ error: err.message });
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
      clauses.push("(type IS NULL OR type NOT IN ('parked_sale', 'suspended_sale'))");
    }
    if (type && type !== 'all') {
      clauses.push('type = ?');
      params.push(type);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }
    if (from) {
      clauses.push('date >= ?');
      params.push(from);
    }
    if (to) {
      clauses.push('date <= ?');
      params.push(to.length === 10 ? `${to} 23:59:59` : to);
    }
    if (search) {
      clauses.push('(id LIKE ? OR details LIKE ? OR metadata LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }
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
    const fetchLimit = paginated ? limit + 1 : limit;
    const rows = db
      .prepare(`SELECT * FROM documents ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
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
    res.status(500).json({ error: err.message });
  }
});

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
      savedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(newDoc.id);
    })();

    emitDocumentsDelta(io, savedDoc ? [savedDoc] : []);
    emitLedgerDelta(io, db, newDoc.id);

    res.json({ success: true, documentId: newDoc.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router };
