// @ts-check

/**
 * @typedef {Object} ShiftRow
 * @property {string} id
 * @property {number} cashier_user_id
 * @property {number} opening_float_cents
 * @property {string} status
 */

class ShiftAlreadyOpenError extends Error {
  /** @param {number} cashierUserId */
  constructor(cashierUserId) {
    super(`Cashier ${cashierUserId} already has an open shift`);
  }
}

/**
 * @contract Data access for shift lifecycle. `documents.metadata.shiftId` (JSON) links
 * back to sales — deliberately not a real column yet, so aggregation uses `json_extract`.
 */
class ShiftsRepository {
  /** @param {import('better-sqlite3').Database} db */
  constructor(db) {
    this.db = db;
  }

  /** @param {number} cashierUserId @returns {ShiftRow & { cashier_name: string } | undefined} */
  findOpenShiftForCashier(cashierUserId) {
    return /** @type {ShiftRow & { cashier_name: string } | undefined} */ (
      this.db
        .prepare(
          `SELECT s.id, s.cashier_user_id, s.opening_float_cents, s.status, s.opened_at, u.full_name as cashier_name FROM shifts s JOIN users u ON u.id = s.cashier_user_id WHERE s.cashier_user_id = ? AND s.status = 'open'`
        )
        .get(cashierUserId)
    );
  }

  /** @param {string} shiftId @returns {ShiftRow | undefined} */
  findById(shiftId) {
    return /** @type {ShiftRow | undefined} */ (
      this.db
        .prepare(
          `SELECT id, cashier_user_id, opening_float_cents, status, opened_at, closed_at, expected_cash_cents, actual_cash_cents, difference_cents FROM shifts WHERE id = ?`
        )
        .get(shiftId)
    );
  }

  /**
   * @param {string} id @param {number} cashierUserId
   * @param {number} openingFloatCents @param {string} openedAt
   */
  openShift(id, cashierUserId, openingFloatCents, openedAt) {
    if (this.findOpenShiftForCashier(cashierUserId)) throw new ShiftAlreadyOpenError(cashierUserId);
    this.db
      .prepare(
        `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at) VALUES (?, ?, ?, 'open', ?)`
      )
      .run(id, cashierUserId, openingFloatCents, openedAt);
  }

  /**
   * @param {string} id @param {string} shiftId @param {'cash_in'|'cash_out'} type
   * @param {number} amountCents @param {string} reason @param {string} createdAt
   */
  recordCashEvent(id, shiftId, type, amountCents, reason, createdAt) {
    this.db
      .prepare(
        `INSERT INTO shift_cash_events (id, shift_id, type, amount_cents, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, shiftId, type, amountCents, reason, createdAt);
  }

  /** @param {string} shiftId @returns {number} */
  sumCashMovementsForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.debitCents, ROUND(l.debit*100)) - COALESCE(l.creditCents, ROUND(l.credit*100))), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.status IN ('posted', 'completed', 'مكتمل')
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    return row.total;
  }

  /** @param {string} shiftId @returns {number} */
  sumSalesForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(amountCents, ROUND(amount*100))), 0) as total FROM documents
         WHERE type = 'sale' AND status = 'posted'
           AND json_extract(metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    return row.total;
  }

  /** @param {string} shiftId @returns {{ cashIn: number, cashOut: number }} */
  sumCashEvents(shiftId) {
    const row = /** @type {{ cash_in: number, cash_out: number }} */ (
      this.db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN type='cash_in' THEN amount_cents ELSE 0 END),0) as cash_in,
                  COALESCE(SUM(CASE WHEN type='cash_out' THEN amount_cents ELSE 0 END),0) as cash_out
           FROM shift_cash_events WHERE shift_id = ?`
        )
        .get(shiftId)
    );
    return { cashIn: row.cash_in, cashOut: row.cash_out };
  }

  /** @param {string} shiftId @returns {number} */
  countSalesForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as n FROM documents WHERE type='sale' AND status='posted' AND json_extract(metadata,'$.shiftId') = ?`
      )
      .get(shiftId);
    return row.n;
  }

  /** @param {number} userId @returns {string} */
  findCashierFullName(userId) {
    const row = this.db.prepare(`SELECT full_name FROM users WHERE id = ?`).get(userId);
    return row ? row.full_name : 'غير معروف';
  }

  /**
   * @param {string} shiftId @param {number} expectedCashCents @param {number} actualCashCents
   * @param {number} differenceCents @param {string} closedAt
   * @returns {number} rows changed — 0 means it was already closed (caller must not re-post ledger)
   */
  closeShift(shiftId, expectedCashCents, actualCashCents, differenceCents, closedAt) {
    const result = this.db
      .prepare(
        `UPDATE shifts SET status='closed', expected_cash_cents=?, actual_cash_cents=?, difference_cents=?, closed_at=?
         WHERE id = ? AND status = 'open'`
      )
      .run(expectedCashCents, actualCashCents, differenceCents, closedAt, shiftId);
    return result.changes;
  }
}

module.exports = { ShiftsRepository, ShiftAlreadyOpenError };
