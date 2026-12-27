const express = require('express');
const crypto = require('crypto');
const { sendInternalError } = require('../utils/sendInternalError');

/**
 * Factory for parked sales routes (/parked-sales), separated from posRoutes.js
 * to keep core checkout and returns focused.
 *
 * Retained intentionally for backward compatibility with legacy clients and
 * regression coverage (`server/__tests__/wave4AuditPerfFixes.test.js`).
 */
function createParkedSalesRouter({
  db,
  requireAuth,
  requireRole,
  io,
  readMoneyCents,
  mulCents,
  parseDocJsonFields,
  preloadCartProducts,
}) {
  const router = express.Router();

  router.post(
    '/parked-sales',
    requireAuth,
    requireRole('admin', 'manager', 'cashier'),
    (req, res) => {
      try {
        const body = req.body || {};
        const customer = body.customer !== undefined ? body.customer : null;
        const cart = Array.isArray(body.cart) ? body.cart : null;
        const note = typeof body.note === 'string' ? body.note : '';

        if (!cart || cart.length === 0) {
          return res.status(400).json({ success: false, error: 'cart must be a non-empty array' });
        }

        const normalizedItems = [];
        for (const item of cart) {
          const prodId = item?.productId || item?.id;
          const hasProductId = prodId !== undefined && prodId !== null && prodId !== '';
          const qty = item?.quantity ?? item?.qty;
          const hasValidQty = typeof qty === 'number' && Number.isFinite(qty) && qty > 0;
          if (!hasProductId || !hasValidQty) {
            return res.status(400).json({ success: false, error: 'invalid cart item' });
          }
          normalizedItems.push({ id: prodId, barcode: item?.barcode, qty });
        }

        const cartCache = preloadCartProducts(db, normalizedItems);
        let amountCents = 0;
        for (const entry of normalizedItems) {
          const prod = cartCache.getProductForItem(entry);
          if (!prod) {
            return res.status(400).json({ success: false, error: `Product ${entry.id} not found` });
          }
          const priceCents = readMoneyCents(prod, 'sellPriceCents', 'sellPrice') ?? 0;
          amountCents += mulCents(priceCents, entry.qty);
        }

        const id = 'PARK-' + crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const details = JSON.stringify({ customer, cart, note });
        const metadata = JSON.stringify({ cashier: req.user?.username || 'cashier' });
        const amount = Math.round(amountCents / 100);

        db.prepare(
          `INSERT INTO documents (id, type, date, amount, status, details, metadata, amountCents)
           VALUES (?, 'parked_sale', ?, ?, 'open', ?, ?, ?)`
        ).run(id, nowIso, amount, details, metadata, amountCents);

        io.emit('parked_sale:created', { id, customer, amountCents, date: nowIso });

        return res.status(201).json({ success: true, id, amountCents, date: nowIso });
      } catch (error) {
        return sendInternalError(res, error, 'Park Sale Error', { includeSuccessFalse: true });
      }
    }
  );

  router.get(
    '/parked-sales',
    requireAuth,
    requireRole('admin', 'manager', 'cashier'),
    (req, res) => {
      try {
        const rows = db
          .prepare(
            `SELECT id, type, date, status, details, metadata, amountCents FROM documents WHERE type = 'parked_sale' AND status = 'open' ORDER BY date DESC LIMIT 50`
          )
          .all();
        return res.json({ success: true, parkedSales: (rows || []).map(parseDocJsonFields) });
      } catch (error) {
        return sendInternalError(res, error, 'Get Parked Sales Error', {
          includeSuccessFalse: true,
        });
      }
    }
  );

  router.delete(
    '/parked-sales/:id',
    requireAuth,
    requireRole('admin', 'manager', 'cashier'),
    (req, res) => {
      try {
        const id = req.params?.id;
        if (!id) {
          return res.status(400).json({ success: false, error: 'id required' });
        }
        // Soft-delete: transition status only, row is preserved for audit history.
        const result = db
          .prepare(
            `UPDATE documents SET status = 'restored' WHERE id = ? AND type = 'parked_sale' AND status = 'open'`
          )
          .run(id);
        if (!result || result.changes === 0) {
          return res
            .status(404)
            .json({ success: false, error: 'Parked sale not found or already processed' });
        }
        io.emit('parked_sale:removed', { id });
        return res.json({ success: true, id });
      } catch (error) {
        return sendInternalError(res, error, 'Remove Parked Sale Error', {
          includeSuccessFalse: true,
        });
      }
    }
  );

  return router;
}

module.exports = { createParkedSalesRouter };
