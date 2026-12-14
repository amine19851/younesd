import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-cumul-stock-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

describe('POS Checkout Cumulative Stock Guard & Concurrency (Wave N0)', () => {
  let app;
  let db;
  let testServer;
  let baseUrl;
  let token;

  beforeAll(async () => {
    const serverModule = await import('../index.js');
    const resolved = serverModule.default || serverModule;
    app = resolved.app;
    db = resolved.db;

    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    expect(db.name).not.toContain('SuperPOS_home');

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    token = jwt.sign({ uid: 1, username: 'admin', role: 'admin' }, process.env.JWT_SECRET);
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      db.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM product_daily_sales').run();
    db.prepare('DELETE FROM products').run();
  });

  function insertProduct({
    name,
    barcode,
    shopStock,
    buyPrice = 100,
    sellPrice = 200,
    unitType = 'pcs',
    metadata = null,
  }) {
    const buyCents = Math.round(buyPrice * 100);
    const sellCents = Math.round(sellPrice * 100);
    const info = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, unitType, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(name, barcode, buyPrice, sellPrice, buyCents, sellCents, shopStock, unitType, metadata);
    return Number(info.lastInsertRowid);
  }

  async function postCheckout(body) {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  it('1. rejects duplicate normal cart lines exceeding stock cumulatively (atomic rollback)', async () => {
    const prodId = insertProduct({ name: 'حليب مكرر', barcode: 'DUP-1001', shopStock: 5 });

    const { status, data } = await postCheckout({
      cart: [
        { id: prodId, qty: 4 },
        { id: prodId, qty: 4 },
      ],
      paymentMethod: 'cash',
      amountPaid: 1600,
      idempotencyKey: 'cumul-dup-id-' + Date.now(),
    });

    expect(status).toBe(409);
    expect(data.code).toBe('INSUFFICIENT_STOCK');
    expect(data.available).toBe(1);
    expect(data.requested).toBe(4);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(5);
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
    expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(0);
  });

  it('2. rejects duplicate cart lines mixed by id and barcode with atomic rollback', async () => {
    const barcode = 'MIX-2002';
    const prodId = insertProduct({ name: 'زيت مائدة', barcode, shopStock: 5 });

    const { status, data } = await postCheckout({
      cart: [
        { id: prodId, qty: 3 },
        { barcode, qty: 3 },
      ],
      paymentMethod: 'cash',
      amountPaid: 1200,
      idempotencyKey: 'cumul-mix-id-bar-' + Date.now(),
    });

    expect(status).toBe(409);
    expect(data.code).toBe('INSUFFICIENT_STOCK');
    expect(data.available).toBe(2);
    expect(data.requested).toBe(3);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(5);
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
    expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(0);
  });

  it('3. rejects composite line followed by normal line sharing the same component when cumulative exceeds stock', async () => {
    const compAId = insertProduct({ name: 'مكون أ', barcode: 'COMP-A-3', shopStock: 5 });
    const bundleId = insertProduct({
      name: 'باقة أ',
      barcode: 'BNDL-A-3',
      shopStock: 0,
      buyPrice: 200,
      sellPrice: 400,
      metadata: JSON.stringify({
        isComposite: true,
        components: [{ productId: compAId, quantity: 2 }],
      }),
    });

    const { status, data } = await postCheckout({
      cart: [
        { id: bundleId, qty: 2 }, // consumes 4 of compA (1 remaining)
        { id: compAId, qty: 2 }, // needs 2 > 1 remaining
      ],
      paymentMethod: 'cash',
      amountPaid: 1200,
      idempotencyKey: 'cumul-comp-first-' + Date.now(),
    });

    expect(status).toBe(409);
    expect(data.code).toBe('INSUFFICIENT_STOCK');
    expect(data.available).toBe(1);
    expect(data.requested).toBe(2);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      5
    );
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
  });

  it('4. rejects normal line followed by composite line sharing the same component when cumulative exceeds stock', async () => {
    const compAId = insertProduct({ name: 'مكون ب', barcode: 'COMP-A-4', shopStock: 5 });
    const bundleId = insertProduct({
      name: 'باقة ب',
      barcode: 'BNDL-A-4',
      shopStock: 0,
      buyPrice: 200,
      sellPrice: 400,
      metadata: JSON.stringify({
        isComposite: true,
        components: [{ productId: compAId, quantity: 2 }],
      }),
    });

    const { status, data } = await postCheckout({
      cart: [
        { id: compAId, qty: 2 }, // consumes 2 of compA (3 remaining)
        { id: bundleId, qty: 2 }, // needs 4 > 3 remaining
      ],
      paymentMethod: 'cash',
      amountPaid: 1200,
      idempotencyKey: 'cumul-norm-first-' + Date.now(),
    });

    expect(status).toBe(409);
    expect(data.code).toBe('INSUFFICIENT_STOCK');
    expect(data.available).toBe(3);
    expect(data.requested).toBe(4);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      5
    );
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
  });

  it('5. rejects composite product containing repeated component productId exceeding stock', async () => {
    const compAId = insertProduct({ name: 'مكون متكرر', barcode: 'COMP-A-5', shopStock: 5 });
    const bundleId = insertProduct({
      name: 'باقة مكررة',
      barcode: 'BNDL-DUP-5',
      shopStock: 0,
      buyPrice: 600,
      sellPrice: 1200,
      metadata: JSON.stringify({
        isComposite: true,
        components: [
          { productId: compAId, quantity: 3 },
          { productId: compAId, quantity: 3 },
        ],
      }),
    });

    const { status, data } = await postCheckout({
      cart: [{ id: bundleId, qty: 1 }],
      paymentMethod: 'cash',
      amountPaid: 1200,
      idempotencyKey: 'cumul-dup-comp-' + Date.now(),
    });

    expect(status).toBe(409);
    expect(data.code).toBe('INSUFFICIENT_STOCK');
    expect(data.available).toBe(2);
    expect(data.requested).toBe(3);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      5
    );
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
  });

  it('6. allows exact fractional scale quantities summing to stock without IEEE-754 false rejection', async () => {
    const scaleProdId = insertProduct({
      name: 'موز بالكيلو',
      barcode: '2000010000000',
      shopStock: 1,
      unitType: 'kilo',
      buyPrice: 200,
      sellPrice: 300,
    });

    const { status, data } = await postCheckout({
      cart: [
        { id: scaleProdId, qty: 0.3, isScale: true },
        { id: scaleProdId, qty: 0.3, isScale: true },
        { id: scaleProdId, qty: 0.4, isScale: true },
      ],
      paymentMethod: 'cash',
      amountPaid: 300,
      idempotencyKey: 'cumul-scale-exact-' + Date.now(),
    });

    expect(status).toBe(200);
    expect(data.success).toBe(true);
    const finalStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(scaleProdId).shopStock;
    expect(Math.abs(finalStock)).toBeLessThan(1e-6);
  });

  it('7. concurrency: two simultaneous checkouts for qty 4 on stock 5 succeed once and reject once with 409', async () => {
    const prodId = insertProduct({ name: 'منتج تزامن', barcode: 'CONC-7007', shopStock: 5 });

    const [resA, resB] = await Promise.all([
      postCheckout({
        cart: [{ id: prodId, qty: 4 }],
        paymentMethod: 'cash',
        amountPaid: 800,
        idempotencyKey: 'conc-a-' + Date.now(),
      }),
      postCheckout({
        cart: [{ id: prodId, qty: 4 }],
        paymentMethod: 'cash',
        amountPaid: 800,
        idempotencyKey: 'conc-b-' + Date.now(),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const failed = resA.status === 409 ? resA.data : resB.data;
    expect(failed.code).toBe('INSUFFICIENT_STOCK');

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(1);
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(1);
    const ledgerSum = db
      .prepare('SELECT COALESCE(SUM(qty_change), 0) as s FROM stock_ledger WHERE product_id = ?')
      .get(prodId).s;
    expect(ledgerSum).toBe(-4);
  });
});
