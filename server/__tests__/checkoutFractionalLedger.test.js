const { db } = require('../db'); // actually tests often import the initialized db, but since vitest runs in parallel with isolated dbDir, we should just import the server db
const { checkout } = require('../services/checkout.service');

describe('Checkout Ledger Fractional Logic', () => {
  beforeAll(() => {
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM products').run();

    // Create product
    db.prepare(
      "INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (1, 'Test Fractional', 100, 333, 'FRACT-1', 100, 0)"
    ).run();

    db.prepare(
      `INSERT OR IGNORE INTO shifts (id, cashier_user_id, opened_at, opening_float_cents) VALUES ('shift-1', 1, '2026-01-01', 500000)`
    ).run();
  });

  afterAll(() => {
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM shifts').run();
  });

  it('posts a fractional revenue line to the ledger without violating the whole-dinar CHECK constraint', () => {
    const cashier = { id: 1, fullName: 'Test Cashier', role: { permissions: ['*'] } };

    const result = checkout(db, cashier, {
      items: [{ productId: 1, qty: 0.35, unitPriceCents: 33300 }], // 11655 cents raw — not a whole dinar
      paymentMethod: 'cash',
      paidCents: 11700,
      shiftId: 'shift-1',
      idempotencyKey: 'kledgercheck',
    });

    console.log(result);
    expect(result.ok).toBe(true);

    const revenueLine = db
      .prepare(
        `SELECT debit, credit, debitCents, creditCents FROM ledger WHERE account = 'revenue' ORDER BY id DESC LIMIT 1`
      )
      .get();
    expect(revenueLine.creditCents).toBe(11655); // exact, unrounded — the real source of truth
    expect(Number.isInteger(revenueLine.credit)).toBe(true); // legacy mirror always whole, satisfies CHECK
  });
});
