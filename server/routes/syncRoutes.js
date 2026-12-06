const express = require('express');
const { db } = require('../db');
const { requireRole, requireAuth } = require('../middleware/auth');
const { formatCustomerForSync, formatDocumentForSync } = require('../services/realtimeDelta');
const router = express.Router();

function resolveLimit(raw, def = 500, max = 2000) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

// GET /api/sync/products?since=<ISO or empty>&limit=500&last_id=0
router.get('/sync/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = Number(req.query.last_id || req.query.lastId) || 0;
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      if (lastId > 0) {
        rows = db
          .prepare(
            "SELECT * FROM products WHERE (COALESCE(updated_at, '') > ?) OR (COALESCE(updated_at, '') = ? AND id > ?) ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, since, lastId, limit);
      } else {
        rows = db
          .prepare(
            "SELECT * FROM products WHERE COALESCE(updated_at, '') > ? ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, limit);
      }
    } else {
      rows = db
        .prepare("SELECT * FROM products ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?")
        .all(limit);
    }

    const activeProducts = rows.filter(r => r.status !== 'deleted');
    const deletedIds = rows.filter(r => r.status === 'deleted').map(r => r.id);

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? String(lastItem.updated_at ?? '') : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      products: activeProducts,
      deletedIds,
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
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      if (lastId) {
        rows = db
          .prepare(
            "SELECT * FROM suppliers WHERE (COALESCE(updated_at, '') > ?) OR (COALESCE(updated_at, '') = ? AND id > ?) ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, since, lastId, limit);
      } else {
        rows = db
          .prepare(
            "SELECT * FROM suppliers WHERE COALESCE(updated_at, '') > ? ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, limit);
      }
    } else {
      rows = db
        .prepare("SELECT * FROM suppliers ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?")
        .all(limit);
    }

    const isDeletedSupplier = r =>
      r.isArchived === 1 || r.status === 'archived' || r.status === 'deleted';
    const activeSuppliers = rows.filter(r => !isDeletedSupplier(r));
    const deletedIds = rows.filter(isDeletedSupplier).map(r => r.id);

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? String(lastItem.updated_at ?? '') : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      suppliers: activeSuppliers,
      deletedIds,
    });
  } catch (e) {
    console.error('[sync/suppliers]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/customers?since=<ISO or empty>&limit=500&last_id=0
router.get('/sync/customers', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = Number(req.query.last_id || req.query.lastId) || 0;
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      if (lastId > 0) {
        rows = db
          .prepare(
            "SELECT * FROM customers WHERE (COALESCE(updated_at, '') > ?) OR (COALESCE(updated_at, '') = ? AND id > ?) ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, since, lastId, limit);
      } else {
        rows = db
          .prepare(
            "SELECT * FROM customers WHERE COALESCE(updated_at, '') > ? ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
          )
          .all(since, limit);
      }
    } else {
      rows = db
        .prepare("SELECT * FROM customers ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?")
        .all(limit);
    }

    const isDeletedCustomer = r => r.status === 'archived' || r.status === 'deleted';
    const activeCustomers = rows.filter(r => !isDeletedCustomer(r)).map(formatCustomerForSync);
    const deletedIds = rows.filter(isDeletedCustomer).map(r => r.id);

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? String(lastItem.updated_at ?? '') : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      customers: activeCustomers,
      deletedIds,
    });
  } catch (e) {
    console.error('[sync/customers]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/documents?since=<ISO or empty>&limit=500&last_id=...
router.get('/sync/documents', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const sinceClean =
      since.includes('T') && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(since)
        ? since.slice(0, 19).replace('T', ' ')
        : since;
    const lastId = (req.query.last_id || req.query.lastId || '').toString();
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    const excludeCartFilter = "(type IS NULL OR type NOT IN ('parked_sale', 'suspended_sale'))";
    let rows;

    if (since) {
      if (lastId) {
        // Keep bare indexed columns so SQLite always uses idx_documents_updated_id (O(log N))
        rows = db
          .prepare(
            `SELECT * FROM documents
             WHERE ${excludeCartFilter}
               AND ((updated_at > ?) OR (updated_at = ? AND id > ?))
             ORDER BY updated_at ASC, id ASC
             LIMIT ?`
          )
          .all(sinceClean, sinceClean, lastId, limit);
      } else {
        rows = db
          .prepare(
            `SELECT * FROM documents
             WHERE ${excludeCartFilter}
               AND updated_at > ?
             ORDER BY updated_at ASC, id ASC
             LIMIT ?`
          )
          .all(sinceClean, limit);
      }

      // Fast partial-index fallback for any legacy row lacking updated_at
      if (rows.length < limit) {
        const remaining = limit - rows.length;
        const nullRows = db
          .prepare(
            `SELECT * FROM documents
             WHERE ${excludeCartFilter}
               AND updated_at IS NULL
               AND (date > ? OR cancelledAt > ?)
             ORDER BY id ASC
             LIMIT ?`
          )
          .all(since, since, remaining);
        if (nullRows.length > 0) {
          const seenIds = new Set(rows.map(r => r.id));
          for (const nr of nullRows) {
            if (!seenIds.has(nr.id)) rows.push(nr);
          }
        }
      }
    } else {
      rows = db
        .prepare(
          `SELECT * FROM documents
           WHERE ${excludeCartFilter}
           ORDER BY updated_at ASC, id ASC
           LIMIT ?`
        )
        .all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem
      ? lastItem.updated_at || lastItem.cancelledAt || lastItem.date || since
      : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      documents: rows.map(formatDocumentForSync),
    });
  } catch (e) {
    console.error('[sync/documents]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/ledger?since=<ISO or empty>&limit=500&last_id=...
router.get('/sync/ledger', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const since = (req.query.since || '').toString().trim();
    const lastId = (req.query.last_id || req.query.lastId || '').toString();
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      const sinceDay = since.slice(0, 10);
      if (lastId) {
        rows = db
          .prepare(
            `SELECT * FROM ledger
             WHERE (date > ?)
                OR (date = ? AND id > ?)
                OR (length(date) = 10 AND date >= ? AND id > ?)
             ORDER BY date ASC, id ASC
             LIMIT ?`
          )
          .all(since, since, lastId, sinceDay, lastId, limit);
      } else {
        rows = db
          .prepare(
            `SELECT * FROM ledger
             WHERE date > ?
                OR (length(date) = 10 AND date >= ?)
             ORDER BY date ASC, id ASC
             LIMIT ?`
          )
          .all(since, sinceDay, limit);
      }
    } else {
      rows = db.prepare('SELECT * FROM ledger ORDER BY date ASC, id ASC LIMIT ?').all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const nextSince = lastItem ? lastItem.date : since;
    const nextLastId = lastItem ? lastItem.id : lastId;
    const hasMore = rows.length === limit;

    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: { since: nextSince, lastId: nextLastId },
      ledger: rows,
    });
  } catch (e) {
    console.error('[sync/ledger]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/purchase-orders?since=<ISO or empty>&limit=500&last_id=...
router.get('/sync/purchase-orders', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = (req.query.last_id || req.query.lastId || '').toString();
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = lastId
        ? db
            .prepare(
              "SELECT * FROM purchase_orders WHERE (COALESCE(updated_at, '') > ?) OR (COALESCE(updated_at, '') = ? AND id > ?) ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
            )
            .all(since, since, lastId, limit)
        : db
            .prepare(
              "SELECT * FROM purchase_orders WHERE COALESCE(updated_at, '') > ? ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
            )
            .all(since, limit);
    } else {
      rows = db
        .prepare(
          "SELECT * FROM purchase_orders ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
        )
        .all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const hasMore = rows.length === limit;
    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: {
        since: lastItem ? String(lastItem.updated_at ?? '') : since,
        lastId: lastItem ? lastItem.id : lastId,
      },
      purchaseOrders: rows,
    });
  } catch (e) {
    console.error('[sync/purchase-orders]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/supplier-invoices?since=<ISO or empty>&limit=500&last_id=...
router.get('/sync/supplier-invoices', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const lastId = (req.query.last_id || req.query.lastId || '').toString();
    const limit = resolveLimit(req.query.limit, 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = lastId
        ? db
            .prepare(
              "SELECT * FROM supplier_invoices WHERE (COALESCE(updated_at, '') > ?) OR (COALESCE(updated_at, '') = ? AND id > ?) ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
            )
            .all(since, since, lastId, limit)
        : db
            .prepare(
              "SELECT * FROM supplier_invoices WHERE COALESCE(updated_at, '') > ? ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
            )
            .all(since, limit);
    } else {
      rows = db
        .prepare(
          "SELECT * FROM supplier_invoices ORDER BY COALESCE(updated_at, '') ASC, id ASC LIMIT ?"
        )
        .all(limit);
    }

    const lastItem = rows[rows.length - 1];
    const hasMore = rows.length === limit;
    res.json({
      serverTime,
      count: rows.length,
      hasMore,
      nextCursor: {
        since: lastItem ? String(lastItem.updated_at ?? '') : since,
        lastId: lastItem ? lastItem.id : lastId,
      },
      supplierInvoices: rows,
    });
  } catch (e) {
    console.error('[sync/supplier-invoices]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

module.exports = router;
