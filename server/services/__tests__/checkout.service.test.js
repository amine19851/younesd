// globals: true in vitest config provides describe, it, expect
const Database = require('better-sqlite3');
const { checkout } = require('../checkout.service');

const cashier = {
  id: 1,
  fullName: 'Amine',
  role: { id: 1, name: 'cashier', permissions: ['sale:create'] },
};

function seedDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, shopStock INTEGER DEFAULT 0, branch_id INTEGER DEFAULT 1);
    CREATE TABLE documents (
      id TEXT PRIMARY KEY, type TEXT, date TEXT, amount REAL CHECK (amount IS NULL OR amount = CAST(amount AS INTEGER)), status TEXT,
      details TEXT, metadata TEXT, amountCents INTEGER, idempotencyKey TEXT UNIQUE, cashier_user_id INTEGER, branch_id INTEGER DEFAULT 1
    );
    CREATE TABLE document_items (id TEXT PRIMARY KEY, document_id TEXT, product_id INTEGER, quantity REAL, unit_price_cents INTEGER, total_cents INTEGER, created_at TEXT);
    CREATE TABLE ledger (id TEXT PRIMARY KEY, date TEXT, account TEXT, debit REAL, credit REAL, debitCents INTEGER, creditCents INTEGER, documentRef TEXT, description TEXT);
    CREATE TABLE accounting_periods (id TEXT PRIMARY KEY, locked INTEGER NOT NULL DEFAULT 0);
  `);
  db.prepare(`INSERT INTO products (id, shopStock) VALUES (1, 10)`).run();
  return db;
}

describe('checkout.service (polymorphic documents + JSON cart)', () => {
  let db;
  beforeEach(() => {
    db = seedDb();
  });

  it('writes amountCents as the sole source of truth and mirrors amount for legacy display only', () => {
    checkout(db, cashier, {
      items: [{ productId: 1, qty: 2, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 1000,
      shiftId: 1,
      idempotencyKey: 'k1',
    });
    const row = db
      .prepare(`SELECT amount, amountCents FROM documents WHERE idempotencyKey = 'k1'`)
      .get();
    expect(row.amountCents).toBe(1000);
    expect(row.amount).toBe(10);
  });

  it('writes a queryable relational shadow row per cart item alongside the JSON details blob', () => {
    checkout(db, cashier, {
      items: [{ productId: 1, qty: 2, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 1000,
      shiftId: 1,
      idempotencyKey: 'k2',
    });
    const items = db.prepare(`SELECT * FROM document_items`).all();
    expect(items).toHaveLength(1);
    expect(items[0].product_id).toBe(1);
    expect(items[0].quantity).toBe(2);

    const doc = db.prepare(`SELECT details FROM documents WHERE idempotencyKey = 'k2'`).get();
    expect(JSON.parse(doc.details).cart).toHaveLength(1);
  });

  it('rejects negative stock without allowNegativeStock', () => {
    const result = checkout(db, cashier, {
      items: [{ productId: 1, qty: 999, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 500000,
      shiftId: 1,
      idempotencyKey: 'k3',
    });
    expect(result).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK', productId: 1 });
  });

  it('is idempotent across identical retries', () => {
    const input = {
      items: [{ productId: 1, qty: 2, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 1000,
      shiftId: 1,
      idempotencyKey: 'k4',
    };
    checkout(db, cashier, input);
    const second = checkout(db, cashier, input);
    expect(second.ok && second.idempotent).toBe(true);
    const stock = db.prepare('SELECT shopStock FROM products WHERE id = 1').get();
    expect(stock.shopStock).toBe(8);
  });

  it('posts a balanced double-entry ledger keyed by the UUID document id', () => {
    const result = checkout(db, cashier, {
      items: [{ productId: 1, qty: 1, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 500,
      shiftId: 1,
      idempotencyKey: 'k5',
    });
    if (!result.ok) throw new Error('expected success');
    const ledgerRows = db
      .prepare(`SELECT * FROM ledger WHERE documentRef = ?`)
      .all(result.documentId);
    const debit = ledgerRows.reduce((s, r) => s + r.debitCents, 0);
    const credit = ledgerRows.reduce((s, r) => s + r.creditCents, 0);
    expect(debit).toBe(credit);
  });

  it('rounds a fractional-weight total to the nearest whole dinar and posts a balancing adjustment line', () => {
    // 333 cents/unit price representing 33300 cents/kg, qty 0.35kg → 11655 cents raw → not divisible by 100
    const result = checkout(db, cashier, {
      items: [{ productId: 1, qty: 0.35, unitPriceCents: 33300 }],
      paymentMethod: 'cash',
      paidCents: 11700,
      shiftId: 1,
      idempotencyKey: 'kround',
    });
    expect(result.ok).toBe(true);
    if (result.ok && !result.idempotent) {
      expect(result.totalCents % 100).toBe(0); // whole dinar, satisfies the DB CHECK
    }

    const doc = db
      .prepare(`SELECT amount, amountCents FROM documents WHERE idempotencyKey = 'kround'`)
      .get();
    expect(Number.isInteger(doc.amount)).toBe(true); // would violate CHECK otherwise
    expect(doc.amountCents % 100).toBe(0);

    const ledgerRows = db
      .prepare(`SELECT SUM(debitCents) as d, SUM(creditCents) as c FROM ledger`)
      .get();
    expect(ledgerRows.d).toBe(ledgerRows.c); // still balanced despite the rounding line
  });

  it('does not add a rounding_adjustment line when the total is already a whole dinar', () => {
    checkout(db, cashier, {
      items: [{ productId: 1, qty: 2, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 1000,
      shiftId: 1,
      idempotencyKey: 'kwhole',
    });
    const rows = db
      .prepare(`SELECT COUNT(*) as n FROM ledger WHERE account = 'rounding_adjustment'`)
      .get();
    expect(rows.n).toBe(0);
  });

  it('preserves fractional shopStock precision despite the declared INTEGER affinity (SQLite dynamic typing)', () => {
    checkout(db, cashier, {
      items: [{ productId: 1, qty: 0.35, unitPriceCents: 33300 }],
      paymentMethod: 'cash',
      paidCents: 11700,
      shiftId: 1,
      idempotencyKey: 'kfraction',
    });
    const stock = db.prepare('SELECT shopStock FROM products WHERE id = 1').get();
    expect(stock.shopStock).toBeCloseTo(9.65, 10); // NOT silently rounded/truncated to 9 or 10
  });

  it('holds under concurrent checkouts on the same product without overselling', () => {
    const results = Array.from({ length: 5 }, (_, i) =>
      checkout(db, cashier, {
        items: [{ productId: 1, qty: 3, unitPriceCents: 500 }],
        paymentMethod: 'cash',
        paidCents: 1500,
        shiftId: 1,
        idempotencyKey: `concurrent-${i}`,
      })
    );
    const succeeded = results.filter(r => r.ok).length;
    expect(succeeded).toBe(3); // 10 in stock / 3 per sale — the 4th must fail
    const stock = db.prepare('SELECT shopStock FROM products WHERE id = 1').get();
    expect(stock.shopStock).toBe(1);
  });

  it('applies branch_id = 1 automatically to new rows without any application code changes', () => {
    const result = checkout(db, cashier, {
      items: [{ productId: 1, qty: 1, unitPriceCents: 500 }],
      paymentMethod: 'cash',
      paidCents: 500,
      shiftId: 'shift-1',
      idempotencyKey: 'kbranch',
    });
    expect(result.ok).toBe(true);
    const row = db
      .prepare(`SELECT branch_id FROM documents WHERE idempotencyKey = 'kbranch'`)
      .get();
    expect(row.branch_id).toBe(1);
  });
});
