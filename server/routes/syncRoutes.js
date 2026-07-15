const { requireRole } = require('../middleware/auth');
const { extractRouteBoilerplate } = require('../utils/routeBoilerplate');
module.exports = function createRouter(dbCtx) {
  const { db, router } = extractRouteBoilerplate(dbCtx);

  // GET /api/sync/products?since=<ISO or empty>&limit=500
  router.get('/sync/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
    try {
      const since = (req.query.since || '').toString();
      const limit = Math.min(Number(req.query.limit) || 500, 2000);
      const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
      let rows;

      if (since) {
        rows = db
          .prepare('SELECT * FROM products WHERE updated_at > ? ORDER BY updated_at ASC LIMIT ?')
          .all(since, limit);
      } else {
        rows = db.prepare('SELECT * FROM products ORDER BY updated_at ASC LIMIT ?').all(limit);
      }

      res.json({ serverTime, count: rows.length, products: rows });
    } catch (e) {
      console.error('[sync/products]', e);
      res.status(500).json({ error: 'sync failed' });
    }
  });

  return router;
};
