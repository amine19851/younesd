import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Explicitly set isolated temporary DB environment BEFORE importing application
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-cogs-char-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server application module
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('F9-TRACE-RETURN-COGS-ROUNDING-1: Characterization of Return COGS Rounding', () => {
  let testServer;
  let baseUrl;
  let token;

  beforeAll(async () => {
    // Assert strictly isolated DB
    console.log('[ISOLATION EVIDENCE db.name]:', db.name);
    console.log('[ISOLATION EVIDENCE os.tmpdir()]:', os.tmpdir());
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
    if (fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it('(1) Normal product with sale cost 1 DA, followed by two partial returns of 0.5 units each', async () => {
    // Setup normal product: buyPrice = 1 DA (100 cents), sellPrice = 10 DA (1000 cents), stock = 10
    const prodInfo = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Normal Prod 1DA', 'BAR-NORM-1', 1, 10, 100, 1000, 10, 0)`
      )
      .run();
    const prodId = prodInfo.lastInsertRowid;

    // STEP A: Original Sale: sell 1 unit
    const saleIdem = 'idem-sale-norm-' + Date.now();
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: saleIdem,
        cart: [{ id: prodId, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
      }),
    });
    const saleBody = await saleRes.json();
    expect(saleRes.status).toBe(200);
    const saleDocId = saleBody.document.id;

    // Read Sale Financial Ledger
    const saleLedgerRows = db
      .prepare('SELECT account, debit, credit, description FROM ledger WHERE documentRef = ?')
      .all(saleDocId);
    console.log('[CHAR-OBSERVE Sale Ledger]:', JSON.stringify(saleLedgerRows));

    const saleCogsRow = saleLedgerRows.find(r => r.account === 'COGS');
    const saleInvRow = saleLedgerRows.find(r => r.account === 'Inventory');
    console.log('[CHAR-OBSERVE Sale COGS row]:', saleCogsRow);
    console.log('[CHAR-OBSERVE Sale Inventory row]:', saleInvRow);

    // Read Stock & Stock Ledger after sale
    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prodId).shopStock;
    const stockLedgerSale = db
      .prepare(
        'SELECT product_id, qty_change, valuation_rate, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(saleDocId);
    console.log('[CHAR-OBSERVE Stock after Sale]:', stockAfterSale);
    console.log('[CHAR-OBSERVE Stock Ledger after Sale]:', JSON.stringify(stockLedgerSale));

    // STEP B: First Partial Return: return 0.5 units
    const ret1Idem = 'idem-ret1-' + Date.now();
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: ret1Idem,
        originalDocId: saleDocId,
        items: [{ productId: prodId, returnQty: 0.5 }],
        refundMethod: 'cash',
      }),
    });
    const ret1Status = ret1Res.status;
    const ret1Body = await ret1Res.json();
    console.log('[CHAR-OBSERVE Return 1 Status]:', ret1Status);
    console.log('[CHAR-OBSERVE Return 1 Body]:', JSON.stringify(ret1Body));

    expect(ret1Status).toBe(200);
    const ret1DocId = ret1Body.document.id;
    const ret1Line = ret1Body.document.details.items[0];
    console.log('[CHAR-OBSERVE Return 1 lineRefundCents]:', ret1Line.lineRefundCents);
    console.log('[CHAR-OBSERVE Return 1 lineCogsCents]:', ret1Line.lineCogsCents);

    const ret1LedgerRows = db
      .prepare('SELECT account, debit, credit, description FROM ledger WHERE documentRef = ?')
      .all(ret1DocId);
    console.log('[CHAR-OBSERVE Return 1 Ledger]:', JSON.stringify(ret1LedgerRows));
    const ret1CogsRow = ret1LedgerRows.find(r => r.account === 'COGS');
    const ret1InvRow = ret1LedgerRows.find(r => r.account === 'Inventory');
    console.log('[CHAR-OBSERVE Return 1 COGS row]:', ret1CogsRow);
    console.log('[CHAR-OBSERVE Return 1 Inventory row]:', ret1InvRow);

    const stockAfterRet1 = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prodId).shopStock;
    const stockLedgerRet1 = db
      .prepare(
        'SELECT product_id, qty_change, valuation_rate, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(ret1DocId);
    console.log('[CHAR-OBSERVE Stock after Return 1]:', stockAfterRet1);
    console.log('[CHAR-OBSERVE Stock Ledger after Return 1]:', JSON.stringify(stockLedgerRet1));

    // STEP C: Second Partial Return: return remaining 0.5 units
    const ret2Idem = 'idem-ret2-' + Date.now();
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: ret2Idem,
        originalDocId: saleDocId,
        items: [{ productId: prodId, returnQty: 0.5 }],
        refundMethod: 'cash',
      }),
    });
    const ret2Status = ret2Res.status;
    const ret2Body = await ret2Res.json();
    console.log('[CHAR-OBSERVE Return 2 Status]:', ret2Status);
    console.log('[CHAR-OBSERVE Return 2 Body]:', JSON.stringify(ret2Body));

    expect(ret2Status).toBe(200);
    const ret2DocId = ret2Body.document.id;
    const ret2Line = ret2Body.document.details.items[0];
    console.log('[CHAR-OBSERVE Return 2 lineRefundCents]:', ret2Line.lineRefundCents);
    console.log('[CHAR-OBSERVE Return 2 lineCogsCents]:', ret2Line.lineCogsCents);

    const ret2LedgerRows = db
      .prepare('SELECT account, debit, credit, description FROM ledger WHERE documentRef = ?')
      .all(ret2DocId);
    console.log('[CHAR-OBSERVE Return 2 Ledger]:', JSON.stringify(ret2LedgerRows));
    const ret2CogsRow = ret2LedgerRows.find(r => r.account === 'COGS');
    const ret2InvRow = ret2LedgerRows.find(r => r.account === 'Inventory');
    console.log('[CHAR-OBSERVE Return 2 COGS row]:', ret2CogsRow);
    console.log('[CHAR-OBSERVE Return 2 Inventory row]:', ret2InvRow);

    const stockAfterRet2 = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prodId).shopStock;
    const stockLedgerRet2 = db
      .prepare(
        'SELECT product_id, qty_change, valuation_rate, voucher_type FROM stock_ledger WHERE voucher_ref = ?'
      )
      .all(ret2DocId);
    console.log('[CHAR-OBSERVE Stock after Return 2]:', stockAfterRet2);
    console.log('[CHAR-OBSERVE Stock Ledger after Return 2]:', JSON.stringify(stockLedgerRet2));

    // TOTALS COMPARISON:
    const totalLineCogsCents = ret1Line.lineCogsCents + ret2Line.lineCogsCents;
    const totalLedgerCogsReversed = (ret1CogsRow?.credit || 0) + (ret2CogsRow?.credit || 0);
    const totalLedgerInvReversed = (ret1InvRow?.debit || 0) + (ret2InvRow?.debit || 0);
    const originalSaleCogsDebit = saleCogsRow?.debit || 0;
    const originalSaleInvCredit = saleInvRow?.credit || 0;

    console.log('[CHAR-COMPARISON]: Original Sale COGS Debit (DA):', originalSaleCogsDebit);
    console.log('[CHAR-COMPARISON]: Total Reversed COGS in Ledger (DA):', totalLedgerCogsReversed);
    console.log('[CHAR-COMPARISON]: Original Sale Inventory Credit (DA):', originalSaleInvCredit);
    console.log(
      '[CHAR-COMPARISON]: Total Reversed Inventory in Ledger (DA):',
      totalLedgerInvReversed
    );
    console.log('[CHAR-COMPARISON]: Sum of lineCogsCents (cents):', totalLineCogsCents);

    expect(totalLineCogsCents).toBe(100); // 50 + 50 = 100 cents (1 DA)
    expect(stockAfterRet2).toBe(10); // Fully restored to 10
  });

  it('(2) Control: Same synthetic sale (cost 1 DA) returned in ONE request (1 unit)', async () => {
    // Setup control product: buyPrice = 1 DA, sellPrice = 10 DA, stock = 10
    const ctrlInfo = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Control Prod 1DA', 'BAR-CTRL-1', 1, 10, 100, 1000, 10, 0)`
      )
      .run();
    const ctrlId = ctrlInfo.lastInsertRowid;

    // Sale: 1 unit
    const saleIdem = 'idem-sale-ctrl-' + Date.now();
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: saleIdem,
        cart: [{ id: ctrlId, qty: 1, isScale: false, subtotal: 10 }],
        amountPaid: 10,
      }),
    });
    const saleBody = await saleRes.json();
    expect(saleRes.status).toBe(200);
    const saleDocId = saleBody.document.id;

    const saleLedgerRows = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(saleDocId);
    const saleCogsRow = saleLedgerRows.find(r => r.account === 'COGS');
    const saleInvRow = saleLedgerRows.find(r => r.account === 'Inventory');
    console.log('[CONTROL-OBSERVE Sale COGS row]:', saleCogsRow);
    console.log('[CONTROL-OBSERVE Sale Inventory row]:', saleInvRow);

    // Full Return in ONE request: 1 unit
    const retIdem = 'idem-ret-ctrl-' + Date.now();
    const retRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: retIdem,
        originalDocId: saleDocId,
        items: [{ productId: ctrlId, returnQty: 1 }],
        refundMethod: 'cash',
      }),
    });
    const retStatus = retRes.status;
    const retBody = await retRes.json();
    console.log('[CONTROL-OBSERVE Return Status]:', retStatus);
    expect(retStatus).toBe(200);
    const retDocId = retBody.document.id;

    const retLedgerRows = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(retDocId);
    const retCogsRow = retLedgerRows.find(r => r.account === 'COGS');
    const retInvRow = retLedgerRows.find(r => r.account === 'Inventory');
    console.log('[CONTROL-OBSERVE Return COGS row]:', retCogsRow);
    console.log('[CONTROL-OBSERVE Return Inventory row]:', retInvRow);

    console.log('[CONTROL-COMPARISON]: Sale COGS Debit (DA):', saleCogsRow?.debit);
    console.log('[CONTROL-COMPARISON]: Return COGS Credit (DA):', retCogsRow?.credit);
    console.log('[CONTROL-COMPARISON]: Sale Inventory Credit (DA):', saleInvRow?.credit);
    console.log('[CONTROL-COMPARISON]: Return Inventory Debit (DA):', retInvRow?.debit);

    expect(saleCogsRow?.debit).toBe(1);
    expect(retCogsRow?.credit).toBe(1);
    expect(saleInvRow?.credit).toBe(1);
    expect(retInvRow?.debit).toBe(1);
  });

  it('(3) Weighed/Scale product (isScale: true) with sale of 1 kg at cost 1 DA, returned 0.5 kg twice', async () => {
    const scaleInfo = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Weighed Apples', '999999999', 1, 10, 100, 1000, 50, 0)`
      )
      .run();
    const scaleId = scaleInfo.lastInsertRowid;

    // Sale: 1 kg (isScale: true)
    const saleIdem = 'idem-sale-scale-' + Date.now();
    const saleRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: saleIdem,
        cart: [{ id: scaleId, qty: 1, isScale: true, barcode: '999999999', subtotal: 10 }],
        amountPaid: 10,
      }),
    });
    const saleBody = await saleRes.json();
    expect(saleRes.status).toBe(200);
    const saleDocId = saleBody.document.id;

    const saleLedgerRows = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(saleDocId);
    const saleCogsRow = saleLedgerRows.find(r => r.account === 'COGS');
    console.log('[SCALE-OBSERVE Sale COGS row]:', saleCogsRow);

    // Return 1: 0.5 kg
    const ret1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'idem-ret1-scale-' + Date.now(),
        originalDocId: saleDocId,
        items: [{ productId: scaleId, returnQty: 0.5 }],
        refundMethod: 'cash',
      }),
    });
    expect(ret1Res.status).toBe(200);
    const ret1Body = await ret1Res.json();
    const ret1Ledger = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(ret1Body.document.id);
    const ret1Cogs = ret1Ledger.find(r => r.account === 'COGS');
    console.log('[SCALE-OBSERVE Return 1 COGS credit]:', ret1Cogs?.credit);

    // Return 2: 0.5 kg
    const ret2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'idem-ret2-scale-' + Date.now(),
        originalDocId: saleDocId,
        items: [{ productId: scaleId, returnQty: 0.5 }],
        refundMethod: 'cash',
      }),
    });
    expect(ret2Res.status).toBe(200);
    const ret2Body = await ret2Res.json();
    const ret2Ledger = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(ret2Body.document.id);
    const ret2Cogs = ret2Ledger.find(r => r.account === 'COGS');
    console.log('[SCALE-OBSERVE Return 2 COGS credit]:', ret2Cogs?.credit);

    const totalScaleCogsReversed = (ret1Cogs?.credit || 0) + (ret2Cogs?.credit || 0);
    console.log('[SCALE-COMPARISON]: Sale COGS Debit (DA):', saleCogsRow?.debit);
    console.log('[SCALE-COMPARISON]: Total Reversed COGS in Ledger (DA):', totalScaleCogsReversed);
  });
});
