const express = require('express');
const { requireRole } = require('../middleware/auth');
const { readMoneyCents, fromCents, readJsonMoneyCents, mulCents } = require('../money');
module.exports = function createRouter(dbCtx) {
  const { db, recordStockLedgerEntry } = dbCtx;
  const idem = typeof getIdempotency !== 'undefined' ? getIdempotency(db) : null;
  const router = express.Router();

  function getRange(req) {
    const today = new Date().toISOString().split('T')[0];
    return { from: String(req.query.from || today), to: String(req.query.to || today) };
  }

  // Real revenue/COGS/profit from sale line costs, net of returns.
  router.get('/reports/summary', requireRole('admin'), (req, res) => {
    try {
      const { from, to } = getRange(req);
      const sales = db
        .prepare("SELECT details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
        .all(from, to);
      let revenueCents = 0,
        cogsCents = 0,
        salesCount = 0;
      for (const row of sales) {
        let d = {};
        try {
          d = JSON.parse(row.details || '{}');
        } catch {}
        const cart = Array.isArray(d) ? d : d.cart || [];
        if (cart.length) salesCount++;
        for (const it of cart) {
          const qty = Number(it.qty) || 0;
          const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
          const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
          revenueCents += mulCents(linePriceCents, qty);
          cogsCents += mulCents(lineCostCents, qty);
        }
      }
      const returns = db
        .prepare("SELECT details FROM documents WHERE type='return' AND date(date) BETWEEN ? AND ?")
        .all(from, to);
      let returnsTotalCents = 0;
      for (const row of returns) {
        let d = {};
        try {
          d = JSON.parse(row.details || '{}');
        } catch {}
        for (const it of d.items || []) {
          const lineRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
          const lineCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
          revenueCents -= lineRefundCents;
          cogsCents -= lineCogsCents;
          returnsTotalCents += lineRefundCents;
        }
      }
      const profitCents = revenueCents - cogsCents;
      const revenue = fromCents(revenueCents);
      const profit = fromCents(profitCents);
      res.json({
        from,
        to,
        revenue,
        cogs: fromCents(cogsCents),
        profit,
        margin: revenue > 0 ? profit / revenue : 0,
        salesCount,
        returnsTotal: fromCents(returnsTotalCents),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/reports/low-stock', requireRole('admin'), (req, res) => {
    try {
      const rows = db
        .prepare(
          `
      SELECT id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice,
             (shopStock + warehouseStock) AS totalStock
      FROM products
      WHERE (shopStock + warehouseStock) <= COALESCE(minStock, 10)
      ORDER BY totalStock ASC
    `
        )
        .all();
      res.json({ count: rows.length, items: rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/reports/valuation', requireRole('admin'), (req, res) => {
    try {
      const products = db
        .prepare(
          'SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
        )
        .all();
      let totalValue = 0,
        totalQty = 0;
      const byCategory = {};
      for (const p of products) {
        const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
        const valCents = qty * readMoneyCents(p, 'buyPriceCents', 'buyPrice');
        const val = fromCents(valCents);
        totalValue += val;
        totalQty += qty;
        const c = p.category || 'غير مصنف';
        byCategory[c] = byCategory[c] || { qty: 0, value: 0 };
        byCategory[c].qty += qty;
        byCategory[c].value += val;
      }
      res.json({ totalValue, totalQty, categoryCount: Object.keys(byCategory).length, byCategory });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/reports/movements', requireRole('admin'), (req, res) => {
    try {
      const { from, to } = getRange(req);
      const limit = Math.min(Number(req.query.limit) || 200, 1000);
      const rows = db
        .prepare(
          `
      SELECT sl.id, sl.product_id, p.name AS productName, p.barcode,
             sl.location, sl.qty_change, sl.valuation_rate, sl.posting_date,
             sl.voucher_type, sl.voucher_ref, sl.created_by
      FROM stock_ledger sl
      JOIN products p ON p.id = sl.product_id
      WHERE date(sl.posting_date) BETWEEN ? AND ?
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT ?
    `
        )
        .all(from, to, limit);
      let totalIn = 0,
        totalOut = 0;
      for (const r of rows) {
        if (r.qty_change >= 0) totalIn += r.qty_change;
        else totalOut += Math.abs(r.qty_change);
      }
      res.json({ from, to, totalIn, totalOut, count: rows.length, movements: rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/reports/top-products', requireRole('admin'), (req, res) => {
    try {
      const { from, to } = getRange(req);
      const limit = Math.min(Number(req.query.limit) || 10, 50);
      const sales = db
        .prepare("SELECT details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
        .all(from, to);
      const map = {};
      for (const row of sales) {
        let d = {};
        try {
          d = JSON.parse(row.details || '{}');
        } catch {}
        const cart = Array.isArray(d) ? d : d.cart || [];
        for (const it of cart) {
          const key = String(it.id != null ? it.id : it.name);
          map[key] = map[key] || {
            id: it.id,
            name: it.name,
            qty: 0,
            revenueCents: 0,
            profitCents: 0,
          };
          const qty = Number(it.qty) || 0;
          map[key].qty += qty;
          const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
          const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
          const revenueCents = mulCents(linePriceCents, qty);
          const cogsCents = mulCents(lineCostCents, qty);
          map[key].revenueCents += revenueCents;
          map[key].profitCents += revenueCents - cogsCents;
        }
      }
      const items = Object.values(map)
        .map(item => ({
          ...item,
          revenue: fromCents(item.revenueCents),
          profit: fromCents(item.profitCents),
        }))
        .sort((a, b) => b.qty - a.qty)
        .slice(0, limit);
      // Remove the cents fields from the API response to preserve shape
      items.forEach(i => {
        delete i.revenueCents;
        delete i.profitCents;
      });
      res.json({ from, to, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return { router, setIo: () => {} };
};
