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
const { app, db, server } = serverModule;

describe('M4 Refund Parity', () => {
  let testServer;
  let baseUrl;
  let token;
  let productId;

  beforeAll(async () => {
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
    const info = db.prepare('INSERT INTO products (name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)').run(
      'Test Refund Product', 10, 20, uniqueBarcode, 100, 0
    );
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
        idempotencyKey: 'test-chk-1-' + Date.now()
      })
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
        idempotencyKey: 'test-ret-1-' + Date.now()
      })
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
        idempotencyKey: 'test-chk-2-' + Date.now()
      })
    });
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutBody.document.id;

    // Return 1
    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-1-' + Date.now()
      })
    });
    expect(return1Res.status).toBe(200);
    const return1Body = await return1Res.json();
    expect(return1Body.document.details.items[0].lineRefundCents).toBe(1967);

    // Return 2
    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-2-' + Date.now()
      })
    });
    expect(return2Res.status).toBe(200);
    const return2Body = await return2Res.json();
    expect(return2Body.document.details.items[0].lineRefundCents).toBe(1967);

    // Return 3
    const return3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-3-' + Date.now()
      })
    });
    expect(return3Res.status).toBe(200);
    const return3Body = await return3Res.json();
    expect(return3Body.document.details.items[0].lineRefundCents).toBe(1966);
  });

  it('3. Legacy pre-M2 sale -> falls back to priceCents safely', async () => {
    const legacyTx = db.prepare('INSERT INTO transactions (date, type, amount, remainingDebt, method, items) VALUES (?, ?, ?, ?, ?, ?)').run(
      new Date().toISOString(), 'sale', 40, 0, 'cash',
      JSON.stringify([{ id: productId, name: 'Legacy', qty: 2, price: 20, priceCents: 2000, cost: 10, costCents: 1000 }])
    );
    const saleId = `RCPT-${legacyTx.lastInsertRowid.toString().padStart(6, '0')}`;
    
    db.prepare('INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      saleId, 'sale', new Date().toISOString(), 40, 'completed', 
      JSON.stringify({ cart: [{ id: productId, name: 'Legacy', qty: 2, price: 20, priceCents: 2000, cost: 10, costCents: 1000 }] }), '{}'
    );

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-3-' + Date.now()
      })
    });
    const returnBody = await returnRes.json();
    if (returnRes.status !== 200) console.error(returnBody);
    expect(returnRes.status).toBe(200);
    
    expect(returnBody.document.details.items[0].lineRefundCents).toBe(2000);
  });
});
