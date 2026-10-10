// @ts-check
const { randomUUID } = require('node:crypto');
const { ShiftsRepository, ShiftAlreadyOpenError } = require('../repositories/shifts.repository');
const { postLedgerEntry } = require('./ledger.service');
const { hasPermission } = require('./auth.service');

/** @typedef {import('./auth.service').AuthenticatedUser} AuthenticatedUser */

/**
 * @contract Shift lifecycle + Z-report reconciliation.
 * @invariant expectedCashCents = openingFloat(DB) + cashMovements(ledger cash/Cash of the shift's documents) + cashIn - cashOut.
 * @invariant A shift can only transition open -> closed once; a second close attempt on an
 *            already-closed shift is a safe no-op and NEVER posts a second ledger entry.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {AuthenticatedUser} actor
 * @param {number} openingFloatCents
 * @param {{ clock?: () => Date, idGenerator?: () => string }} [opts]
 * @returns {{ ok: true, shiftId: string } | { ok: false, code: 'FORBIDDEN' | 'SHIFT_ALREADY_OPEN' }}
 */
function openShift(db, actor, openingFloatCents, opts = {}) {
  if (!hasPermission(actor, 'shift:open')) return { ok: false, code: 'FORBIDDEN' };
  const clock = opts.clock ?? (() => new Date());
  const idGenerator = opts.idGenerator ?? randomUUID;
  const repo = new ShiftsRepository(db);
  try {
    const shiftId = idGenerator();
    repo.openShift(shiftId, actor.id, openingFloatCents, clock().toISOString());
    return { ok: true, shiftId };
  } catch (err) {
    if (err instanceof ShiftAlreadyOpenError) return { ok: false, code: 'SHIFT_ALREADY_OPEN' };
    throw err;
  }
}

/**
 * @param {import('better-sqlite3').Database} db @param {AuthenticatedUser} actor
 * @param {string} shiftId @param {'cash_in'|'cash_out'} type @param {number} amountCents @param {string} reason
 * @param {{ clock?: () => Date, idGenerator?: () => string }} [opts]
 * @returns {{ ok: true } | { ok: false, code: 'FORBIDDEN' | 'SHIFT_NOT_OPEN' }}
 */
function recordCashEvent(db, actor, shiftId, type, amountCents, reason, opts = {}) {
  if (!hasPermission(actor, 'shift:cash_event')) return { ok: false, code: 'FORBIDDEN' };
  const repo = new ShiftsRepository(db);
  const shift = repo.findById(shiftId);
  if (!shift || shift.status !== 'open') return { ok: false, code: 'SHIFT_NOT_OPEN' };

  const clock = opts.clock ?? (() => new Date());
  const idGenerator = opts.idGenerator ?? randomUUID;
  repo.recordCashEvent(idGenerator(), shiftId, type, amountCents, reason, clock().toISOString());
  return { ok: true };
}

/**
 * @param {import('better-sqlite3').Database} db @param {AuthenticatedUser} actor
 * @param {string} shiftId @param {number} openingFloatCents @param {number} actualCashCents
 * @param {{ clock?: () => Date }} [opts]
 */
function closeShift(db, actor, shiftId, openingFloatCents, actualCashCents, opts = {}) {
  if (!hasPermission(actor, 'shift:close')) return { ok: false, code: 'FORBIDDEN' };

  const clock = opts.clock ?? (() => new Date());
  const repo = new ShiftsRepository(db);

  const run = db.transaction(() => {
    const shift = repo.findById(shiftId);
    if (!shift) return { ok: false, code: 'SHIFT_NOT_FOUND' };

    openingFloatCents = shift.opening_float_cents;

    const salesCount = repo.countSalesForShift(shiftId);
    const cashierFullName = repo.findCashierFullName(shift.cashier_user_id);
    const cashMovementsCents = repo.sumCashMovementsForShift(shiftId);
    const sumSalesCents = repo.sumSalesForShift(shiftId);

    const buildReport = (expectedCashCents, actualCents, differenceCents, closedAt) => ({
      shiftId,
      cashier: cashierFullName,
      openedAt: shift.opened_at || shift.openedAt || new Date().toISOString(),
      closedAt,
      openingCashCents: openingFloatCents,
      closingCashCents: actualCents,
      expectedCashCents,
      cashDiffCents: differenceCents,
      salesCount,
      totalSalesCents: sumSalesCents,
      cashMovementsCents,
    });

    if (shift.status !== 'open') {
      return {
        ok: true,
        alreadyClosed: true,
        zReport: buildReport(
          shift.expected_cash_cents ?? 0,
          shift.actual_cash_cents ?? 0,
          shift.difference_cents ?? 0,
          shift.closed_at ?? clock().toISOString()
        ),
      };
    }

    const { cashIn, cashOut } = repo.sumCashEvents(shiftId);
    const expectedCashCents = openingFloatCents + cashMovementsCents + cashIn - cashOut;
    const differenceCents = actualCashCents - expectedCashCents;
    const closedAt = clock().toISOString();

    const changed = repo.closeShift(
      shiftId,
      expectedCashCents,
      actualCashCents,
      differenceCents,
      closedAt
    );
    if (changed === 0) {
      return {
        ok: true,
        alreadyClosed: true,
        zReport: buildReport(expectedCashCents, actualCashCents, differenceCents, closedAt),
      };
    }

    if (differenceCents !== 0) {
      postLedgerEntry(
        db,
        [
          {
            account: 'cash_over_short',
            debitCents: differenceCents < 0 ? -differenceCents : 0,
            creditCents: differenceCents > 0 ? differenceCents : 0,
            documentRef: `SHIFT-${shiftId}`,
            description: `Cash ${differenceCents > 0 ? 'over' : 'short'} at shift close by ${actor.fullName}`,
          },
          {
            account: 'cash',
            debitCents: differenceCents > 0 ? differenceCents : 0,
            creditCents: differenceCents < 0 ? -differenceCents : 0,
            documentRef: `SHIFT-${shiftId}`,
            description: 'Cash drawer adjustment to actual count',
          },
        ],
        closedAt.slice(0, 7)
      );
    }

    return {
      ok: true,
      alreadyClosed: false,
      zReport: buildReport(expectedCashCents, actualCashCents, differenceCents, closedAt),
    };
  });

  return run();
}

module.exports = { openShift, recordCashEvent, closeShift };
