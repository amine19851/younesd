// @ts-check
const { randomUUID } = require('node:crypto');
const { ShiftsRepository, ShiftAlreadyOpenError } = require('../repositories/shifts.repository');
const { postLedgerEntry } = require('./ledger.service');
const { hasPermission } = require('./auth.service');
const { parseCents, MAX_CENTS } = require('../lib/parseCents');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { revokeUserSessions } = require('./session.service');
const { formatAlgiersStampFromDate } = require('../utils/time');
const { appendFromActor } = require('./auditLog.service');

class InvalidAmountError extends Error {
  constructor(field, message = `Invalid amount for ${field}`) {
    super(message);
    this.name = 'InvalidAmountError';
    this.code = 'INVALID_AMOUNT';
    this.field = field;
  }
}

class InvalidInputError extends Error {
  constructor(code, allowed, message = `Invalid input: ${code}`) {
    super(message);
    this.name = 'InvalidInputError';
    this.code = code;
    this.allowed = allowed;
  }
}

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
  const parsed = parseCents(openingFloatCents, {
    min: 0,
    max: MAX_CENTS,
    fieldName: 'openingFloatCents',
  });
  if (!parsed.ok) {
    throw new InvalidAmountError('openingFloatCents');
  }

  if (!hasPermission(actor, 'shift:open')) return { ok: false, code: 'FORBIDDEN' };
  const clock = opts.clock ?? (() => new Date());
  const idGenerator = opts.idGenerator ?? randomUUID;
  const repo = new ShiftsRepository(db);
  try {
    const shiftId = idGenerator();
    // P1-5: the opening cash float is money in the drawer — the shift row and
    // its sealed record are written in one transaction.
    db.transaction(() => {
      repo.openShift(shiftId, actor.id, parsed.value, formatAlgiersStampFromDate(clock(), true));
      appendFromActor(db, {
        actor: actor?.username || actor?.fullName || String(actor?.id ?? 'system'),
        action: 'SHIFT_OPENED',
        entityType: 'shift',
        entityId: shiftId,
        details: { openingFloat: parsed.value / 100, cashierId: actor?.id ?? null },
      });
    })();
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
function canAccessOtherCashierShift(actor) {
  const roleName = typeof actor?.role === 'string' ? actor.role : actor?.role?.name;
  return roleName === 'admin' || roleName === 'manager';
}

function isShiftOwnerOrSupervisor(shift, actor) {
  if (canAccessOtherCashierShift(actor)) return true;
  const actorId = actor?.id ?? actor?.uid;
  if (actorId === undefined || actorId === null) return false;
  return Number(shift.cashier_user_id) === Number(actorId);
}

function recordCashEvent(db, actor, shiftId, type, amountCents, reason, opts = {}) {
  if (typeof type !== 'string' || !['cash_in', 'cash_out'].includes(type)) {
    throw new InvalidInputError('INVALID_TYPE', ['cash_in', 'cash_out']);
  }
  const parsed = parseCents(amountCents, { min: 1, max: MAX_CENTS, fieldName: 'amountCents' });
  if (!parsed.ok) {
    throw new InvalidAmountError('amountCents');
  }

  if (!hasPermission(actor, 'shift:cash_event')) return { ok: false, code: 'FORBIDDEN' };
  const repo = new ShiftsRepository(db);
  const idempotencyKey =
    typeof opts.idempotencyKey === 'string' && opts.idempotencyKey.trim()
      ? opts.idempotencyKey.trim()
      : null;
  if (idempotencyKey) {
    const existing = repo.findCashEventByIdempotencyKey(idempotencyKey);
    if (existing) {
      return {
        ok: true,
        eventId: existing.id,
        documentRef: `SHIFT-EVENT-${existing.id}`,
        alreadyRecorded: true,
      };
    }
  }

  const shift = repo.findById(shiftId);
  if (!shift || shift.status !== 'open') return { ok: false, code: 'SHIFT_NOT_OPEN' };
  if (!isShiftOwnerOrSupervisor(shift, actor)) return { ok: false, code: 'FORBIDDEN' };

  if (type === 'cash_out') {
    const openingFloat = shift.opening_float_cents || 0;
    const cashMovements = repo.sumCashMovementsForShift(shiftId);
    const { cashIn, cashOut } = repo.sumCashEvents(shiftId);
    const availableCashCents = openingFloat + cashMovements + cashIn - cashOut;
    if (parsed.value > availableCashCents) {
      return {
        ok: false,
        code: 'INSUFFICIENT_CASH_FLOAT',
        availableCashCents,
        requestedCents: parsed.value,
      };
    }
  }

  const clock = opts.clock ?? (() => new Date());
  const idGenerator = opts.idGenerator ?? randomUUID;
  const eventId = idGenerator();
  const createdAt = formatAlgiersStampFromDate(clock(), true);
  const docRef = `SHIFT-EVENT-${eventId}`;

  db.transaction(() => {
    repo.recordCashEvent(eventId, shiftId, type, parsed.value, reason, createdAt, idempotencyKey);

    if (hasTable(db, 'ledger')) {
      const isCashIn = type === 'cash_in';
      const descPrefix = isCashIn ? 'إيداع نقدي بالوردية' : 'سحب نقدي من الوردية';
      const description = reason ? `${descPrefix}: ${reason}` : descPrefix;
      postLedgerEntry(
        db,
        [
          {
            account: 'Cash',
            debitCents: isCashIn ? parsed.value : 0,
            creditCents: isCashIn ? 0 : parsed.value,
            documentRef: docRef,
            description,
          },
          {
            account: 'ShiftCashAdjustment',
            debitCents: isCashIn ? 0 : parsed.value,
            creditCents: isCashIn ? parsed.value : 0,
            documentRef: docRef,
            description,
          },
        ],
        createdAt
      );
    }

    // P1-5: cash in/out of the drawer is sealed with the event row itself.
    appendFromActor(db, {
      actor: actor?.username || actor?.fullName || String(actor?.id ?? 'system'),
      action: 'SHIFT_CASH_EVENT',
      entityType: 'shift',
      entityId: shiftId,
      details: {
        type,
        amount: parsed.value / 100,
        reason: reason || null,
        eventId,
        documentRef: docRef,
      },
    });
  })();

  return { ok: true, eventId, documentRef: docRef };
}

/**
 * @param {import('better-sqlite3').Database} db @param {AuthenticatedUser} actor
 * @param {string} shiftId @param {number} openingFloatCents @param {number} actualCashCents
 * @param {{ clock?: () => Date }} [opts]
 */
function closeShift(db, actor, shiftId, openingFloatCents, actualCashCents, opts = {}) {
  const parsed = parseCents(actualCashCents, {
    min: 0,
    max: MAX_CENTS,
    fieldName: 'actualCashCents',
  });
  if (!parsed.ok) {
    throw new InvalidAmountError('actualCashCents');
  }

  if (!hasPermission(actor, 'shift:close')) return { ok: false, code: 'FORBIDDEN' };

  const clock = opts.clock ?? (() => new Date());
  const repo = new ShiftsRepository(db);

  const run = db.transaction(() => {
    const shift = repo.findById(shiftId);
    if (!shift) return { ok: false, code: 'SHIFT_NOT_FOUND' };
    if (!isShiftOwnerOrSupervisor(shift, actor)) return { ok: false, code: 'FORBIDDEN' };

    openingFloatCents = shift.opening_float_cents;

    const salesCount = repo.countSalesForShift(shiftId);
    const cashierFullName = repo.findCashierFullName(shift.cashier_user_id);
    const cashMovementsCents = repo.sumCashMovementsForShift(shiftId);
    const sumSalesCents = repo.sumSalesForShift(shiftId);

    const buildReport = (expectedCashCents, actualCents, differenceCents, closedAt) => {
      let breakdown = null;
      let profitability = null;
      let oversoldSummary = null;
      try {
        breakdown = repo.getShiftReconciliation(shiftId);
      } catch {
        breakdown = null;
      }
      try {
        profitability = repo.getShiftProfitability(shiftId);
      } catch {
        profitability = null;
      }
      try {
        oversoldSummary = repo.getShiftOversoldSummary(shiftId);
      } catch {
        oversoldSummary = null;
      }

      return {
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
        breakdown: breakdown || {
          openingCashCents: openingFloatCents,
          cashSalesCents: sumSalesCents,
          customerPaymentsCents: 0,
          cashInEventsCents: 0,
          supplierPaymentsCents: 0,
          expensesCents: 0,
          cashReturnsCents: 0,
          expectedCashCents,
        },
        profitability: profitability || {
          revenueCents: sumSalesCents,
          cogsCents: 0,
          grossProfitCents: sumSalesCents,
          expensesCents: 0,
          netProfitCents: sumSalesCents,
          grossMarginPercent: 100,
          netMarginPercent: 100,
        },
        oversoldSummary: oversoldSummary || {
          oversoldSalesCount: 0,
          oversoldItemsCount: 0,
          totalOversoldQty: 0,
          hasZeroCostOversold: false,
          items: [],
        },
      };
    };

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
    const differenceCents = parsed.value - expectedCashCents;

    let enforceShiftBalance = false;
    try {
      const policyRow = db
        .prepare("SELECT value FROM settings WHERE key = 'enforceShiftBalance'")
        .get();
      enforceShiftBalance = policyRow?.value === 'true' || policyRow?.value === '1';
    } catch {
      // ignore if minimal unit test DB lacks settings table
    }
    if (enforceShiftBalance && differenceCents !== 0) {
      return {
        ok: false,
        code: 'SHIFT_BALANCE_MISMATCH',
        error: 'يجب تطابق النقد الفعلي مع النقد المتوقع في الصندوق قبل إغلاق الوردية',
        expectedCashCents,
        actualCashCents: parsed.value,
        differenceCents,
      };
    }

    const closedAt = formatAlgiersStampFromDate(clock(), true);

    const changed = repo.closeShift(
      shiftId,
      expectedCashCents,
      parsed.value,
      differenceCents,
      closedAt
    );
    if (changed === 0) {
      return {
        ok: true,
        alreadyClosed: true,
        zReport: buildReport(expectedCashCents, parsed.value, differenceCents, closedAt),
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
            account: 'Cash',
            debitCents: differenceCents > 0 ? differenceCents : 0,
            creditCents: differenceCents < 0 ? -differenceCents : 0,
            documentRef: `SHIFT-${shiftId}`,
            description: 'Cash drawer adjustment to actual count',
          },
        ],
        closedAt
      );
    }

    // P1-1: revoking the cashier's sessions inside the close transaction ensures
    // a closed shift terminates that cashier's active tokens without locking out
    // managers or owners completing EOD work.
    if (shift.cashier_user_id !== null && shift.cashier_user_id !== undefined) {
      let shiftOwnerRole = null;
      if (hasTable(db, 'roles')) {
        const ownerRow = /** @type {{ role_name?: string } | undefined} */ (
          db
            .prepare(
              `SELECT r.name AS role_name
               FROM users u
               JOIN roles r ON r.id = u.role_id
               WHERE u.id = ?`
            )
            .get(shift.cashier_user_id)
        );
        shiftOwnerRole = ownerRow?.role_name || null;
      } else if (hasColumn(db, 'users', 'role')) {
        const ownerRow = /** @type {{ role?: string } | undefined} */ (
          db.prepare('SELECT role FROM users WHERE id = ?').get(shift.cashier_user_id)
        );
        shiftOwnerRole = ownerRow?.role || null;
      }

      if (shiftOwnerRole === 'cashier') {
        if (hasTable(db, 'sessions')) {
          revokeUserSessions(db, shift.cashier_user_id);
        }
        if (hasColumn(db, 'users', 'token_version')) {
          db.prepare(
            'UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
          ).run(shift.cashier_user_id);
        }
      }
    }

    // P1-5: closing settles the drawer — sealed with the expected/actual cash
    // and the difference, inside the same close transaction.
    appendFromActor(db, {
      actor: actor?.username || actor?.fullName || String(actor?.id ?? 'system'),
      action: 'SHIFT_CLOSED',
      entityType: 'shift',
      entityId: shiftId,
      details: {
        expectedCash: expectedCashCents / 100,
        actualCash: parsed.value / 100,
        difference: differenceCents / 100,
        cashierId: shift.cashier_user_id ?? null,
      },
    });

    return {
      ok: true,
      alreadyClosed: false,
      zReport: buildReport(expectedCashCents, parsed.value, differenceCents, closedAt),
    };
  });

  return run();
}

module.exports = {
  openShift,
  recordCashEvent,
  closeShift,
  InvalidAmountError,
  InvalidInputError,
};
