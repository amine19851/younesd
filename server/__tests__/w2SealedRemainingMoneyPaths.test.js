import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-w2a-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_w2a_test_secret_at_least_24_chars';
process.env.AUDIT_CHAIN_KEY = 'superpos_w2a_audit_chain_key_at_least_32_bytes_long';

const serverModule = require('../index.js');
const { app, db } = serverModule;
const {
  appendAudit,
  verifyChain,
  startChainIntegrityWatch,
} = require('../services/auditLog.service');
const { recordCustomerOpeningBalance } = require('../services/customerOpeningBalanceService');
const purchaseService = require('../services/purchaseService');

describe('Wave W2-A — Seal Remaining Financial Paths & Windowed verifyChain', () => {
  let server;
  let baseUrl;

  async function reqJson(method, urlPath, body, headers = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
        'x-test-uid': '1',
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  beforeEach(async () => {
    if (!server) {
      server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      baseUrl = `http://127.0.0.1:${server.address().port}`;
    }
  });

  function countAction(action) {
    return db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE action = ?').get(action).c;
  }

  it('seals RETURN_QUICK, PURCHASE_CREATED, SUPPLIER_PAYMENT, SUPPLIER_RETURN, STOCK_ADJUSTMENT, OPENING_BALANCE_CREATED, MOBILE_COUNT_APPROVED, MOBILE_ORDER_CREATED', async () => {
    // Ensure a product exists
    const prodBarcode = `613999${Date.now().toString().slice(-6)}`;
    const prodInfo = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
         VALUES (?, ?, 100, 150, 10000, 15000, 20, 10, 'active')`
      )
      .run(`W2A Product ${prodBarcode}`, prodBarcode);
    const productId = Number(prodInfo.lastInsertRowid);

    // Ensure a supplier exists with balance
    const supId = `sup-w2a-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`INSERT INTO suppliers (id, name, phone, balanceCents) VALUES (?, ?, ?, ?)`).run(
      supId,
      'مورد W2A',
      '0555000111',
      500000
    );

    // Ensure a customer exists for opening balance
    const custInfo = db
      .prepare(`INSERT INTO customers (name, phone, currentDebtCents) VALUES (?, ?, ?)`)
      .run('عميل W2A', '0666000222', 0);
    const customerId = Number(custInfo.lastInsertRowid);

    // 1. RETURN_QUICK
    const beforeQuick = countAction('RETURN_QUICK');
    const quickRes = await reqJson('POST', '/api/returns/quick', {
      idempotencyKey: `w2a-quick-${crypto.randomUUID()}`,
      refundMethod: 'cash',
      cart: [{ id: productId, qty: 1, price: 150 }],
      reason: 'w2a test',
    });
    expect(quickRes.status, JSON.stringify(quickRes.data)).toBe(200);
    expect(countAction('RETURN_QUICK')).toBe(beforeQuick + 1);

    // 2. PURCHASE_CREATED
    const beforePurchase = countAction('PURCHASE_CREATED');
    const purchaseRes = purchaseService.recordPurchaseReceipt({
      idempotencyKey: `w2a-pur-${crypto.randomUUID()}`,
      actor: { id: 1, username: 'admin' },
      body: {
        supplierId: supId,
        items: [{ id: productId, qtyAdded: 2, buyPrice: 100, sellPrice: 150 }],
        paidAmount: 0,
      },
    });
    expect(purchaseRes.duplicate).toBe(false);
    expect(countAction('PURCHASE_CREATED')).toBe(beforePurchase + 1);

    // 3. SUPPLIER_PAYMENT
    const beforeSupPay = countAction('SUPPLIER_PAYMENT');
    const supPayRes = await reqJson('POST', `/api/suppliers/${supId}/payment`, {
      idempotencyKey: `w2a-spay-${crypto.randomUUID()}`,
      amount: 1000,
      paymentMethod: 'cash',
    });
    expect(supPayRes.status, JSON.stringify(supPayRes.data)).toBe(200);
    expect(countAction('SUPPLIER_PAYMENT')).toBe(beforeSupPay + 1);

    // 4. SUPPLIER_RETURN
    const beforeSupRet = countAction('SUPPLIER_RETURN');
    const supRetRes = await reqJson('POST', `/api/suppliers/${supId}/return`, {
      idempotencyKey: `w2a-sret-${crypto.randomUUID()}`,
      amountCents: 10000,
      items: [{ id: productId, qty: 1, buyPrice: 100 }],
      reason: 'damaged',
    });
    expect(supRetRes.status, JSON.stringify(supRetRes.data)).toBe(200);
    expect(countAction('SUPPLIER_RETURN')).toBe(beforeSupRet + 1);

    // 5. STOCK_ADJUSTMENT
    const beforeAdj = countAction('STOCK_ADJUSTMENT');
    const adjRes = await reqJson('POST', '/api/inventory/adjust', {
      idempotencyKey: `w2a-adj-${crypto.randomUUID()}`,
      productId,
      newShop: 23,
      newWarehouse: 10,
      reason: 'w2a cycle count',
    });
    expect(adjRes.status, JSON.stringify(adjRes.data)).toBe(200);
    expect(countAction('STOCK_ADJUSTMENT')).toBe(beforeAdj + 1);

    // 6. OPENING_BALANCE_CREATED
    const beforeOpn = countAction('OPENING_BALANCE_CREATED');
    const opnRes = recordCustomerOpeningBalance(db, {
      customerId,
      customerName: 'عميل W2A',
      openingDebtCents: 25000,
      actorId: 1,
    });
    expect(opnRes?.docId).toBeTruthy();
    expect(countAction('OPENING_BALANCE_CREATED')).toBe(beforeOpn + 1);

    // 7. MOBILE_COUNT_APPROVED
    const mobEvtId = `evt-w2a-${crypto.randomUUID()}`;
    const mobTs = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT OR IGNORE INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
       VALUES ('dev-w2a', 'Phone W2A', 'hash-w2a', 1, ?)`
    ).run(mobTs);
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, 'dev-w2a', 'inventory_count', ?, 'create', '{}', ?, 'processed')`
    ).run(mobEvtId, prodBarcode, mobTs);
    const countInfo = db
      .prepare(
        `INSERT INTO pending_mobile_counts (event_id, barcode, counted_quantity, device_id, created_at, status)
         VALUES (?, ?, ?, 'dev-w2a', ?, 'pending')`
      )
      .run(mobEvtId, prodBarcode, 22, mobTs);
    const countId = Number(countInfo.lastInsertRowid);
    const beforeMobApprove = countAction('MOBILE_COUNT_APPROVED');
    const mobApproveRes = await reqJson('POST', `/api/mobile/counts/${countId}/approve`, {
      force: true,
    });
    expect(mobApproveRes.status, JSON.stringify(mobApproveRes.data)).toBe(200);
    expect(countAction('MOBILE_COUNT_APPROVED')).toBe(beforeMobApprove + 1);

    // 8. MOBILE_ORDER_CREATED
    const beforeMobOrder = countAction('MOBILE_ORDER_CREATED');
    const mobOrderRes = await reqJson(
      'POST',
      '/api/mobile/orders',
      { items: [{ productId, quantity: 1 }], orderType: 'takeaway' },
      { 'x-idempotency-key': `w2a-mord-${crypto.randomUUID()}` }
    );
    expect(mobOrderRes.status, JSON.stringify(mobOrderRes.data)).toBe(201);
    expect(countAction('MOBILE_ORDER_CREATED')).toBe(beforeMobOrder + 1);

    // Full chain must stay intact across all 8 newly sealed actions
    expect(verifyChain(db).ok).toBe(true);
  });

  it('verifyChain supports windowed checks and startChainIntegrityWatch runs windowed by default', () => {
    const mig0050 = fs.readFileSync(
      path.resolve(__dirname, '..', 'migrations', '0050_audit_log.sql'),
      'utf8'
    );
    const mig0052 = fs.readFileSync(
      path.resolve(__dirname, '..', 'migrations', '0052_audit_chain_continuity.sql'),
      'utf8'
    );
    const memDb = new Database(':memory:');
    memDb.exec(mig0050);
    memDb.exec(mig0052);
    try {
      for (let i = 1; i <= 12; i += 1) {
        appendAudit(memDb, { action: `evt_${i}`, actorId: 1 });
      }

      const windowed = verifyChain(memDb, { windowSize: 5 });
      expect(windowed).toEqual({
        ok: true,
        checked: 5,
        firstBrokenId: null,
        windowed: true,
      });

      // Tamper row 10 (inside the last 5 rows: 8..12) after dropping update trigger
      memDb.exec('DROP TRIGGER IF EXISTS trg_audit_log_no_update');
      memDb.prepare(`UPDATE audit_log SET payload_json = '{"tampered":true}' WHERE id = 10`).run();

      const broken = verifyChain(memDb, { windowSize: 5 });
      expect(broken.ok).toBe(false);
      expect(broken.firstBrokenId).toBe(10);

      // Periodic watch with windowSize: 5 reports the break without rescanning all 12 rows
      const errors = [];
      const watch = startChainIntegrityWatch(memDb, {
        windowSize: 5,
        logger: { error: msg => errors.push(msg) },
      });
      try {
        const res = watch.checkOnce();
        expect(res.ok).toBe(false);
        expect(res.firstBrokenId).toBe(10);
        expect(errors.length).toBe(1);
      } finally {
        watch.stop();
      }
    } finally {
      memDb.close();
    }
  });
});
