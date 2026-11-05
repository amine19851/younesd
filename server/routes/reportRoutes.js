const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { readMoneyCents, fromCents, readJsonMoneyCents, mulCents } = require('../money');
const { calculateProfit, getTodayAlgiers, getAlgiersDate } = require('../services/profitService');

function getRange(req) {
  const today = getTodayAlgiers();
  return { from: String(req.query.from || today), to: String(req.query.to || today) };
}

// Real revenue/COGS/profit from sale line costs, net of returns.
router.get('/reports/summary', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const summary = calculateProfit({ from, to, db });
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/low-stock', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice,
             (COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) AS totalStock
      FROM products
      WHERE (COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) <= CASE
        WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock
        ELSE 10
      END
      ORDER BY totalStock ASC
    `
      )
      .all();
    res.json({ count: rows.length, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare('SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products')
      .all();
    let totalValueCents = 0,
      totalQty = 0;
    const byCategoryCents = {};
    for (const p of products) {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const valCents = qty * readMoneyCents(p, 'buyPriceCents', 'buyPrice');
      totalValueCents += valCents;
      totalQty += qty;
      const c = p.category || 'غير مصنف';
      byCategoryCents[c] = byCategoryCents[c] || { qty: 0, valueCents: 0 };
      byCategoryCents[c].qty += qty;
      byCategoryCents[c].valueCents += valCents;
    }
    const byCategory = {};
    for (const [c, v] of Object.entries(byCategoryCents)) {
      byCategory[c] = { qty: v.qty, value: fromCents(v.valueCents) };
    }
    res.json({
      totalValue: fromCents(totalValueCents),
      totalQty,
      categoryCount: Object.keys(byCategory).length,
      byCategory,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/movements', requireRole('admin', 'manager'), (req, res) => {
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

    // Top 10 products aggregated over the WHOLE selected range
    const aggregatedProducts = db
      .prepare(
        `
      SELECT sl.product_id, p.name AS productName,
             SUM(sl.qty_change) AS qty_change,
             SUM(ABS(sl.qty_change)) AS total_movement
      FROM stock_ledger sl
      JOIN products p ON p.id = sl.product_id
      WHERE date(sl.posting_date) BETWEEN ? AND ?
      GROUP BY sl.product_id, p.name
      ORDER BY total_movement DESC
      LIMIT 10
    `
      )
      .all(from, to);

    res.json({
      from,
      to,
      totalIn,
      totalOut,
      count: rows.length,
      movements: rows,
      aggregatedProducts,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/top-products', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    let fromDate = from ? getAlgiersDate(from) || from : getTodayAlgiers();
    let toDate = to ? getAlgiersDate(to) || to : getTodayAlgiers();

    // Preserve baseline contract: if range is reversed or invalid, return empty list without throwing 500
    if (fromDate > toDate) {
      return res.json({ from, to, items: [], corruptedDataCount: 0 });
    }

    const prevDate = new Date(`${fromDate}T00:00:00Z`);
    const nextDate = new Date(`${toDate}T00:00:00Z`);
    if (isNaN(prevDate.getTime()) || isNaN(nextDate.getTime())) {
      return res.json({ from, to, items: [], corruptedDataCount: 0 });
    }

    prevDate.setUTCDate(prevDate.getUTCDate() - 1);
    const candidateFrom = prevDate.toISOString().split('T')[0];
    nextDate.setUTCDate(nextDate.getUTCDate() + 2);
    const candidateTo = nextDate.toISOString().split('T')[0];

    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const sortBy = String(req.query.sortBy || req.query.sort || 'profit');
    const sales = db
      .prepare(
        "SELECT id, date, details FROM documents WHERE type='sale' AND (status IS NULL OR status != 'cancelled') AND date >= ? AND date < ?"
      )
      .all(candidateFrom, candidateTo);
    const map = {};
    let corruptedDataCount = 0;
    for (const row of sales) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in sale document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
      }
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
    const items = Object.values(map).map(item => ({
      ...item,
      revenue: fromCents(item.revenueCents),
      profit: fromCents(item.profitCents),
    }));

    // Sort toggle (quantity / revenue / profit) applied BEFORE truncating to top N (default = profit)
    if (sortBy === 'revenue') {
      items.sort((a, b) => b.revenueCents - a.revenueCents);
    } else if (sortBy === 'qty') {
      items.sort((a, b) => b.qty - a.qty);
    } else {
      // default: profit
      items.sort((a, b) => b.profitCents - a.profitCents);
    }

    const topItems = items.slice(0, limit);

    // Remove the cents fields from the API response to preserve shape
    topItems.forEach(i => {
      delete i.revenueCents;
      delete i.profitCents;
    });
    res.json({ from, to, items: topItems, corruptedDataCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo: () => {} };
