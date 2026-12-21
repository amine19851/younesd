// server/routes/mobileRoutes.js — Fast Mobile API Gateway
// Endpoints for mobile POS apps: active tables, quick orders, inventory check.
// All money fields use integer cents (*Cents). Auth enforced via middleware.
const express = require('express');
const crypto = require('crypto');
const { db } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  resolveDeviceFromRequest,
  touchDeviceLastSync,
} = require('../services/mobileDeviceService');
const socketService = require('../services/socketService');
const { appendFromActor } = require('../services/auditLog.service');

const router = express.Router();

// GET /api/mobile/tables/active — dine-in orders currently open
router.get(
  '/tables/active',
  requireAuth,
  requireRole('admin', 'manager', 'cashier'),
  (req, res) => {
    try {
      const rows = db
        .prepare(
          "SELECT id, date, status, details, amountCents FROM documents WHERE type = 'dine_in_order' AND status IN ('open','active') ORDER BY date DESC LIMIT 100"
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
  }
);

// POST /api/mobile/orders — create a new quick order (dine-in or takeaway)
// STRICT Zero-Trust: the client-sent total is NEVER trusted. Prices are
// resolved server-side from products.sellPriceCents for every line item.
// Idempotency: pass `x-idempotency-key` (or `idempotency-key`) header to
// safely retry without creating duplicate orders.
router.post('/orders', requireAuth, requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const { tableId, items, orderType } = req.body || {};
    const idempotencyKey = req.get('x-idempotency-key') || req.get('idempotency-key');

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items array is required' });
    }
    for (const item of items) {
      if (!Number.isInteger(item?.productId) || item.productId <= 0) {
        return res.status(400).json({ error: 'each item requires a valid integer productId' });
      }
      if (!Number.isInteger(item?.quantity) || item.quantity <= 0) {
        return res.status(400).json({ error: 'each item requires a positive integer quantity' });
      }
    }

    const priceStmt = db.prepare('SELECT sellPriceCents FROM products WHERE id = ?');
    let totalCents = 0;
    const resolvedItems = [];
    for (const item of items) {
      const product = priceStmt.get(item.productId);
      if (!product) {
        return res.status(400).json({ error: `product ${item.productId} not found` });
      }
      const unitPriceCents = product.sellPriceCents ?? 0;
      const lineTotalCents = unitPriceCents * item.quantity;
      totalCents += lineTotalCents;
      resolvedItems.push({
        productId: item.productId,
        quantity: item.quantity,
        unitPriceCents,
        lineTotalCents,
      });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const resolvedOrderType = orderType === 'dine_in' ? 'dine_in_order' : 'mobile_order';
    const details = JSON.stringify({ tableId: tableId || null, items: resolvedItems });
    const cashier = req.user?.username || 'mobile';
    // Legacy whole-unit column — rounded to a strict integer for the DB
    // CHECK constraint; never used for financial calc and never returned
    // to clients. amountCents remains the single source of financial truth.
    const legacyAmountWhole = Math.round(totalCents / 100);

    const createOrderTx = db.transaction(() => {
      if (idempotencyKey) {
        const existingKey = db
          .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
          .get(idempotencyKey);
        if (existingKey?.document_id) {
          const existingDoc = db
            .prepare('SELECT id, status, amountCents, date FROM documents WHERE id = ?')
            .get(existingKey.document_id);
          if (existingDoc) {
            return { replayed: true, doc: existingDoc };
          }
        }
      }

      const rawCreatorId = req.user?.id ?? req.user?.uid ?? null;
      const parsedCreatorId =
        rawCreatorId !== null && Number.isInteger(Number(rawCreatorId))
          ? Number(rawCreatorId)
          : null;
      const creatorUserId =
        parsedCreatorId !== null &&
        db.prepare('SELECT 1 FROM users WHERE id = ?').get(parsedCreatorId)
          ? parsedCreatorId
          : null;

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, status, details, metadata, amountCents, cashier_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        resolvedOrderType,
        now,
        legacyAmountWhole,
        'open',
        details,
        JSON.stringify({ createdBy: cashier, userId: creatorUserId }),
        totalCents,
        creatorUserId
      );

      if (idempotencyKey) {
        db.prepare('INSERT INTO idempotency_keys (key, document_id) VALUES (?, ?)').run(
          idempotencyKey,
          id
        );
      }

      appendFromActor(db, {
        actor: cashier,
        action: 'MOBILE_ORDER_CREATED',
        entityType: 'document',
        entityId: id,
        ip: req.ip,
        details: {
          orderType: resolvedOrderType,
          tableId: tableId || null,
          totalCents,
          itemCount: resolvedItems.length,
        },
      });

      return {
        replayed: false,
        doc: { id, status: 'open', amountCents: totalCents, date: now },
      };
    });

    const outcome = createOrderTx.immediate();
    if (outcome.replayed) {
      return res.status(200).json(outcome.doc);
    }

    try {
      const createdDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
      socketService.emit('mobile_orders_updated', {
        action: 'created',
        id,
        amountCents: totalCents,
      });
      if (createdDoc) {
        require('../services/realtimeDelta').emitDocumentsDelta(socketService.getScopedIo(), [
          createdDoc,
        ]);
      }
    } catch {
      // non-fatal if socket not running
    }

    res.status(201).json(outcome.doc);
  } catch (err) {
    console.error('[mobileRoutes] create order failed:', err?.message);
    res.status(500).json({ error: 'Failed to create order' });
  }
});

