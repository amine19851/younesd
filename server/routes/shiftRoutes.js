'use strict';
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents } = require('../money');

let io;
function setIo(socketIo) {
  io = socketIo;
}

// ─── GET /api/shifts/current ───────────────────────────────────────────────
router.get(
  '/current',
  requireRole('cashier'),
  asyncHandler(async (req, res) => {
    const shift = db.prepare(`SELECT * FROM shifts WHERE status = 'open' LIMIT 1`).get();
    if (!shift) return res.json({ shift: null });
    res.json({ shift });
    // ─── POST /api/shifts/open ─────────────────────────────────────────────────
    router.post(
      '/open',
      requireRole('cashier'),
      asyncHandler(async (req, res) => {
        const existing = db.prepare(`SELECT id FROM shifts WHERE status = 'open' LIMIT 1`).get();
        if (existing) {
          return res.status(400).json({ success: false, error: 'يوجد وردية مفتوحة بالفعل' });
        }

        const { cashier, openingCash } = req.body;
        if (!cashier || typeof openingCash !== 'number') {
          return res.status(400).json({ success: false, error: 'cashier وopeningCash مطلوبان' });
        }

        const openingCashCents = toCents(openingCash);
        if (!Number.isInteger(openingCashCents) || openingCashCents < 0) {
          return res
            .status(400)
            .json({ success: false, error: 'openingCash يجب أن يكون رقماً موجباً بالدينار' });
        }

        const shiftId = 'SHIFT-' + crypto.randomUUID();
        const openedAt = new Date().toISOString();

        db.prepare(
          `
    INSERT INTO shifts (id, cashier, openedAt, openingCash, status)
    VALUES (?, ?, ?, ?, 'open')
  `
        ).run(shiftId, cashier, openedAt, openingCashCents);

        if (io) io.emit('shift_opened', { shiftId, cashier, openedAt, openingCashCents });

        res.json({ success: true, shiftId, openedAt, openingCashCents });
      })
    );
  })
);

// ─── GET /api/shifts ──────────────────────────────
router.get(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const shifts = db.prepare(`SELECT * FROM shifts ORDER BY openedAt DESC LIMIT 50`).all();
    res.json({ shifts });
  })
);

module.exports = { router, setIo };
