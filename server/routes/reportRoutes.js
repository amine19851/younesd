const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { readMoneyCents, fromCents, readJsonMoneyCents, mulCents } = require('../money');

function getRange(req) {
  const today = new Date().toISOString().split('T')[0];
  return { from: String(req.query.from || today), to: String(req.query.to || today) };
}

// Real revenue/COGS/profit from sale line costs, net of returns.
router.get('/reports/summary', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const sales = db
      .prepare(
        "SELECT id, details FROM documents WHERE type='sale' AND (status IS NULL OR status != 'cancelled') AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    let revenueCents = 0,
      cogsCents = 0,
      salesCount = 0,
      corruptedDataCount = 0;
    for (const row of sales) {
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
      .prepare(
        "SELECT id, details FROM documents WHERE type='return' AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    let returnsTotalCents = 0;
    for (const row of returns) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in return document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
      }
      for (const it of d.items || []) {
        const lineRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
        const lineCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
        revenueCents -= lineRefundCents;
        cogsCents -= lineCogsCents;
        returnsTotalCents += lineRefundCents;
      }
    }
    // Purchases from Supplier Invoices
    const purchases = db
      .prepare(
        "SELECT totalAmountCents FROM supplier_invoices WHERE status != 'cancelled' AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    let totalPurchasesCents = 0;
    for (const row of purchases) {
      totalPurchasesCents += row.totalAmountCents || 0;
    }

    const profitCents = revenueCents - cogsCents;
    const cashFlowCents = revenueCents - returnsTotalCents - totalPurchasesCents;
    const revenue = fromCents(revenueCents);
    const profit = fromCents(profitCents);
    const totalPurchases = fromCents(totalPurchasesCents);
    const cashFlow = fromCents(cashFlowCents);
    res.json({
      from,
      to,
      revenue,
      cogs: fromCents(cogsCents),
      profit,
      margin: revenue > 0 ? profit / revenue : 0,
      salesCount,
      returnsTotal: fromCents(returnsTotalCents),
      totalPurchases,
      cashFlow,
      corruptedDataCount,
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
      .prepare(
        "SELECT id, details FROM documents WHERE type='sale' AND (status IS NULL OR status != 'cancelled') AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    const map = {};
    let corruptedDataCount = 0;
    for (const row of sales) {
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
    res.json({ from, to, items, corruptedDataCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo: () => {} };
