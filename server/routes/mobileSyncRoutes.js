const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

/**
 * Mobile V2 Sync API (Hub-and-Spoke Event Sourcing)
 */

router.get('/health', (req, res) => {
  res.json({ success: true, message: 'SuperPOS Mobile API is running', version: 1 });
});

router.post('/register', requireRole('admin'), (req, res) => {
  try {
    const { device_id, device_name } = req.body;
    if (!device_id || !device_name) {
      return res.status(400).json({ error: 'device_id and device_name are required' });
    }

    const stmt = db.prepare(`
      INSERT INTO mobile_devices (device_id, device_name, is_active, created_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(device_id) DO UPDATE SET device_name = excluded.device_name, is_active = 1
    `);

    stmt.run(device_id, device_name, Math.floor(Date.now() / 1000));

    res.json({ success: true, message: 'Device registered successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post(['/push', '/sync/push'], (req, res) => {
  try {
    const device_id = req.body.device_id || req.body.deviceId;
    const events = req.body.events;
    if (!device_id || !Array.isArray(events)) {
      return res.status(400).json({ error: 'Invalid payload format' });
    }

    const device = db
      .prepare('SELECT is_active FROM mobile_devices WHERE device_id = ?')
      .get(device_id);
    if (!device || device.is_active === 0) {
      return res.status(403).json({ error: 'Device is not registered or is blocked' });
    }

    let insertedCount = 0;
    const insertEvent = db.prepare(`
      INSERT OR IGNORE INTO sync_events 
      (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `);

    const crypto = require('crypto');
    const transaction = db.transaction(eventsList => {
      for (const ev of eventsList) {
        const eventId = ev.event_id || ev.id || crypto.randomUUID();
        const createdAt = ev.created_at || Math.floor(Date.now() / 1000);
        const info = insertEvent.run(
          eventId,
          device_id,
          ev.entity_type,
          ev.entity_id,
          ev.action,
          JSON.stringify(ev.payload || {}),
          createdAt
        );
        if (info.changes > 0) insertedCount++;
      }
      db.prepare('UPDATE mobile_devices SET last_sync_at = ? WHERE device_id = ?').run(
        Math.floor(Date.now() / 1000),
        device_id
      );
    });

    transaction(events);
    res.json({ success: true, received: events.length, inserted: insertedCount });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/mobile/counts/pending — get all pending mobile counts for desktop review
router.get('/counts/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    const counts = db
      .prepare(
        `
      SELECT 
        c.id, c.event_id, c.device_id, d.device_name,
        c.barcode, p.id as product_id, p.name as product_name,
        p.shopStock as current_stock, c.counted_quantity,
        c.status, c.created_at
      FROM pending_mobile_counts c
      LEFT JOIN products p ON (p.barcode = c.barcode OR p.wholesaleBarcode = c.barcode)
      LEFT JOIN mobile_devices d ON d.device_id = c.device_id
      WHERE c.status = 'pending'
      ORDER BY c.created_at DESC
    `
      )
      .all();

    // Enrich any counts unlinked by primary/wholesale barcode with additionalBarcodes metadata
    counts.forEach(c => {
      if (!c.product_id && c.barcode) {
        const candidateProducts = db
          .prepare(
            'SELECT id, name, shopStock, metadata FROM products WHERE metadata IS NOT NULL AND metadata LIKE ? LIMIT 10'
          )
          .all(`%"${c.barcode}"%`);
        for (const cand of candidateProducts) {
          try {
            const meta =
              typeof cand.metadata === 'string' ? JSON.parse(cand.metadata) : cand.metadata;
            if (
              Array.isArray(meta?.additionalBarcodes) &&
              meta.additionalBarcodes.includes(c.barcode)
            ) {
              c.product_id = cand.id;
              c.product_name = cand.name;
              c.current_stock = cand.shopStock;
              break;
            }
          } catch {
            // ignore JSON error
          }
        }
      }
    });

    res.json({ success: true, counts });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/mobile/counts/:id/approve — approve pending count and apply inventory adjustment
router.post('/counts/:id/approve', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const countRow = db.prepare('SELECT * FROM pending_mobile_counts WHERE id = ?').get(id);
    if (!countRow) {
      return res.status(404).json({ error: 'Count record not found' });
    }
    if (countRow.status !== 'pending') {
      return res.status(400).json({ error: `Count is already ${countRow.status}` });
    }

    let product = db
      .prepare('SELECT * FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1')
      .get(countRow.barcode, countRow.barcode);

    if (!product) {
      // Check additionalBarcodes in metadata
      const candidateProducts = db
        .prepare('SELECT * FROM products WHERE metadata IS NOT NULL AND metadata LIKE ? LIMIT 10')
        .all(`%"${countRow.barcode}"%`);
      for (const cand of candidateProducts) {
        try {
          const meta =
            typeof cand.metadata === 'string' ? JSON.parse(cand.metadata) : cand.metadata;
          if (
            Array.isArray(meta?.additionalBarcodes) &&
            meta.additionalBarcodes.includes(countRow.barcode)
          ) {
            product = cand;
            break;
          }
        } catch {
          // ignore JSON error
        }
      }
    }

    if (!product) {
      return res.status(404).json({ error: `Product with barcode ${countRow.barcode} not found` });
    }

    db.transaction(() => {
      const diff = countRow.counted_quantity - (product.shopStock || 0);
      db.prepare('UPDATE products SET shopStock = ? WHERE id = ?').run(
        countRow.counted_quantity,
        product.id
      );

      db.prepare(
        `
        UPDATE pending_mobile_counts 
        SET status = 'approved', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
        WHERE id = ?
      `
      ).run(id);

      // Record inventory adjustment in stock_ledger if there is a difference
      if (diff !== 0) {
        const dbModule = require('../db');
        if (typeof dbModule.recordStockLedgerEntry === 'function') {
          const { toCents } = require('../money');
          const valuationRateCents =
            product.buyPriceCents != null ? product.buyPriceCents : toCents(product.buyPrice || 0);

          dbModule.recordStockLedgerEntry(db, {
            productId: product.id,
            location: 'shop',
            qtyChange: diff,
            valuationRateCents,
            voucherType: 'Stock Reconciliation',
            voucherRef: `MOB-COUNT-${id}`,
            createdBy: req.user?.username || 'admin',
          });
        }
      }
    })();

    const ioModule = require('./ioShim');
    ioModule.io.emit(
      'products_delta',
      db.prepare('SELECT * FROM products WHERE id = ?').all(product.id)
    );

    res.json({ success: true, approved: true, newStock: countRow.counted_quantity });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/mobile/counts/:id/reject — reject count without updating inventory
router.post('/counts/:id/reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const countRow = db.prepare('SELECT * FROM pending_mobile_counts WHERE id = ?').get(id);
    if (!countRow) {
      return res.status(404).json({ error: 'Count record not found' });
    }
    if (countRow.status !== 'pending') {
      return res.status(400).json({ error: `Count is already ${countRow.status}` });
    }

    db.prepare(
      `
      UPDATE pending_mobile_counts 
      SET status = 'rejected', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
      WHERE id = ?
    `
    ).run(id);

    res.json({ success: true, rejected: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/pull', (req, res) => {
  try {
    const products = db
      .prepare(
        `
      SELECT barcode, name, sellPriceCents, wholesalePriceCents, category 
      FROM products
    `
      )
      .all();

    res.json({ success: true, timestamp: Math.floor(Date.now() / 1000), data: { products } });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
