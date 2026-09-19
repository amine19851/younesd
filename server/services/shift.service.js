// @ts-check
const { randomUUID } = require('node:crypto');
const { ShiftsRepository, ShiftAlreadyOpenError } = require('../repositories/shifts.repository');
const { postLedgerEntry } = require('./ledger.service');
const { hasPermission } = require('./auth.service');

/** @typedef {import('./auth.service').AuthenticatedUser} AuthenticatedUser */

/**
 * @contract Shift lifecycle + Z-report reconciliation.
 * @invariant expectedCashCents = openingFloat + cashSales + cashIn - cashOut.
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
 * @returns {{ ok: true, expectedCashCents: number, actualCashCents: number, differenceCents: number, alreadyClosed: boolean } | { ok: false, code: 'FORBIDDEN' | 'SHIFT_NOT_FOUND' }}
 */
function closeShift(db, actor, shiftId, openingFloatCents, actualCashCents, opts = {}) {
  if (!hasPermission(actor, 'shift:close')) return { ok: false, code: 'FORBIDDEN' };

  const clock = opts.clock ?? (() => new Date());
  const repo = new ShiftsRepository(db);

  const run = db.transaction(() => {
    const shift = repo.findById(shiftId);
    if (!shift)
      return {
        ok: /** @type {false} */ (false),
        code: /** @type {'SHIFT_NOT_FOUND'} */ ('SHIFT_NOT_FOUND'),
      };

    // Guard against double-close (double-click): if it's already closed, do nothing further —
    // no re-computation, no second ledger entry. Mirrors the atomic guard pattern from checkout().
    if (shift.status !== 'open') {
      return {
        ok: /** @type {true} */ (true),
        expectedCashCents: /** @type {number} */ (
          /** @type {any} */ (shift).expected_cash_cents ?? 0
        ),
        actualCashCents: /** @type {number} */ (/** @type {any} */ (shift).actual_cash_cents ?? 0),
        differenceCents: /** @type {number} */ (/** @type {any} */ (shift).difference_cents ?? 0),
        alreadyClosed: true,
      };
    }

    const cashSales = repo.sumCashSalesForShift(shiftId);
    const { cashIn, cashOut } = repo.sumCashEvents(shiftId);
    const expectedCashCents = openingFloatCents + cashSales + cashIn - cashOut;
    const differenceCents = actualCashCents - expectedCashCents;

    const changed = repo.closeShift(
      shiftId,
      expectedCashCents,
      actualCashCents,
      differenceCents,
      clock().toISOString()
    );
    if (changed === 0) {
      // Lost a race with itself between the read above and this write — should not happen inside
      // a synchronous better-sqlite3 transaction, but never post a ledger entry if it does.
      return {
        ok: /** @type {true} */ (true),
        expectedCashCents,
        actualCashCents,
        differenceCents,
        alreadyClosed: true,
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
        clock().toISOString().slice(0, 7)
      );
    }

    // Return the aggregated data for the Z-report
    return {
      ok: /** @type {true} */ (true),
      expectedCashCents,
      actualCashCents,
      differenceCents,
      cashSales,
      cashIn,
      cashOut,
      openingFloatCents,
      alreadyClosed: false,
    };
  });

  return run();
}

module.exports = { openShift, recordCashEvent, closeShift };
