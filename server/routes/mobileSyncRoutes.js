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

router.post('/push', (req, res) => {
  try {
    const { device_id, events } = req.body;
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

    const transaction = db.transaction(eventsList => {
      for (const ev of eventsList) {
        const info = insertEvent.run(
          ev.event_id,
          device_id,
          ev.entity_type,
          ev.entity_id,
          ev.action,
          JSON.stringify(ev.payload || {}),
          ev.created_at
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
