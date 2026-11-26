/**
 * @module checkout.service
 * @description Standalone transactional checkout service used by isolated fractional-ledger
 * unit tests (`server/__tests__/checkoutFractionalLedger.test.js` & `checkout.service.test.js`).
 * Note: Production HTTP endpoint `POST /api/checkout` routes through `server/services/posService.js`
 * (`createSale`), which handles composite products, FEFO batch allocation, credit markup, and POS receipts.
 */
const { randomUUID } = require('crypto');
const {
  SalesRepository,
  DuplicateIdempotencyKeyError,
  InsufficientStockError,
} = require('../repositories/sales.repository');
const { roundToWholeDinar } = require('../lib/cashRounding');
const { postLedgerEntry } = require('./ledger.service');
const { hasPermission } = require('./auth.service');

function checkout(db, actor, input, opts = {}) {
  if (!hasPermission(actor, 'sale:create')) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  const clock = opts.clock || (() => new Date());
  const idGenerator = opts.idGenerator || randomUUID;
  const repo = new SalesRepository(db);

  const existing = repo.findByIdempotencyKey(input.idempotencyKey);
  if (existing) {
    return { ok: true, documentId: existing.id, idempotent: true };
  }

  const run = db.transaction(() => {
    for (const item of input.items) {
      repo.decrementStock(item.productId, item.qty, opts.allowNegativeStock || false);
    }

    const lineItems = input.items.map(item => ({
      ...item,
      totalCents: Math.round(item.qty * item.unitPriceCents),
    }));
    const rawTotalCents = lineItems.reduce((sum, i) => sum + i.totalCents, 0);
    const { settledCents: totalCents, adjustmentCents } = roundToWholeDinar(rawTotalCents);

    const changeCents = Math.max(0, input.paidCents - totalCents);
    const now = clock();
    const documentId = idGenerator();

    try {
      repo.insertSaleDocument({
        id: documentId,
        amountCents: totalCents,
        paidCents: input.paidCents,
        changeCents,
        paymentMethod: input.paymentMethod,
        customerId: input.customerId || null,
        cashierUserId: actor.id,
        shiftId: input.shiftId,
        idempotencyKey: input.idempotencyKey,
        createdAt: now.toISOString(),
        cart: input.items,
      });
    } catch (err) {
      if (err instanceof DuplicateIdempotencyKeyError) {
        const winner = repo.findByIdempotencyKey(input.idempotencyKey);
        if (winner) return { ok: true, documentId: winner.id, idempotent: true };
      }
      throw err;
    }

    repo.insertSaleItemsShadow(documentId, lineItems, idGenerator, now.toISOString());

    const ledgerLines = [
      {
        account: 'revenue',
        debitCents: 0,
        creditCents: rawTotalCents,
        documentRef: documentId,
        description: `Sale by ${actor.fullName}`,
      },
      {
        account: input.paymentMethod === 'credit' ? 'receivable' : 'cash',
        debitCents: totalCents,
        creditCents: 0,
        documentRef: documentId,
        description: 'Sale settlement',
      },
    ];
    if (adjustmentCents !== 0) {
      ledgerLines.push({
        account: 'rounding_adjustment',
        debitCents: adjustmentCents < 0 ? -adjustmentCents : 0,
        creditCents: adjustmentCents > 0 ? adjustmentCents : 0,
        documentRef: documentId,
        description: 'Cash rounding to nearest whole dinar',
      });
    }

    postLedgerEntry(db, ledgerLines, now.toISOString());

    return {
      ok: true,
      documentId,
      totalCents,
      changeCents,
      roundingAdjustmentCents: adjustmentCents,
      idempotent: false,
    };
  });

  try {
    return run();
  } catch (err) {
    if (
      err instanceof InsufficientStockError ||
      err.name === 'InsufficientStockError' ||
      err.message.includes('Insufficient stock')
    ) {
      return { ok: false, code: 'INSUFFICIENT_STOCK', productId: err.productId };
    }
    throw err;
  }
}

module.exports = {
  checkout,
};
