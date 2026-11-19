import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-composite-char-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Characterization: Composite Product Sales and Returns', () => {
  let testServer;
  let baseUrl;
  let token;

  let compAId;
  let compBId;
  let bundleId;
  let controlProdId;

  beforeAll(async () => {
    // Assert strictly isolated DB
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

    // Component A: stock 10, buy 10, sell 20
    compAId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Component A', 'BAR-CA-1', 10, 20, 1000, 2000, 10, 0)`
      )
      .run().lastInsertRowid;

    // Component B: stock 20, buy 15, sell 25
    compBId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Component B', 'BAR-CB-1', 15, 25, 1500, 2500, 20, 0)`
      )
      .run().lastInsertRowid;

    // Composite Bundle: 2 x Comp A + 3 x Comp B, initial stock 0
    bundleId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, metadata)
         VALUES ('Bundle Pack', 'BAR-BNDL-1', 65, 120, 6500, 12000, 0, 0, ?)`
      )
      .run(
        JSON.stringify({
          isComposite: true,
          components: [
            { productId: compAId, quantity: 2 },
            { productId: compBId, quantity: 3 },
          ],
        })
      ).lastInsertRowid;

    // Normal Control Product: stock 15, buy 10, sell 30
    controlProdId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Control Prod', 'BAR-CTRL-1', 10, 30, 1000, 3000, 15, 0)`
      )
      .run().lastInsertRowid;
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
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('(a) Sell 1 composite bundle: checks component stock, parent stock, and stock_ledger', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: bundleId, qty: 1, price: 120, subtotal: 120 }],
        amountPaid: 120,
        idempotencyKey: 'sale-composite-char-1',
      }),
    });

    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleDocId = checkoutBody.document.id;

    const compAStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(compAId).shopStock;
    const compBStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(compBId).shopStock;
    const bundleStock = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(bundleId).shopStock;

    // Component stock deducted: Comp A was 10 - 2 = 8, Comp B was 20 - 3 = 17
    console.log('[CHAR-OBSERVE sale] Comp A stock:', compAStock);
    console.log('[CHAR-OBSERVE sale] Comp B stock:', compBStock);
    console.log('[CHAR-OBSERVE sale] Parent bundle stock:', bundleStock);

    expect(compAStock).toBe(8);
    expect(compBStock).toBe(17);
    expect(bundleStock).toBe(0); // Parent stock untouched

    // Check stock ledger rows for this sale
    const ledgerRows = db
      .prepare(
        'SELECT product_id, qty_change, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(saleDocId);

    console.log('[CHAR-OBSERVE sale] stock_ledger rows for sale:', JSON.stringify(ledgerRows));
    expect(ledgerRows.length).toBe(2);
    expect(ledgerRows.find(r => r.product_id === compAId)?.qty_change).toBe(-2);
    expect(ledgerRows.find(r => r.product_id === compBId)?.qty_change).toBe(-3);
    expect(ledgerRows.find(r => r.product_id === bundleId)).toBeUndefined(); // Zero entries for parent
  });

  it('(b) Return 1 composite bundle via POST /returns: observes parent vs component stock and stock_ledger', async () => {
    // Find previous sale doc
    const saleDoc = db
      .prepare("SELECT id FROM documents WHERE type = 'sale' AND idempotencyKey = ?")
      .get('sale-composite-char-1');
    expect(saleDoc).toBeDefined();

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDoc.id,
        items: [{ productId: bundleId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-composite-char-1',
      }),
    });

    const returnBody = await returnRes.json();
    console.log('[CHAR-OBSERVE return status]:', returnRes.status);
    console.log('[CHAR-OBSERVE return body]:', JSON.stringify(returnBody));
    expect(returnRes.status).toBe(200);
    const returnDocId = returnBody.document.id;

    const compAStockAfter = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(compAId).shopStock;
    const compBStockAfter = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(compBId).shopStock;
    const bundleStockAfter = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(bundleId).shopStock;

    console.log('[CHAR-OBSERVE return] Comp A stock after return:', compAStockAfter);
    console.log('[CHAR-OBSERVE return] Comp B stock after return:', compBStockAfter);
    console.log('[CHAR-OBSERVE return] Parent bundle stock after return:', bundleStockAfter);

    const returnLedgerRows = db
      .prepare(
        'SELECT product_id, qty_change, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(returnDocId);

    console.log(
      '[CHAR-OBSERVE return] stock_ledger rows for return:',
      JSON.stringify(returnLedgerRows)
    );

    // Assert that component stocks are properly restored, parent stock stays 0, and ledger reflects components
    expect(compAStockAfter).toBe(10);
    expect(compBStockAfter).toBe(20);
    expect(bundleStockAfter).toBe(0);

    expect(returnLedgerRows.length).toBe(2);
    expect(returnLedgerRows.find(r => r.product_id === compAId)?.qty_change).toBe(2);
    expect(returnLedgerRows.find(r => r.product_id === compAId)?.voucher_type).toBe(
      'Sales Return - Composite Component'
    );
    expect(returnLedgerRows.find(r => r.product_id === compBId)?.qty_change).toBe(3);
    expect(returnLedgerRows.find(r => r.product_id === compBId)?.voucher_type).toBe(
      'Sales Return - Composite Component'
    );
    expect(returnLedgerRows.find(r => r.product_id === bundleId)).toBeUndefined();
  });

  it('(c) Control: Normal product sell 1 then return 1', async () => {
    const stockInitial = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(controlProdId).shopStock;
    expect(stockInitial).toBe(15);

    // 1. Sell
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: controlProdId, qty: 1, price: 30, subtotal: 30 }],
        amountPaid: 30,
        idempotencyKey: 'sale-ctrl-char-1',
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const saleDocId = (await checkoutRes.json()).document.id;

    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(controlProdId).shopStock;
    console.log('[CHAR-OBSERVE control sale] stock after sale:', stockAfterSale);
    expect(stockAfterSale).toBe(14);

    // 2. Return
    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: controlProdId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'ret-ctrl-char-1',
      }),
    });
    expect(returnRes.status).toBe(200);
    const returnDocId = (await returnRes.json()).document.id;

    const stockAfterReturn = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(controlProdId).shopStock;
    console.log('[CHAR-OBSERVE control return] stock after return:', stockAfterReturn);
    expect(stockAfterReturn).toBe(15); // Restored to initial 15

    const ctrlLedgerRows = db
      .prepare(
        'SELECT product_id, qty_change, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(returnDocId);
    console.log('[CHAR-OBSERVE control return] stock_ledger rows:', JSON.stringify(ctrlLedgerRows));
    expect(ctrlLedgerRows.length).toBe(1);
    expect(ctrlLedgerRows[0].product_id).toBe(controlProdId);
    expect(ctrlLedgerRows[0].qty_change).toBe(1);
  });

  it('[F-04] composite product partial returns after recipe & price mutation restore sale-time components cleanly', async () => {
    // Seed a third component C that will replace the recipe AFTER the sale
    const compCId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Component C', 'BAR-CC-NEW', 40, 60, 4000, 6000, 30, 0)`
      )
      .run().lastInsertRowid;

    // 1. Sell 2 units of Bundle Pack (at sale time: 2 x Comp A @10 + 3 x Comp B @15)
    // Current stock: compA=10 -> 6, compB=20 -> 14, compC=30
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: bundleId, qty: 2 }],
        paymentMethod: 'cash',
        amountPaid: 240,
        idempotencyKey: 'comp-snap-sale-1',
      }),
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = (await saleRes.json()).document.id;

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      6
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compBId).shopStock).toBe(
      14
    );

    // 2. Mutate Bundle Pack recipe -> completely different recipe using Comp C (10 x Comp C) + mutate Comp A buyPrice
    const putBundleRes = await fetch(`${baseUrl}/api/products/${bundleId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Bundle Pack Rebuilt',
        barcode: 'BAR-BNDL-1',
        buyPrice: 400,
        sellPrice: 600,
        shopStock: 0,
        metadata: {
          isComposite: true,
          components: [{ productId: compCId, quantity: 10 }],
        },
      }),
    });
    expect(putBundleRes.status).toBe(200);

    db.prepare('UPDATE products SET buyPrice = 50, buyPriceCents = 5000 WHERE id = ?').run(compAId);

    // 3. Partial return #1 (1 bundle) -> MUST restore sale-time 2 x Comp A + 3 x Comp B, NEVER Comp C!
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: bundleId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'comp-snap-ret-1',
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1Body = await ret1Res.json();

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      8
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compBId).shopStock).toBe(
      17
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compCId).shopStock).toBe(
      30
    );

    // stock_ledger records historical valuationRateCents (1000 for Comp A, 1500 for Comp B)
    const r1Ledger = db
      .prepare(
        'SELECT product_id, qty_change, valuationRateCents FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(ret1Body.document.id);
    expect(r1Ledger.find(r => r.product_id === compAId)).toMatchObject({
      qty_change: 2,
      valuationRateCents: 1000,
    });
    expect(r1Ledger.find(r => r.product_id === compBId)).toMatchObject({
      qty_change: 3,
      valuationRateCents: 1500,
    });

    // 4. Partial return #2 (remaining 1 bundle) -> verifies consecutive partial composite returns pass validation
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleDocId,
        items: [{ productId: bundleId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'comp-snap-ret-2',
      }),
    });
    expect(ret2Res.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compAId).shopStock).toBe(
      10
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compBId).shopStock).toBe(
      20
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compCId).shopStock).toBe(
      30
    );
  });
});
