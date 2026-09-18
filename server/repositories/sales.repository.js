class InsufficientStockError extends Error {
  constructor(productId) {
    super(`Insufficient stock for product ${productId}`);
    this.productId = productId;
  }
}

class DuplicateIdempotencyKeyError extends Error {
  constructor(idempotencyKey) {
    super(`Sale already recorded for idempotency key ${idempotencyKey}`);
    this.idempotencyKey = idempotencyKey;
  }
}

/**
 * @contract Data-access layer over the real polymorphic `documents` table and the
 * real `products` table (column is `shopStock`, not `stock_quantity`).
 * @invariant `amountCents` is the ONLY financial source of truth ever read back.
 *            `amount` (REAL) is written purely as a legacy display mirror.
 * @invariant `shopStock` is declared INTEGER in the schema but holds fractional
 *            quantities via SQLite type affinity (REAL storage class) — never CAST
 *            or round it; pass values straight through.
 * @invariant Cart items are persisted twice on purpose: inside `details.cart` (JSON,
 *            for backward-compatible UI reads) AND relationally in `document_items`.
 */
class SalesRepository {
  constructor(db) {
    this.db = db;
  }

  findByIdempotencyKey(idempotencyKey) {
    return this.db
      .prepare(`SELECT id FROM documents WHERE idempotencyKey = ? AND type = 'sale'`)
      .get(idempotencyKey);
  }

  /** @invariant Throws InsufficientStockError before any row is written if `allowNegative` is false. */
  decrementStock(productId, qty, allowNegative) {
    const result = this.db
      .prepare(
        `UPDATE products SET shopStock = shopStock - ?
         WHERE id = ? AND (shopStock >= ? OR ? = 1)`
      )
      .run(qty, productId, qty, allowNegative ? 1 : 0);

    if (result.changes === 0) throw new InsufficientStockError(productId);
  }

  insertSaleDocument(args) {
    try {
      this.db
        .prepare(
          `INSERT INTO documents
             (id, type, date, amount, status, details, metadata, amountCents, idempotencyKey, cashier_user_id)
           VALUES (@id, 'sale', @createdAt, @legacyAmount, 'posted', @detailsJson, @metadataJson, @amountCents, @idempotencyKey, @cashierUserId)`
        )
        .run({
          id: args.id,
          createdAt: args.createdAt,
          legacyAmount: args.amountCents / 100, // whole dinar, guaranteed by roundToWholeDinar upstream
          detailsJson: JSON.stringify({
            cart: args.cart,
            paymentMethod: args.paymentMethod,
            changeCents: args.changeCents,
            paidCents: args.paidCents,
          }),
          metadataJson: JSON.stringify({ shiftId: args.shiftId, customerId: args.customerId }),
          amountCents: args.amountCents,
          idempotencyKey: args.idempotencyKey,
          cashierUserId: args.cashierUserId,
        });
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.includes('UNIQUE constraint failed') &&
        err.message.includes('idempotencyKey')
      ) {
        throw new DuplicateIdempotencyKeyError(args.idempotencyKey);
      }
      throw err;
    }
  }

  /** Relational shadow copy — the queryable source of truth for COGS/FEFO/reporting. */
  insertSaleItemsShadow(documentId, items, idGenerator, createdAt) {
    const insert = this.db.prepare(
      `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of items) {
      insert.run(
        idGenerator(),
        documentId,
        item.productId,
        item.qty,
        item.unitPriceCents,
        item.totalCents,
        createdAt
      );
    }
  }
}

module.exports = {
  InsufficientStockError,
  DuplicateIdempotencyKeyError,
  SalesRepository,
};
