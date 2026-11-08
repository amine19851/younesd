import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-refund-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('M4 Refund Parity', () => {
  let testServer;
  let baseUrl;
  let token;
  let productId;

  beforeAll(async () => {
    console.log('[ISOLATION] db.name:', db.name);
    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    expect(db.name).not.toContain('SuperPOS_home');
    expect(db.name).not.toContain('SuperPOS_wt_cogs_1');

    // Start local HTTP server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    token = jwt.sign({ uid: 1, username: 'admin', role: 'admin' }, process.env.JWT_SECRET);

    const uniqueBarcode = 'REF123-' + Date.now();
    const info = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Test Refund Product', 10, 20, uniqueBarcode, 100, 0);
    productId = info.lastInsertRowid;
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    db.close();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. New sale with global discount -> full return refunds exactly effectiveLineTotalCents', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 10,
        amountPaid: 50,
        idempotencyKey: 'test-chk-1-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    if (checkoutRes.status !== 200) console.error(checkoutBody);
    expect(checkoutRes.status).toBe(200);

    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 3 }],
        idempotencyKey: 'test-ret-1-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    if (returnRes.status !== 200) console.error(returnBody);
    expect(returnRes.status).toBe(200);

    const returnDetails = returnBody.document.details;
    const itemRefund = returnDetails.items[0];

    expect(itemRefund.lineRefundCents).toBe(5000);
    expect(itemRefund.lineRefund).toBe(50);
  });

  it('2. Partial return (buy 3 discounted, return 1, then return 1 more) -> remainder cents exact', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 1,
        amountPaid: 59,
        idempotencyKey: 'test-chk-2-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutBody.document.id;

    // 59.00 DA is a whole number of dinars, so settlement rounding must NOT
    // touch it: the operator's 1 DA discount survives intact.
    expect(checkoutBody.document.details.settledTotalCents).toBe(5900);
    expect(checkoutBody.document.details.roundingAdjustmentCents).toBe(0);

    // Return 1
    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-1-' + Date.now(),
      }),
    });
    expect(return1Res.status).toBe(200);
    const return1Body = await return1Res.json();
    expect(return1Body.document.details.items[0].lineRefundCents).toBe(2000);

    // Return 2
    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-2-' + Date.now(),
      }),
    });
    expect(return2Res.status).toBe(200);
    const return2Body = await return2Res.json();
    expect(return2Body.document.details.items[0].lineRefundCents).toBe(2000);

    // Return 3
    const return3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-3-' + Date.now(),
      }),
    });
    expect(return3Res.status).toBe(200);
    const return3Body = await return3Res.json();
    expect(return3Body.document.details.items[0].lineRefundCents).toBe(1900);
  });

  it('3. Legacy pre-M2 sale -> falls back to priceCents safely', async () => {
    const legacyTx = db
      .prepare(
        'INSERT INTO transactions (date, type, amount, remainingDebt, method, items) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        new Date().toISOString(),
        'sale',
        40,
        0,
        'cash',
        JSON.stringify([
          {
            id: productId,
            name: 'Legacy',
            qty: 2,
            price: 20,
            priceCents: 2000,
            cost: 10,
            costCents: 1000,
          },
        ])
      );
    const saleId = `RCPT-${legacyTx.lastInsertRowid.toString().padStart(6, '0')}`;

    db.prepare(
      'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      saleId,
      'sale',
      new Date().toISOString(),
      40,
      'completed',
      JSON.stringify({
        cart: [
          {
            id: productId,
            name: 'Legacy',
            qty: 2,
            price: 20,
            priceCents: 2000,
            cost: 10,
            costCents: 1000,
          },
        ],
      }),
      '{}'
    );

    const nowLegacy = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const insLegacyLedger = db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insLegacyLedger.run(`LED-${saleId}-CASH`, nowLegacy, 'Cash', 40, 0, 'Legacy Sale', saleId);
    insLegacyLedger.run(
      `LED-${saleId}-SR`,
      nowLegacy,
      'SalesRevenue',
      0,
      40,
      'Legacy Sale',
      saleId
    );
    insLegacyLedger.run(`LED-${saleId}-COGS`, nowLegacy, 'COGS', 20, 0, 'Legacy COGS', saleId);
    insLegacyLedger.run(
      `LED-${saleId}-INV`,
      nowLegacy,
      'Inventory',
      0,
      20,
      'Legacy Inventory',
      saleId
    );

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-3-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    if (returnRes.status !== 200) console.error(returnBody);
    expect(returnRes.status).toBe(200);

    expect(returnBody.document.details.items[0].lineRefundCents).toBe(2000);
  });

  it('4. Fractional isScale full return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1.5, isScale: true, subtotal: 30 }],
        globalDiscount: 5,
        amountPaid: 25,
        idempotencyKey: 'test-chk-4-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1.5 }],
        idempotencyKey: 'test-ret-4-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.details.items[0].lineRefundCents).toBe(2500);
  });

  it('5. Fractional isScale partial return (0.5 of 1.5 twice)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1.5, isScale: true, subtotal: 30 }],
        globalDiscount: 5,
        amountPaid: 25,
        idempotencyKey: 'test-chk-5-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-1-' + Date.now(),
      }),
    });
    const return1Body = await return1Res.json();
    expect(return1Body.document.details.items[0].lineRefundCents).toBe(900);

    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-2-' + Date.now(),
      }),
    });
    const return2Body = await return2Res.json();
    expect(return2Body.document.details.items[0].lineRefundCents).toBe(800);

    const return3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-3-' + Date.now(),
      }),
    });
    const return3Body = await return3Res.json();
    expect(return3Body.document.details.items[0].lineRefundCents).toBe(800);
  });

  it('6. Single over-return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-6-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 2 }],
        idempotencyKey: 'test-ret-6-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);
  });

  it('7. Cumulative over-return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-7-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-7-1-' + Date.now(),
      }),
    });

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.1 }],
        idempotencyKey: 'test-ret-7-2-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);
  });

  it('8. Duplicate refund replay idempotency & ledger writes', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-8-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const payload = {
      originalDocId: saleId,
      items: [{ productId, returnQty: 1 }],
      refundMethod: 'cash',
      idempotencyKey: 'test-ret-8-' + Date.now(),
    };

    const r1 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    expect(r1.status).toBe(200);

    const r2 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    expect(r2.status).toBe(200);

    const data2 = await r2.json();
    expect(data2.duplicate).toBe(true);

    const docId = data2.document.id;
    const ledgerEntries = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docId);
    expect(ledgerEntries.length).toBe(4);
  });

  it('9. Atomic rollback', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-9-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [
          { productId, returnQty: 1 },
          { productId: 99999, returnQty: 1 },
        ],
        idempotencyKey: 'test-ret-9-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);

    const returnDocs = db.prepare('SELECT * FROM documents WHERE type = ?').all('return');
    const docForThisSale = returnDocs.find(d => JSON.parse(d.details).originalDocId === saleId);
    expect(docForThisSale).toBeUndefined();
  });

  it('10. Duplicate product lines in one sale', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: productId, qty: 1, isScale: false, subtotal: 20 },
          { id: productId, qty: 2, isScale: false, subtotal: 40 },
        ],
        globalDiscount: 6,
        amountPaid: 54,
        idempotencyKey: 'test-chk-10-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 3 }],
        idempotencyKey: 'test-ret-10-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.details.items[0].lineRefundCents).toBe(5400);
  });

  it('11. Adversarial quantities (0, negative, excessive precision, fully returned)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 10, isScale: true, subtotal: 200 }],
        amountPaid: 200,
        idempotencyKey: 'test-chk-11-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    // 0 or negative
    const r1 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: -1 }],
        idempotencyKey: 'test-ret-11-1-' + Date.now(),
      }),
    });
    expect(r1.status).toBe(400); // Invalid return item format

    // excessive precision
    const r2 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 10.001 }],
        idempotencyKey: 'test-ret-11-2-' + Date.now(),
      }),
    });
    expect(r2.status).toBe(400);

    // full return
    const r3 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 10 }],
        idempotencyKey: 'test-ret-11-3-' + Date.now(),
      }),
    });
    expect(r3.status).toBe(200);

    // already fully returned
    const r4 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-11-4-' + Date.now(),
      }),
    });
    expect(r4.status).toBe(400);
  });

  it('12. Fractional drift over 10+ small partial returns (COGS & Revenue precision)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3.333, isScale: true, subtotal: 66.66 }],
        amountPaid: 65,
        idempotencyKey: 'test-chk-12-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    // 66.66 DA cannot be settled at an Algerian till, so the sale is settled
    // at the nearest 5 DA: 65.00. The customer paid 6500 cents, therefore the
    // returns must give back exactly 6500 cents — no more, no less.
    expect(checkoutBody.document.details.settledTotalCents).toBe(6500);
    expect(checkoutBody.document.details.roundingAdjustmentCents).toBe(-166);

    let totalRefunded = 0;
    let totalCogsRefunded = 0;
    for (let i = 0; i < 10; i++) {
      const partQty = i === 9 ? 3.333 - 0.333 * 9 : 0.333;
      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [{ productId, returnQty: partQty }],
          idempotencyKey: `test-ret-12-${i}-` + Date.now(),
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      const item = data.document.details.items[0];
      totalRefunded += item.lineRefundCents;
      totalCogsRefunded += item.lineCogsCents;
    }
    // Zero drift across ten partial returns: the invariant under test is
    // unchanged, only the settled amount moved from 6666 to 6500.
    expect(totalRefunded).toBe(6500);
    // Cost is 10. 10 * 3.333 = 33.33 -> 3333 cents. COGS is not a customer
    // payment, so it is not settlement-rounded.
    expect(totalCogsRefunded).toBe(3333);
  });

  it('13. Every whole-unit partial refund is a whole number of dinars', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 1,
        amountPaid: 59,
        idempotencyKey: 'test-chk-13-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    let sum = 0;
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [{ productId, returnQty: 1 }],
          idempotencyKey: `test-ret-13-${i}-` + Date.now(),
        }),
      });
      expect(res.status).toBe(200);
      const cents = (await res.json()).document.details.items[0].lineRefundCents;
      expect(cents % 100).toBe(0);
      sum += cents;
    }
    expect(sum).toBe(5900);
  });

  it('14. T3: Whole-dinar sale-line allocation prevents fractional returns', async () => {
    // 1. Use existing product (productId) with sellPrice 20
    // 2. Insert second product with sellPrice 10
    const info2 = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Product 2', 5, 10, 'T3-REF-' + Date.now(), 100, 0);
    const prod2 = info2.lastInsertRowid;

    // 3. Checkout
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: productId, qty: 0.983, isScale: true, subtotal: 19.66 },
          { id: prod2, qty: 1, isScale: false, subtotal: 10 },
        ],
        paymentMethod: 'cash',
        amountPaid: 30,
        globalDiscount: 0,
        idempotencyKey: 'test-chk-t3-' + Date.now(),
      }),
    });

    // 4. Prove checkout returns 200
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);

    // 5. Prove
    const details = checkoutBody.document.details;
    expect(details.settledTotalCents).toBe(3000);

    let sumLineTotals = 0;
    const allocs = [];
    details.cart.forEach(item => {
      const lineTotal = item.effectiveLineTotalCents;
      expect(Number.isInteger(lineTotal)).toBe(true);
      expect(lineTotal % 100).toBe(0);
      sumLineTotals += lineTotal;
      allocs.push(lineTotal);
    });
    expect(sumLineTotals).toBe(3000);
    expect(allocs).toEqual([2000, 1000]);

    const saleId = checkoutBody.document.id;
    const stableIdemKey = 'test-ret-t3-' + Date.now();
    const returnPayload = {
      originalDocId: saleId,
      items: [{ productId, returnQty: 0.983 }],
      idempotencyKey: stableIdemKey,
    };

    // 6. Fully return product 1
    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(returnPayload),
    });

    // 7. Prove
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.amount).toBe(20);

    const retItem = returnBody.document.details.items[0];
    expect(retItem.lineRefundCents).toBe(2000);

    const docId = returnBody.document.id;
    const entries = db.prepare('SELECT debit, credit FROM ledger WHERE documentRef = ?').all(docId);
    expect(entries.length).toBe(4);

    let totalDebit = 0;
    let totalCredit = 0;
    entries.forEach(e => {
      expect(Number.isInteger(e.debit)).toBe(true);
      expect(Number.isInteger(e.credit)).toBe(true);
      totalDebit += e.debit;
      totalCredit += e.credit;
    });
    expect(totalDebit).toBe(30);
    expect(totalCredit).toBe(30);

    const stockAfterFirstReturn = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;

    // 8. Replay the exact same return payload
    const replayRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(returnPayload),
    });

    const replayBody = await replayRes.json();
    expect(replayRes.status).toBe(200);
    expect(replayBody.duplicate).toBe(true);
    expect(replayBody.document.id).toBe(docId);

    const entriesAfterReplay = db
      .prepare('SELECT debit, credit FROM ledger WHERE documentRef = ?')
      .all(docId);
    expect(entriesAfterReplay.length).toBe(4);

    const stockAfterReplay = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    expect(stockAfterReplay).toBe(stockAfterFirstReturn);
  });

  it('15. Customer with outstanding debt -> return forces credit and reduces debtCents without ReferenceError', async () => {
    const custInfo = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Debtor Customer', '0555000000', 50, 5000, 0, 0);
    const debtorId = custInfo.lastInsertRowid;

    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        customerId: debtorId,
        idempotencyKey: 'chk-debtor-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'IDEM-DEBT-RETURN-' + Date.now(),
      }),
    });

    const body = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.forcedCreditOverride).toBe(true);

    const updatedCust = db
      .prepare('SELECT currentDebtCents, currentDebt FROM customers WHERE id = ?')
      .get(debtorId);
    expect(updatedCust.currentDebtCents).toBe(3000);
    expect(updatedCust.currentDebt).toBe(30);
  });

  it('16. Duplicate product lines in return request exceeding sold qty -> rejected with 400 and atomic rollback', async () => {
    const custInfo = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('DupReturn Customer', '0555111222', 100, 10000, 0, 0);
    const debtorId = custInfo.lastInsertRowid;

    const prodBefore = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(productId);
    const initialStock = prodBefore.shopStock;

    // Sell 1 unit
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        customerId: debtorId,
        idempotencyKey: 'chk-dup-ret-1-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    const docsCountAfterSale = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const ledgerCountAfterSale = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const stockLedgerCountAfterSale = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    const debtAfterSale = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(debtorId).currentDebtCents;

    expect(stockAfterSale).toBe(initialStock - 1);

    // Attempt return with two lines for the same productId (1 unit each -> total 2, sold was 1)
    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [
          { productId, returnQty: 1 },
          { productId, returnQty: 1 },
        ],
        refundMethod: 'cash',
        idempotencyKey: 'ret-dup-fail-' + Date.now(),
      }),
    });

    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(400);
    expect(returnBody.success).toBe(false);

    // Verify atomic rollback: no new documents, ledger, or stock_ledger entries
    const docsCountAfterReturn = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const ledgerCountAfterReturn = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const stockLedgerCountAfterReturn = db
      .prepare('SELECT COUNT(*) as c FROM stock_ledger')
      .get().c;
    const stockAfterReturn = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    const debtAfterReturn = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(debtorId).currentDebtCents;

    expect(docsCountAfterReturn).toBe(docsCountAfterSale);
    expect(ledgerCountAfterReturn).toBe(ledgerCountAfterSale);
    expect(stockLedgerCountAfterReturn).toBe(stockLedgerCountAfterSale);
    expect(stockAfterReturn).toBe(stockAfterSale);
    expect(debtAfterReturn).toBe(debtAfterSale);
  });

  it('17. Control: single line return with 1 unit succeeds', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'chk-ctrl-ret-1-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'ret-ctrl-ok-' + Date.now(),
      }),
    });

    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.success).toBe(true);
  });

  it('18. Duplicate product lines in single return within sold qty (sell 2, two lines of 1 unit each) -> succeeds', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 2, isScale: false, subtotal: 40 }],
        amountPaid: 40,
        idempotencyKey: 'chk-dup-valid-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [
          { productId, returnQty: 1 },
          { productId, returnQty: 1 },
        ],
        idempotencyKey: 'ret-dup-valid-ok-' + Date.now(),
      }),
    });

    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.success).toBe(true);
    expect(returnBody.document.details.items.length).toBe(2);
    expect(returnBody.document.amount).toBe(40);
  });

  it('19. Earlier partial return, then duplicate lines exceeding remaining qty -> rejected with 400', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 2, isScale: false, subtotal: 40 }],
        amountPaid: 40,
        idempotencyKey: 'chk-prior-partial-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleId = (await checkoutRes.json()).document.id;

    // Earlier partial return: 1 unit returned (remaining returnable = 1)
    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'ret-prior-part-1-' + Date.now(),
      }),
    });
    expect(return1Res.status).toBe(200);

    // Attempt second return with two lines of 1 unit each (total requested = 2, but only 1 remains)
    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [
          { productId, returnQty: 1 },
          { productId, returnQty: 1 },
        ],
        idempotencyKey: 'ret-prior-part-2-fail-' + Date.now(),
      }),
    });

    const return2Body = await return2Res.json();
    expect(return2Res.status).toBe(400);
    expect(return2Body.success).toBe(false);
  });

  it('20. Discounted 2-unit sale returned as two 1-unit lines in one request -> sum of lineRefundCents equals effectiveLineTotalCents and shopStock +2', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 2, isScale: false, subtotal: 40 }],
        globalDiscount: 5,
        amountPaid: 35,
        idempotencyKey: 'chk-disc-dup-lines-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = await checkoutRes.json();
    const saleDoc = checkoutBody.document;
    const saleLine = saleDoc.details.cart[0];
    expect(saleLine.effectiveLineTotalCents).toBe(3500);

    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDoc.id,
        items: [
          { productId, returnQty: 1 },
          { productId, returnQty: 1 },
        ],
        idempotencyKey: 'ret-disc-dup-lines-' + Date.now(),
      }),
    });

    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.success).toBe(true);

    const retItems = returnBody.document.details.items;
    expect(retItems.length).toBe(2);
    const sumLineRefundCents = retItems.reduce((sum, it) => sum + it.lineRefundCents, 0);
    expect(sumLineRefundCents).toBe(saleLine.effectiveLineTotalCents);
    expect(returnBody.document.amount).toBe(35);

    const stockAfterReturn = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    expect(stockAfterReturn).toBe(stockAfterSale + 2);
  });

  it('21. Same productId on two separate cart lines with different custom prices (1x20 and 1x30) -> 3 units rejected (400), two 1-unit lines succeed (200)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: productId, qty: 1, price: 20, isScale: false, subtotal: 20 },
          { id: productId, qty: 1, price: 30, isScale: false, subtotal: 30 },
        ],
        amountPaid: 50,
        idempotencyKey: 'chk-two-prices-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleDoc = (await checkoutRes.json()).document;

    const docsBefore = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const ledgerBefore = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const stockLedgerBefore = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
    const stockBefore = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;

    // (ii) Return two lines totalling 3 units -> expect 400 and no writes
    const badReturnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDoc.id,
        items: [
          { productId, returnQty: 2 },
          { productId, returnQty: 1 },
        ],
        idempotencyKey: 'ret-two-prices-bad-' + Date.now(),
      }),
    });
    const badReturnBody = await badReturnRes.json();
    expect(badReturnRes.status).toBe(400);
    expect(badReturnBody.success).toBe(false);

    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docsBefore);
    expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerBefore);
    expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(stockLedgerBefore);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(productId).shopStock).toBe(
      stockBefore
    );

    // (i) Return two lines of 1 each in one request -> expect 200 and total refund equal to paid total (50)
    const okReturnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDoc.id,
        items: [
          { productId, returnQty: 1 },
          { productId, returnQty: 1 },
        ],
        idempotencyKey: 'ret-two-prices-ok-' + Date.now(),
      }),
    });
    const okReturnBody = await okReturnRes.json();
    expect(okReturnRes.status).toBe(200);
    expect(okReturnBody.success).toBe(true);
    expect(okReturnBody.document.amount).toBe(50);
    const totalRefundCents = okReturnBody.document.details.items.reduce(
      (sum, it) => sum + it.lineRefundCents,
      0
    );
    expect(totalRefundCents).toBe(5000);
  });

  it('22. Return request with valid line (qty 1) plus invalid line (qty 0 or -1) -> rejected with 400 and full rollback', async () => {
    const custInfo = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('ZeroNegReturn Customer', '0555333444', 80, 8000, 0, 0);
    const debtorId = custInfo.lastInsertRowid;

    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 2, isScale: false, subtotal: 40 }],
        amountPaid: 40,
        customerId: debtorId,
        idempotencyKey: 'chk-zero-neg-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleId = (await checkoutRes.json()).document.id;

    const docsAfterSale = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const ledgerAfterSale = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const stockLedgerAfterSale = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    const debtAfterSale = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(debtorId).currentDebtCents;

    for (const badQty of [0, -1]) {
      const returnRes = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [
            { productId, returnQty: 1 },
            { productId, returnQty: badQty },
          ],
          refundMethod: 'cash',
          idempotencyKey: `ret-bad-qty-${badQty}-` + Date.now(),
        }),
      });
      const returnBody = await returnRes.json();
      expect(returnRes.status).toBe(400);
      expect(returnBody.success).toBe(false);
      expect(returnBody.error).toBe('Invalid return item format');

      expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docsAfterSale);
      expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerAfterSale);
      expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(
        stockLedgerAfterSale
      );
      expect(
        db.prepare('SELECT shopStock FROM products WHERE id = ?').get(productId).shopStock
      ).toBe(stockAfterSale);
      expect(
        db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(debtorId)
          .currentDebtCents
      ).toBe(debtAfterSale);
    }
  });

  it('23. Repeated partial returns (0.5 + 0.5 of 1-unit sale with 1 DA cost) do not over-reverse COGS in ledger and remain idempotent', async () => {
    const prod1Info = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Prod 1DA Cost', 1, 10, 100, 1000, 'COGS-1DA-' + Date.now(), 10, 0);
    const prod1DaId = prod1Info.lastInsertRowid;

    // Original sale: 1 unit, cost 1 DA (100 cents), sell 10 DA (1000 cents)
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: prod1DaId, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-cogs-cap-1-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = (await saleRes.json()).document.id;

    const saleCogsRow = db
      .prepare("SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = 'COGS'")
      .get(saleDocId);
    const saleInvRow = db
      .prepare("SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = 'Inventory'")
      .get(saleDocId);
    expect(saleCogsRow).toEqual({ debit: 1, credit: 0 });
    expect(saleInvRow).toEqual({ debit: 0, credit: 1 });

    // Return 1: 0.5 units
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: prod1DaId, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-cogs-cap-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1Body = await ret1Res.json();
    const ret1DocId = ret1Body.document.id;
    expect(ret1Body.document.details.items[0].lineRefundCents).toBe(500);
    expect(ret1Body.document.details.items[0].lineCogsCents).toBe(50);

    // Return 2: remaining 0.5 units
    const ret2IdemKey = 'ret-cogs-cap-2-' + Date.now();
    const ret2Payload = {
      originalDocId: saleDocId,
      items: [{ productId: prod1DaId, returnQty: 0.5 }],
      refundMethod: 'cash',
      idempotencyKey: ret2IdemKey,
    };
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(ret2Payload),
    });
    expect(ret2Res.status).toBe(200);
    const ret2Body = await ret2Res.json();
    const ret2DocId = ret2Body.document.id;
    expect(ret2Body.document.details.items[0].lineRefundCents).toBe(500);
    expect(ret2Body.document.details.items[0].lineCogsCents).toBe(50);

    // Replay Return 2 with same idempotencyKey -> zero duplicate writes
    const ledgerCountBeforeReplay = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const ret2ReplayRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(ret2Payload),
    });
    expect(ret2ReplayRes.status).toBe(200);
    const ret2ReplayBody = await ret2ReplayRes.json();
    expect(ret2ReplayBody.duplicate).toBe(true);
    expect(ret2ReplayBody.document.id).toBe(ret2DocId);
    expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerCountBeforeReplay);

    // Cumulative ledger COGS & Inventory reversal across both returns must equal the original sale (1 DZD), NOT 2 DZD
    const retLedgerRows = db
      .prepare(
        "SELECT account, debit, credit FROM ledger WHERE documentRef IN (?, ?) AND account IN ('COGS', 'Inventory')"
      )
      .all(ret1DocId, ret2DocId);

    const totalReversedCogsCredit = retLedgerRows
      .filter(r => r.account === 'COGS')
      .reduce((s, r) => s + r.credit - r.debit, 0);
    const totalReversedInvDebit = retLedgerRows
      .filter(r => r.account === 'Inventory')
      .reduce((s, r) => s + r.debit - r.credit, 0);

    expect(totalReversedCogsCredit).toBe(saleCogsRow.debit);
    expect(totalReversedCogsCredit).toBe(1);
    expect(totalReversedInvDebit).toBe(saleInvRow.credit);
    expect(totalReversedInvDebit).toBe(1);

    const finalStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prod1DaId).shopStock;
    expect(finalStock).toBe(10);
  });

  it('24. Controls: full return of 1 DA cost product reverses 1 DA exactly, and zero-cost product partial returns post 0 COGS', async () => {
    const prod1Info = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Control 1DA Prod', 1, 10, 100, 1000, 'CTRL-1DA-' + Date.now(), 10, 0);
    const ctrl1DaId = prod1Info.lastInsertRowid;

    // (a) Full return in one request
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: ctrl1DaId, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-ctrl-full-1da-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = (await saleRes.json()).document.id;

    const fullRetRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: ctrl1DaId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-ctrl-full-1da-' + Date.now(),
      }),
    });
    expect(fullRetRes.status).toBe(200);
    const fullRetDocId = (await fullRetRes.json()).document.id;
    const fullRetCogs = db
      .prepare("SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = 'COGS'")
      .get(fullRetDocId);
    const fullRetInv = db
      .prepare("SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = 'Inventory'")
      .get(fullRetDocId);
    expect(fullRetCogs).toEqual({ debit: 0, credit: 1 });
    expect(fullRetInv).toEqual({ debit: 1, credit: 0 });

    // (b) Zero-cost product partial returns
    const zeroProdInfo = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Zero Cost Prod', 0, 10, 0, 1000, 'ZERO-COST-' + Date.now(), 10, 0);
    const zeroProdId = zeroProdInfo.lastInsertRowid;

    const zeroSaleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: zeroProdId, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-zero-cost-' + Date.now(),
      }),
    });
    expect(zeroSaleRes.status).toBe(200);
    const zeroSaleDocId = (await zeroSaleRes.json()).document.id;

    const zRet1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: zeroSaleDocId,
        items: [{ productId: zeroProdId, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-zero-cost-1-' + Date.now(),
      }),
    });
    expect(zRet1Res.status).toBe(200);
    const zRet1Doc = (await zRet1Res.json()).document;
    expect(zRet1Doc.details.items[0].lineCogsCents).toBe(0);

    const zRet2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: zeroSaleDocId,
        items: [{ productId: zeroProdId, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-zero-cost-2-' + Date.now(),
      }),
    });
    expect(zRet2Res.status).toBe(200);
    const zRet2Doc = (await zRet2Res.json()).document;
    expect(zRet2Doc.details.items[0].lineCogsCents).toBe(0);

    const zeroRetCogsRows = db
      .prepare(
        "SELECT * FROM ledger WHERE documentRef IN (?, ?) AND account IN ('COGS', 'Inventory')"
      )
      .all(zRet1Doc.id, zRet2Doc.id);
    expect(zeroRetCogsRows.length).toBe(0);
  });

  it('25. Multi-item sale with fractional item costs returned across separate requests reverses exact sale COGS without over-reversing', async () => {
    const pA = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Multi Item A', 1, 10, 100, 1000, 'MULTI-A-' + Date.now(), 20, 0).lastInsertRowid;
    const pB = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Multi Item B', 1, 20, 100, 2000, 'MULTI-B-' + Date.now(), 20, 0).lastInsertRowid;

    // Sell 0.5 of A (cost 50c, sell 5 DA) and 0.5 of B (cost 50c, sell 10 DA)
    // Total sale cost = 100 cents -> sale posts COGS debit = 1 DA
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: pA, qty: 0.5, isScale: true, subtotal: 5 },
          { id: pB, qty: 0.5, isScale: true, subtotal: 10 },
        ],
        amountPaid: 15,
        idempotencyKey: 'chk-multi-cogs-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = (await saleRes.json()).document.id;

    const saleCogsRow = db
      .prepare("SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = 'COGS'")
      .get(saleDocId);
    expect(saleCogsRow).toEqual({ debit: 1, credit: 0 });

    // Return 1: return Product A (0.5 units, lineCogsCents = 50)
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: pA, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-multi-cogs-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1Body = await ret1Res.json();
    const ret1DocId = ret1Body.document.id;
    expect(ret1Body.document.details.items[0].lineRefundCents).toBe(500);
    expect(ret1Body.document.details.items[0].lineCogsCents).toBe(50);

    // Return 2: return Product B (0.5 units, lineCogsCents = 50)
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: pB, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-multi-cogs-2-' + Date.now(),
      }),
    });
    expect(ret2Res.status).toBe(200);
    const ret2Body = await ret2Res.json();
    const ret2DocId = ret2Body.document.id;
    expect(ret2Body.document.details.items[0].lineRefundCents).toBe(1000);
    expect(ret2Body.document.details.items[0].lineCogsCents).toBe(50);

    const retLedgerRows = db
      .prepare(
        "SELECT account, debit, credit FROM ledger WHERE documentRef IN (?, ?) AND account IN ('COGS', 'Inventory')"
      )
      .all(ret1DocId, ret2DocId);

    const totalReversedCogsCredit = retLedgerRows
      .filter(r => r.account === 'COGS')
      .reduce((s, r) => s + r.credit - r.debit, 0);
    const totalReversedInvDebit = retLedgerRows
      .filter(r => r.account === 'Inventory')
      .reduce((s, r) => s + r.debit - r.credit, 0);

    expect(totalReversedCogsCredit).toBe(1);
    expect(totalReversedInvDebit).toBe(1);
  });

  it('26. Legacy/corrupted return history that is already over-reversed or ambiguous is rejected without silent alteration', async () => {
    const pCorrupt = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        'Corrupt History Prod',
        1,
        10,
        100,
        1000,
        'CORR-1DA-' + Date.now(),
        10,
        0
      ).lastInsertRowid;

    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pCorrupt, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-corrupt-hist-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = (await saleRes.json()).document.id;

    // Return 1: 0.3 units (posts 1 DA COGS credit)
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: pCorrupt, returnQty: 0.3 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-corrupt-hist-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1DocId = (await ret1Res.json()).document.id;

    // Simulate legacy already-over-reversed state on ret1 in ledger (2 DA credit on a 1 DA sale)
    db.prepare(
      "UPDATE ledger SET credit = 2, creditCents = 200 WHERE documentRef = ? AND account = 'COGS'"
    ).run(ret1DocId);

    const docsBefore = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const ledgerBefore = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const stockBefore = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(pCorrupt).shopStock;

    // Attempt subsequent partial return -> must stop and reject rather than silently clamping
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: pCorrupt, returnQty: 0.3 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-corrupt-hist-2-' + Date.now(),
      }),
    });
    const ret2Body = await ret2Res.json();
    expect(ret2Res.status).toBe(400);
    expect(ret2Body.success).toBe(false);
    expect(ret2Body.code).toBe('COGS_ALREADY_OVER_REVERSED');

    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docsBefore);
    expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerBefore);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pCorrupt).shopStock).toBe(
      stockBefore
    );
  });

  it('27. Missing or inconsistent original sale ledger (no sale ledger, missing COGS/Inventory, mismatched amounts) fails safely with full rollback, while valid zero-cost sale succeeds', async () => {
    const pTest = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        'Sale Ledger Guard Prod',
        1,
        10,
        100,
        1000,
        'SLG-1DA-' + Date.now(),
        20,
        0
      ).lastInsertRowid;

    const custId = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('SLG Debtor', '0555999001', 50, 5000, 0, 0).lastInsertRowid;

    const assertNoSideEffects = async (saleDocId, tag) => {
      const snapDocs = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
      const snapLedger = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
      const snapStockLedger = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
      const snapStock = db
        .prepare('SELECT shopStock FROM products WHERE id = ?')
        .get(pTest).shopStock;
      const snapCust = db
        .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
        .get(custId);

      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleDocId,
          items: [{ productId: pTest, returnQty: 0.5 }],
          refundMethod: 'cash',
          idempotencyKey: `ret-slg-${tag}-${Date.now()}`,
        }),
      });
      const body = await res.json();
      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.code).toBe('AMBIGUOUS_SALE_COGS');

      expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(snapDocs);
      expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(snapLedger);
      expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(snapStockLedger);
      expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pTest).shopStock).toBe(
        snapStock
      );
      expect(
        db
          .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
          .get(custId)
      ).toEqual(snapCust);
    };

    // Create a sale via checkout
    const sale1Res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pTest, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        customerId: custId,
        idempotencyKey: 'chk-slg-1-' + Date.now(),
      }),
    });
    expect(sale1Res.status).toBe(200);
    const sale1Id = (await sale1Res.json()).document.id;

    // (a) Mismatched amounts in original sale ledger (COGS/Inventory = 2 DA instead of 1 DA)
    db.prepare(
      "UPDATE ledger SET debit = 2, debitCents = 200 WHERE documentRef = ? AND account = 'COGS'"
    ).run(sale1Id);
    await assertNoSideEffects(sale1Id, 'mismatch-cogs');

    // Restore COGS to 1 DA, mismatch Inventory to 2 DA
    db.prepare(
      "UPDATE ledger SET debit = 1, debitCents = 100 WHERE documentRef = ? AND account = 'COGS'"
    ).run(sale1Id);
    db.prepare(
      "UPDATE ledger SET credit = 2, creditCents = 200 WHERE documentRef = ? AND account = 'Inventory'"
    ).run(sale1Id);
    await assertNoSideEffects(sale1Id, 'mismatch-inv');

    // (b) Missing Inventory row on original sale
    db.prepare("DELETE FROM ledger WHERE documentRef = ? AND account = 'Inventory'").run(sale1Id);
    await assertNoSideEffects(sale1Id, 'missing-inv');

    // (c) Missing COGS row on original sale (while SalesRevenue/Cash remain)
    db.prepare("DELETE FROM ledger WHERE documentRef = ? AND account = 'COGS'").run(sale1Id);
    await assertNoSideEffects(sale1Id, 'missing-cogs');

    // (d) No sale ledger rows at all
    db.prepare('DELETE FROM ledger WHERE documentRef = ?').run(sale1Id);
    await assertNoSideEffects(sale1Id, 'no-sale-ledger');

    // (e) Valid zero-cost sale succeeds when sale ledger exists, and fails if all sale ledger rows are missing
    const pZero = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Valid Zero Cost Prod', 0, 10, 0, 1000, 'SLG-ZERO-' + Date.now(), 10, 0).lastInsertRowid;

    const zeroSaleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pZero, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-slg-zero-' + Date.now(),
      }),
    });
    expect(zeroSaleRes.status).toBe(200);
    const zeroSaleId = (await zeroSaleRes.json()).document.id;

    const zeroRetRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: zeroSaleId,
        items: [{ productId: pZero, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-slg-zero-ok-' + Date.now(),
      }),
    });
    expect(zeroRetRes.status).toBe(200);
    const zeroRetBody = await zeroRetRes.json();
    expect(zeroRetBody.document.details.items[0].lineCogsCents).toBe(0);

    // (f) Unbalanced zero-cost sale ledger (Cash debit != SalesRevenue credit) is rejected
    db.prepare(
      "UPDATE ledger SET debit = 9, debitCents = 900 WHERE documentRef = ? AND account = 'Cash'"
    ).run(zeroSaleId);
    const unbalZeroRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: zeroSaleId,
        items: [{ productId: pZero, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-slg-zero-unbal-' + Date.now(),
      }),
    });
    expect(unbalZeroRes.status).toBe(400);
    expect((await unbalZeroRes.json()).code).toBe('AMBIGUOUS_SALE_COGS');

    // (g) Zero-cost sale with all sale ledger rows deleted is rejected
    db.prepare('DELETE FROM ledger WHERE documentRef = ?').run(zeroSaleId);
    const noLedgerZeroRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: zeroSaleId,
        items: [{ productId: pZero, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-slg-zero-noled-' + Date.now(),
      }),
    });
    expect(noLedgerZeroRes.status).toBe(400);
    expect((await noLedgerZeroRes.json()).code).toBe('AMBIGUOUS_SALE_COGS');
  });

  it('28. Cancelled return history WITHOUT demonstrable reversal preserves excess-return safety and fails safely with full rollback', async () => {
    const pCancelUnrev = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        'Cancel Unrev Prod',
        1,
        10,
        100,
        1000,
        'CANC-UNREV-' + Date.now(),
        10,
        0
      ).lastInsertRowid;

    const custId = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Cancel Unrev Debtor', '0555999002', 50, 5000, 0, 0).lastInsertRowid;

    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pCancelUnrev, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        customerId: custId,
        idempotencyKey: 'chk-canc-unrev-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleId = (await saleRes.json()).document.id;

    // First partial return of 0.5 units
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelUnrev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-unrev-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1DocId = (await ret1Res.json()).document.id;

    // Mark ret1 as status='cancelled' WITHOUT reversing its ledger or stock_ledger entries
    db.prepare("UPDATE documents SET status = 'cancelled' WHERE id = ?").run(ret1DocId);

    const snapDocs = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const snapLedger = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const snapStockLedger = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
    const snapStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(pCancelUnrev).shopStock;
    const snapCust = db
      .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
      .get(custId);

    // (a) Excess return attempt (requesting 1.0 unit when 0.5 was already returned in unreversed cancelled return)
    const excessRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelUnrev, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-unrev-excess-' + Date.now(),
      }),
    });
    const excessBody = await excessRes.json();
    expect(excessRes.status).toBe(400);
    expect(excessBody.success).toBe(false);
    expect(excessBody.error).toMatch(/Cumulative return exceeds sold qty/);

    // (b) Remaining 0.5 unit return attempt must ALSO fail safely because ret1 reversal is not proven
    const remRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelUnrev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-unrev-rem-' + Date.now(),
      }),
    });
    const remBody = await remRes.json();
    expect(remRes.status).toBe(400);
    expect(remBody.success).toBe(false);
    expect(remBody.code).toBe('AMBIGUOUS_RETURN_COGS');

    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(snapDocs);
    expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(snapLedger);
    expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(snapStockLedger);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pCancelUnrev).shopStock
    ).toBe(snapStock);
    expect(
      db
        .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
        .get(custId)
    ).toEqual(snapCust);

    // (c) Partial reversal: reverse SalesRevenue/Cash and stock_ledger, but delete COGS/Inventory rows -> must still be rejected
    const nowPartial = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const insLedPartial = db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insLedPartial.run(
      `LED-PREV-${ret1DocId}-SR`,
      nowPartial,
      'SalesRevenue',
      0,
      5,
      'عكس إيراد فقط',
      ret1DocId
    );
    insLedPartial.run(
      `LED-PREV-${ret1DocId}-CASH`,
      nowPartial,
      'Cash',
      5,
      0,
      'عكس نقدية فقط',
      ret1DocId
    );
    db.prepare("DELETE FROM ledger WHERE documentRef = ? AND account IN ('COGS', 'Inventory')").run(
      ret1DocId
    );
    db.prepare(
      `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
       VALUES (?, 'shop', ?, 1, 'Sales Return Cancel', ?, 'admin')`
    ).run(pCancelUnrev, -0.5, ret1DocId);

    const partialRevRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelUnrev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-partial-rev-' + Date.now(),
      }),
    });
    expect(partialRevRes.status).toBe(400);
    expect((await partialRevRes.json()).code).toBe('AMBIGUOUS_RETURN_COGS');
  });

  it('29. Cancelled return history WITH demonstrable financial and inventory reversal allows subsequent valid return without over-reversing COGS', async () => {
    const pCancelRev = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('Cancel Rev Prod', 1, 10, 100, 1000, 'CANC-REV-' + Date.now(), 10, 0).lastInsertRowid;

    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pCancelRev, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        idempotencyKey: 'chk-canc-rev-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleId = (await saleRes.json()).document.id;

    // Return 1: 0.5 units (cash refund 5 DA, COGS reversal 1 DA)
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelRev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-rev-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1DocId = (await ret1Res.json()).document.id;

    // Record demonstrable financial (ledger) and inventory (stock_ledger) reversal for ret1
    const nowRev = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const insLed = db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insLed.run(`LED-REV-${ret1DocId}-SR`, nowRev, 'SalesRevenue', 0, 5, 'عكس مرتجع', ret1DocId);
    insLed.run(`LED-REV-${ret1DocId}-CASH`, nowRev, 'Cash', 5, 0, 'عكس مرتجع', ret1DocId);
    insLed.run(`LED-REV-${ret1DocId}-INV`, nowRev, 'Inventory', 0, 1, 'عكس تكلفة مرتجع', ret1DocId);
    insLed.run(`LED-REV-${ret1DocId}-COGS`, nowRev, 'COGS', 1, 0, 'عكس تكلفة مرتجع', ret1DocId);

    db.prepare('UPDATE products SET shopStock = shopStock - ? WHERE id = ?').run(0.5, pCancelRev);
    db.prepare(
      `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
       VALUES (?, 'shop', ?, 1, 'Sales Return Cancel', ?, 'admin')`
    ).run(pCancelRev, -0.5, ret1DocId);
    db.prepare("UPDATE documents SET status = 'cancelled' WHERE id = ?").run(ret1DocId);

    // Subsequent partial returns of 0.5 + 0.5 units now succeed and reverse at most 1 DA net COGS
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelRev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-rev-2-' + Date.now(),
      }),
    });
    expect(ret2Res.status).toBe(200);
    const ret2DocId = (await ret2Res.json()).document.id;

    const ret3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pCancelRev, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-canc-rev-3-' + Date.now(),
      }),
    });
    expect(ret3Res.status).toBe(200);
    const ret3DocId = (await ret3Res.json()).document.id;

    const allRetLedger = db
      .prepare(
        "SELECT account, debit, credit FROM ledger WHERE documentRef IN (?, ?, ?) AND account IN ('COGS', 'Inventory')"
      )
      .all(ret1DocId, ret2DocId, ret3DocId);

    const netCogsCredit = allRetLedger
      .filter(r => r.account === 'COGS')
      .reduce((s, r) => s + r.credit - r.debit, 0);
    const netInvDebit = allRetLedger
      .filter(r => r.account === 'Inventory')
      .reduce((s, r) => s + r.debit - r.credit, 0);

    expect(netCogsCredit).toBe(1);
    expect(netInvDebit).toBe(1);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pCancelRev).shopStock
    ).toBe(10);
  });

  it('30. Missing or incomplete prior-return ledger evidence (missing Inventory pair, missing revenue/settlement, or missing all entries) is rejected with 400 and full rollback', async () => {
    const pInc = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        'Incomplete Prior Prod',
        1,
        10,
        100,
        1000,
        'INC-PRIOR-' + Date.now(),
        10,
        0
      ).lastInsertRowid;

    const custId = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Incomplete Prior Debtor', '0555999003', 50, 5000, 0, 0).lastInsertRowid;

    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: pInc, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
        customerId: custId,
        idempotencyKey: 'chk-inc-prior-' + Date.now(),
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleId = (await saleRes.json()).document.id;

    // Return 1: 0.5 units
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId: pInc, returnQty: 0.5 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-inc-prior-1-' + Date.now(),
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1DocId = (await ret1Res.json()).document.id;

    const savedInvRow = db
      .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'Inventory'")
      .get(ret1DocId);
    const savedSrRow = db
      .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'SalesRevenue'")
      .get(ret1DocId);

    // (a) Delete only Inventory row of ret1 (COGS credit row remains = 1 DA, so COGS-only check would miss this!)
    db.prepare("DELETE FROM ledger WHERE documentRef = ? AND account = 'Inventory'").run(ret1DocId);

    const checkRejectedWithRollback = async tag => {
      const snapDocs = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
      const snapLedger = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
      const snapStockLedger = db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c;
      const snapStock = db
        .prepare('SELECT shopStock FROM products WHERE id = ?')
        .get(pInc).shopStock;
      const snapCust = db
        .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
        .get(custId);

      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [{ productId: pInc, returnQty: 0.5 }],
          refundMethod: 'cash',
          idempotencyKey: `ret-inc-prior-${tag}-${Date.now()}`,
        }),
      });
      const body = await res.json();
      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.code).toBe('AMBIGUOUS_RETURN_COGS');

      expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(snapDocs);
      expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(snapLedger);
      expect(db.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(snapStockLedger);
      expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pInc).shopStock).toBe(
        snapStock
      );
      expect(
        db
          .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
          .get(custId)
      ).toEqual(snapCust);
    };

    await checkRejectedWithRollback('missing-prior-inv');

    // (b) Restore Inventory row, delete SalesRevenue row of ret1 (incomplete revenue/settlement pair)
    db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      savedInvRow.id,
      savedInvRow.date,
      savedInvRow.account,
      savedInvRow.debit,
      savedInvRow.credit,
      savedInvRow.description,
      savedInvRow.documentRef
    );
    db.prepare("DELETE FROM ledger WHERE documentRef = ? AND account = 'SalesRevenue'").run(
      ret1DocId
    );
    await checkRejectedWithRollback('missing-prior-sr');

    // (c) Restore SalesRevenue row (all 4 ledger rows intact), delete stock_ledger row of ret1
    db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      savedSrRow.id,
      savedSrRow.date,
      savedSrRow.account,
      savedSrRow.debit,
      savedSrRow.credit,
      savedSrRow.description,
      savedSrRow.documentRef
    );
    db.prepare('DELETE FROM stock_ledger WHERE voucher_ref = ?').run(ret1DocId);
    await checkRejectedWithRollback('missing-prior-stock-ledger');

    // (d) Delete all ledger rows of ret1
    db.prepare('DELETE FROM ledger WHERE documentRef = ?').run(ret1DocId);
    await checkRejectedWithRollback('missing-all-prior-ledger');
  });
});
