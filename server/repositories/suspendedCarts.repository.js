// @ts-check
class SuspendedCartsRepository {
  /** @param {import('better-sqlite3').Database} db */
  constructor(db) {
    this.db = db;
  }

  create(id, cart, customerId, cashierUserId, note, createdAt, extras = {}) {
    const detailsPayload = { cart, note };
    if (extras.globalDiscount !== undefined) detailsPayload.globalDiscount = extras.globalDiscount;
    if (extras.paymentMethod !== undefined) detailsPayload.paymentMethod = extras.paymentMethod;
    if (extras.isReturnMode !== undefined)
      detailsPayload.isReturnMode = Boolean(extras.isReturnMode);
    if (extras.linkedOriginalDocId !== undefined && extras.linkedOriginalDocId !== null)
      detailsPayload.linkedOriginalDocId = String(extras.linkedOriginalDocId);
    this.db
      .prepare(
        `
      INSERT INTO documents (id, type, date, status, details, metadata, cashier_user_id)
      VALUES (?, 'suspended_sale', ?, 'suspended', ?, ?, ?)
    `
      )
      .run(
        id,
        createdAt,
        JSON.stringify(detailsPayload),
        JSON.stringify({ customerId }),
        cashierUserId
      );
  }

  listOpen() {
    return this.db
      .prepare(
        `SELECT id, date, details, metadata, cashier_user_id FROM documents WHERE type='suspended_sale' AND status='suspended' ORDER BY date DESC`
      )
      .all();
  }

  findById(id) {
    return this.db
      .prepare(
        `SELECT id, status, details, metadata, cashier_user_id FROM documents WHERE id = ? AND type='suspended_sale'`
      )
      .get(id);
  }

  /** @returns {number} rows changed — 0 means it was already resolved (guard against double resume/cancel races) */
  markStatus(id, status, expectedCurrentStatus) {
    const result = this.db
      .prepare(
        `UPDATE documents SET status = ? WHERE id = ? AND type='suspended_sale' AND status = ?`
      )
      .run(status, id, expectedCurrentStatus);
    return result.changes;
  }
}
module.exports = { SuspendedCartsRepository };
