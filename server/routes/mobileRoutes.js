// server/routes/mobileRoutes.js — Fast Mobile API Gateway
// Endpoints for mobile POS apps: active tables, quick orders, inventory check.
// All money fields use integer cents (*Cents). Auth enforced via middleware.
const express = require('express');
const crypto = require('crypto');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// defense-in-depth: explicit auth guard even though /api is globally protected
router.use(requireAuth);

// GET /api/mobile/tables/active — dine-in orders currently open
router.get('/tables/active', (req, res) => {
  try {
    const rows = db
      .prepare(
        "SELECT id, date, status, details, amountCents FROM documents WHERE type = 'dine_in_order' AND status IN ('open','active') ORDER BY date DESC"
      )
      .all();
    const tables = rows.map(r => ({
      id: r.id,
      date: r.date,
      status: r.status,
      amountCents: r.amountCents ?? 0,
      details: (() => {
        try {
          return JSON.parse(r.details || '{}');
        } catch {
          return {};
        }
      })(),
    }));
    res.json(tables);
  } catch (err) {
    console.error('[mobileRoutes] tables/active failed:', err?.message);
    res.status(500).json({ error: 'Failed to fetch active tables' });
  }
});

// POST /api/mobile/orders — create a new quick order (dine-in or takeaway)
// STRICT: all monetary math happens in integer cents. The legacy `amount`
// column only accepts whole-unit integers (CHECK constraint), so it is
// derived via Math.round() for backward-compat display only — amountCents
// remains the single source of financial truth.
router.post('/orders', (req, res) => {
  try {
    const { tableId, items, totalCents, orderType } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items array is required' });
    }
    if (!Number.isInteger(totalCents) || totalCents < 0) {
      return res.status(400).json({ error: 'totalCents must be a non-negative integer' });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const details = JSON.stringify({ tableId: tableId || null, items });
    const cashier = req.user?.username || 'mobile';
    // Legacy whole-unit column — rounded, never used for financial calc.
    const legacyAmountWhole = Math.round(totalCents / 100);

    db.prepare(
      `INSERT INTO documents (id, type, date, amount, status, details, metadata, amountCents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      orderType === 'dine_in' ? 'dine_in_order' : 'mobile_order',
      now,
      legacyAmountWhole,
      'open',
      details,
      JSON.stringify({ createdBy: cashier }),
      totalCents
    );

    res.status(201).json({ id, status: 'open', amountCents: totalCents, date: now });
  } catch (err) {
    console.error('[mobileRoutes] create order failed:', err?.message);
    res.status(500).json({ error: 'Failed to create order' });
  }
});

// GET /api/mobile/inventory/:barcode — fast stock/price lookup for scanning
router.get('/inventory/:barcode', (req, res) => {
  try {
    const { barcode } = req.params;
    const product = db
      .prepare(
        `SELECT id, name, barcode, shopStock, warehouseStock, sellPriceCents, wholesalePriceCents
         FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1`
      )
      .get(barcode, barcode);

    if (!product) return res.status(404).json({ error: 'Product not found' });

    res.json({
      id: product.id,
      name: product.name,
      barcode: product.barcode,
      shopStock: product.shopStock,
      warehouseStock: product.warehouseStock,
      sellPriceCents: product.sellPriceCents ?? 0,
      wholesalePriceCents: product.wholesalePriceCents ?? 0,
    });
  } catch (err) {
    console.error('[mobileRoutes] inventory check failed:', err?.message);
    res.status(500).json({ error: 'Failed to check inventory' });
  }
});

module.exports = router;
