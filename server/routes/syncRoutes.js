const express = require('express');
const { db } = require('../db');
const { requireRole, requireAuth } = require('../middleware/auth');
const router = express.Router();

// GET /api/sync/products?since=<ISO or empty>&limit=500&last_id=0
router.get('/sync/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = Number(req.query.last_id || req.query.lastId) || 0;
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      if (lastId > 0) {
        rows = db
          .prepare(
            'SELECT * FROM products WHERE (updated_at > ?) OR (updated_at = ? AND id > ?) ORDER BY updated_at ASC, id ASC LIMIT ?'
          )
          .all(since, since, lastId, limit);
      } else {
        rows = db
          .prepare(
            'SELECT * FROM products WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?'
          )
          .all(since, limit);
      }
    } else {
      rows = db
        .prepare('SELECT * FROM products ORDER BY updated_at ASC, id ASC LIMIT ?')
        .all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? lastItem.updated_at : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      products: rows,
    });
  } catch (e) {
    console.error('[sync/products]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/suppliers?since=<ISO or empty>&limit=500&last_id=...
router.get('/sync/suppliers', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = (req.query.last_id || req.query.lastId || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      if (lastId) {
        rows = db
          .prepare(
            'SELECT * FROM suppliers WHERE (updated_at > ?) OR (updated_at = ? AND id > ?) ORDER BY updated_at ASC, id ASC LIMIT ?'
          )
          .all(since, since, lastId, limit);
      } else {
        rows = db
          .prepare(
            'SELECT * FROM suppliers WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?'
          )
          .all(since, limit);
      }
    } else {
      rows = db
        .prepare('SELECT * FROM suppliers ORDER BY updated_at ASC, id ASC LIMIT ?')
        .all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? lastItem.updated_at : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      suppliers: rows,
    });
  } catch (e) {
    console.error('[sync/suppliers]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/documents?since=<ISO or empty>&limit=500
router.get('/sync/documents', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = db
        .prepare(
          `SELECT * FROM documents
           WHERE date > ? OR cancelledAt > ?
           ORDER BY COALESCE(cancelledAt, date) ASC
           LIMIT ?`
        )
        .all(since, since, limit);
    } else {
      rows = db.prepare('SELECT * FROM documents ORDER BY date ASC LIMIT ?').all(limit);
    }

    res.json({ serverTime, count: rows.length, documents: rows });
  } catch (e) {
    console.error('[sync/documents]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

module.exports = router;