// GET /api/mobile/inventory/:barcode — fast stock/price lookup for scanning (paired mobile device OR desktop user)
router.get('/inventory/:barcode', (req, res) => {
  try {
    const hasDeviceToken = Boolean(req.headers['x-device-token'] || req.headers['x-device-id']);
    if (hasDeviceToken && !req.user) {
      const auth = resolveDeviceFromRequest(db, req);
      if (!auth.ok) {
        return res.status(auth.status).json({
          success: false,
          code: auth.code,
          error: auth.error,
        });
      }
      touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
    } else if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    } else {
      const roleName =
        typeof req.user.role === 'string' ? req.user.role : req.user.role?.name || '';
      if (!['admin', 'manager', 'cashier'].includes(roleName)) {
        return res.status(403).json({ error: 'Insufficient permission' });
      }
    }
    const rawBarcode = req.params.barcode;
    const barcode = typeof rawBarcode === 'string' ? rawBarcode.trim() : '';
    let product = db
      .prepare(
        `SELECT id, name, barcode, shopStock, warehouseStock, sellPriceCents, wholesalePriceCents, metadata
         FROM products WHERE (status IS NULL OR status != 'deleted') AND (barcode = ? OR wholesaleBarcode = ?) LIMIT 1`
      )
      .get(barcode, barcode);
    let scaleParsed = null;
    let packTiers = [];
    let matchedPackTier = null;

    if (!product && barcode) {
      const candidates = db
        .prepare(
          `SELECT id, name, barcode, shopStock, warehouseStock, sellPriceCents, wholesalePriceCents, metadata
           FROM products WHERE (status IS NULL OR status != 'deleted') AND metadata IS NOT NULL AND metadata LIKE ? LIMIT 15`
        )
        .all(`%"${barcode}"%`);
      for (const cand of candidates) {
        try {
          const meta =
            typeof cand.metadata === 'string' ? JSON.parse(cand.metadata) : cand.metadata;
          const inAdditional =
            Array.isArray(meta?.additionalBarcodes) && meta.additionalBarcodes.includes(barcode);
          const matchedTier = Array.isArray(meta?.packTiers)
            ? meta.packTiers.find(t => t && String(t.barcode || '').trim() === barcode)
            : null;
          if (inAdditional || matchedTier) {
            product = cand;
            if (matchedTier) matchedPackTier = matchedTier;
            break;
          }
        } catch {
          // ignore malformed metadata
        }
      }
    }

    if (!product && barcode) {
      const { parseScaleBarcodeWithDb } = require('../utils/scaleBarcode');
      const scaleMatch = parseScaleBarcodeWithDb(db, barcode);
      if (scaleMatch?.product) {
        product = scaleMatch.product;
        scaleParsed = {
          qty: scaleMatch.qty,
          totalPrice: scaleMatch.totalPrice,
          isScale: true,
        };
      }
    }

    if (!product) return res.status(404).json({ error: 'Product not found' });

    try {
      const meta =
        product.metadata && typeof product.metadata === 'string'
          ? JSON.parse(product.metadata)
          : product.metadata || {};
      if (Array.isArray(meta?.packTiers)) {
        packTiers = meta.packTiers.filter(
          t => t && typeof t.barcode === 'string' && t.barcode.trim() && Number(t.units) > 0
        );
      }
    } catch {
      packTiers = [];
    }

    res.json({
      id: product.id,
      name: product.name,
      barcode: product.barcode,
      shopStock: product.shopStock,
      warehouseStock: product.warehouseStock,
      sellPriceCents: product.sellPriceCents ?? 0,
      wholesalePriceCents: product.wholesalePriceCents ?? 0,
      ...(packTiers.length > 0 ? { packTiers } : {}),
      ...(matchedPackTier ? { matchedPackTier } : {}),
      ...(scaleParsed ? { scaleParsed } : {}),
    });
  } catch (err) {
    console.error('[mobileRoutes] inventory check failed:', err?.message);
    res.status(500).json({ error: 'Failed to check inventory' });
  }
});

module.exports = router;
