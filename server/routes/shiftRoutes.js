'use strict';
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents, fromCents } = require('../money');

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
  })
);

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

// ─── POST /api/shifts/close ────────────────────────────────────────────────
router.post(
  '/close',
  requireRole('cashier'),
  asyncHandler(async (req, res) => {
    const shift = db.prepare(`SELECT * FROM shifts WHERE status = 'open' LIMIT 1`).get();
    if (!shift) {
      return res.status(400).json({ success: false, error: 'لا توجد وردية مفتوحة' });
    }

    const { closingCash } = req.body;
    if (typeof closingCash !== 'number') {
      return res.status(400).json({ success: false, error: 'closingCash مطلوب' });
    }

    const closingCashCents = toCents(closingCash);
    const closedAt = new Date().toISOString();

    const salesRow = db
      .prepare(
        `
    SELECT COUNT(*) as cnt, COALESCE(SUM(d.amountCents), 0) as total
    FROM documents d
    WHERE d.type = 'sale'
      AND d.date >= ?
      AND d.status != 'cancelled'
  `
      )
      .get(shift.openedAt);

    const totalSalesCents = salesRow.total || 0;
    const salesCount = salesRow.cnt || 0;

    const expectedCash = shift.openingCash + totalSalesCents;
    const cashDiff = closingCashCents - expectedCash;

    const zReportJson = JSON.stringify({
      shiftId: shift.id,
      cashier: shift.cashier,
      openedAt: shift.openedAt,
      closedAt,
      openingCashCents: shift.openingCash,
      closingCashCents,
      expectedCashCents: expectedCash,
      cashDiffCents: cashDiff,
      salesCount,
      totalSalesCents,
      openingCashDZD: fromCents(shift.openingCash),
      closingCashDZD: fromCents(closingCashCents),
      expectedCashDZD: fromCents(expectedCash),
      cashDiffDZD: fromCents(cashDiff),
      totalSalesDZD: fromCents(totalSalesCents),
    });

    db.prepare(
      `
    UPDATE shifts
    SET closedAt = ?, closingCash = ?, expectedCash = ?, cashDiff = ?,
        status = 'closed', salesCount = ?, totalSalesCents = ?, zReportJson = ?
    WHERE id = ?
  `
    ).run(
      closedAt,
      closingCashCents,
      expectedCash,
      cashDiff,
      salesCount,
      totalSalesCents,
      zReportJson,
      shift.id
    );

    if (io) io.emit('shift_closed', { shiftId: shift.id, cashDiff, zReportJson });

    res.json({ success: true, zReport: JSON.parse(zReportJson) });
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
