import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import argon2 from 'argon2';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wave-n2-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_wave_n2_secret_at_least_24_chars';

const serverModule = require('../index.js');
const { app, db } = serverModule;
const { runIntegrityChecks } = require('../services/integrityCheck');

function buildHeaders(actor, json = false) {
  const headers = {};
  if (json) headers['Content-Type'] = 'application/json';
  if (actor && typeof actor === 'object') {
    if (actor.token) headers.Authorization = `Bearer ${actor.token}`;
    if (actor.role) headers['x-test-role'] = actor.role;
    if (actor.uid !== undefined) headers['x-test-uid'] = String(actor.uid);
  } else if (typeof actor === 'string' && actor) {
    headers.Authorization = `Bearer ${actor}`;
  }
  return headers;
}

async function postJson(url, body, actor) {
  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(actor, true),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function putJson(url, body, actor) {
  const res = await fetch(url, {
    method: 'PUT',
    headers: buildHeaders(actor, true),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function getJson(url, actor) {
  const res = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(actor, false),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe('Wave N2: Optional Negative Stock Server Policy, PIN Gate, Z-Report & Concurrency', () => {
  let testServer;
  let baseUrl;
  let adminToken;
  let cashierToken;

  beforeAll(async () => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    expect(db.name).not.toContain('SuperPOS_home');

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });

    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users').run();

    const adminRole = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get();
    const cashierRole = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get();
    const adminPinHash = await argon2.hash('2468');
    const adminPwdHash = bcrypt.hashSync('WaveN2AdminPass123!', 10);
    const cashierPinHash = await argon2.hash('1357');
    const cashierPwdHash = bcrypt.hashSync('WaveN2CashierPass123!', 10);

    db.prepare(
      `INSERT INTO users (id, full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (1, 'Wave N2 Supervisor', 'n2_admin', ?, ?, ?, 1, datetime('now'), 0, 1)`
    ).run(adminPinHash, adminPwdHash, adminRole.id);

    db.prepare(
      `INSERT INTO users (id, full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (2, 'Wave N2 Cashier', 'n2_cashier', ?, ?, ?, 1, datetime('now'), 0, 1)`
    ).run(cashierPinHash, cashierPwdHash, cashierRole.id);

    adminToken = {
      role: 'admin',
      uid: 1,
      token: jwt.sign(
        { uid: 1, username: 'n2_admin', role: 'admin', tokenVersion: 1 },
        process.env.JWT_SECRET
      ),
    };
    cashierToken = {
      role: 'cashier',
      uid: 2,
      token: jwt.sign(
        { uid: 2, username: 'n2_cashier', role: 'cashier', tokenVersion: 1 },
        process.env.JWT_SECRET
      ),
    };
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

  beforeEach(() => {
    db.prepare('DELETE FROM audit_logs').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM product_daily_sales').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM products').run();

    const resetSetting = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    resetSetting.run('negativeStockMode', 'off');
    resetSetting.run('allowNegativeStock', 'false');
    resetSetting.run('negativeStockMaxCap', '0');
    resetSetting.run('negativeStockBlockFefo', 'true');
    resetSetting.run('requirePinForNegativeStock', 'false');
    resetSetting.run('lockDate', '');
    resetSetting.run('tvaEnabled', 'false');
    resetSetting.run('enforceOpenShift', 'false');
  });

  it('1. Migration 0049 adds allowNegativeStock column with default 0 and product CRUD/merge preserves it', async () => {
    const cols = db.prepare('PRAGMA table_info("products")').all();
    const col = cols.find(c => c.name === 'allowNegativeStock');
    expect(col).toBeDefined();
    expect(String(col.dflt_value)).toBe('0');

    const resDefault = await postJson(
      `${baseUrl}/api/products`,
      {
        name: 'منتج افتراضي',
        barcode: 'N2-PROD-DEF-1',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 5,
      },
      adminToken
    );
    expect(resDefault.status).toBe(200);
    expect(resDefault.data.product.allowNegativeStock).toBe(0);

    const resOptIn = await postJson(
      `${baseUrl}/api/products`,
      {
        name: 'منتج مسموح بالسالب',
        barcode: 'N2-PROD-OPT-1',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 2,
        allowNegativeStock: true,
      },
      adminToken
    );
    expect(resOptIn.status).toBe(200);
    expect(resOptIn.data.product.allowNegativeStock).toBe(1);

    const listRes = await getJson(`${baseUrl}/api/products`, cashierToken);
    expect(listRes.status).toBe(200);
    const listedOptIn = listRes.data.find(p => p.id === resOptIn.data.product.id);
    expect(listedOptIn.allowNegativeStock).toBe(1);

    // Barcode merge without allowNegativeStock preserves existing opt-in = 1
    const mergeRes = await postJson(
      `${baseUrl}/api/products`,
      {
        name: 'منتج مسموح بالسالب',
        barcode: 'N2-PROD-OPT-1',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 3,
      },
      adminToken
    );
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.data.product.allowNegativeStock).toBe(1);
    expect(mergeRes.data.product.shopStock).toBe(5);

    // PUT updates flag from 1 -> 0 and records audit log
    const putRes = await putJson(
      `${baseUrl}/api/products/${resOptIn.data.product.id}`,
      { allowNegativeStock: false },
      adminToken
    );
    expect(putRes.status).toBe(200);
    expect(putRes.data.product.allowNegativeStock).toBe(0);

    const audit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'UPDATE_PRODUCT_NEGATIVE_STOCK_FLAG'")
      .get();
    expect(audit).toBeDefined();
    expect(JSON.parse(audit.details)).toMatchObject({ oldValue: 1, newValue: 0 });
  });

  it('2. Settings API validates negativeStockMode/maxCap, enforces admin role, syncs allowNegativeStock, and logs audits', async () => {
    const cashierAttempt = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'global' },
      cashierToken
    );
    expect(cashierAttempt.status).toBe(403);

    const badMode = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'always_free' },
      adminToken
    );
    expect(badMode.status).toBe(400);
    expect(badMode.data.code).toBe('INVALID_NEGATIVE_STOCK_MODE');

    const badCapNeg = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMaxCap: -5 },
      adminToken
    );
    expect(badCapNeg.status).toBe(400);
    expect(badCapNeg.data.code).toBe('INVALID_NEGATIVE_STOCK_CAP');

    const badCapBool = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMaxCap: true },
      adminToken
    );
    expect(badCapBool.status).toBe(400);
    expect(badCapBool.data.code).toBe('INVALID_NEGATIVE_STOCK_CAP');

    // Sync: negativeStockMode = per_product -> allowNegativeStock = 'true'
    const okPerProd = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'per_product', negativeStockMaxCap: 15 },
      adminToken
    );
    expect(okPerProd.status).toBe(200);
    expect(
      db.prepare("SELECT value FROM settings WHERE key = 'allowNegativeStock'").get().value
    ).toBe('true');
    expect(
      db.prepare("SELECT value FROM settings WHERE key = 'negativeStockMaxCap'").get().value
    ).toBe('15');

    // Sync: negativeStockMode = off -> allowNegativeStock = 'false'
    const okOff = await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'off' },
      adminToken
    );
    expect(okOff.status).toBe(200);
    expect(
      db.prepare("SELECT value FROM settings WHERE key = 'allowNegativeStock'").get().value
    ).toBe('false');

    // Legacy allowNegativeStock = true alone -> negativeStockMode = 'global'
    const okLegacy = await postJson(
      `${baseUrl}/api/settings`,
      { allowNegativeStock: true },
      adminToken
    );
    expect(okLegacy.status).toBe(200);
    expect(
      db.prepare("SELECT value FROM settings WHERE key = 'negativeStockMode'").get().value
    ).toBe('global');

    const audits = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'UPDATE_NEGATIVE_STOCK_POLICY'")
      .all();
    expect(audits.length).toBeGreaterThanOrEqual(4);
  });

  it('3. Default mode=off blocks oversell with 409 INSUFFICIENT_STOCK and zero stock/ledger mutations', async () => {
    const prodRes = await postJson(
      `${baseUrl}/api/products`,
      {
        name: 'سلعة مقفولة',
        barcode: 'N2-OFF-1',
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 3,
        allowNegativeStock: true,
      },
      adminToken
    );
    const prodId = prodRes.data.product.id;

    const saleRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-off-sale-1',
        paymentMethod: 'cash',
        amountPaid: 1000,
        cart: [{ id: prodId, qty: 5 }],
      },
      cashierToken
    );

    expect(saleRes.status).toBe(409);
    expect(saleRes.data.code).toBe('INSUFFICIENT_STOCK');
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(3);
    expect(
      db.prepare('SELECT COUNT(*) as c FROM stock_ledger WHERE product_id = ?').get(prodId).c
    ).toBe(1); // Only initial stock row from product creation
  });

  it('4. Mode=per_product permits opted-in SKU & opted-in composite components, rejects non-opted SKU', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'per_product', negativeStockMaxCap: 0 },
      adminToken
    );

    const allowedProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'مسموح بالسالب',
          barcode: 'N2-PP-ALLOW',
          buyPrice: 80,
          sellPrice: 120,
          shopStock: 1,
          allowNegativeStock: true,
        },
        adminToken
      )
    ).data.product;

    const blockedProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'غير مسموح بالسالب',
          barcode: 'N2-PP-BLOCK',
          buyPrice: 80,
          sellPrice: 120,
          shopStock: 1,
          allowNegativeStock: false,
        },
        adminToken
      )
    ).data.product;

    // 4a: Allowed SKU succeeds -> shopStock = 1 - 4 = -3
    const okSale = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pp-allow-sale',
        paymentMethod: 'cash',
        amountPaid: 480,
        cart: [{ id: allowedProd.id, qty: 4 }],
      },
      cashierToken
    );
    expect(okSale.status).toBe(200);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(allowedProd.id).shopStock
    ).toBe(-3);
    expect(okSale.data.document.details.hasNegativeStock).toBe(true);
    expect(okSale.data.document.details.negativeStockModeUsed).toBe('per_product');
    expect(okSale.data.document.details.oversoldItems).toHaveLength(1);
    expect(okSale.data.document.details.oversoldItems[0]).toMatchObject({
      productId: allowedProd.id,
      oversoldQty: 3,
      stockBefore: 1,
      stockAfter: -3,
    });
    const saleAudit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'NEGATIVE_STOCK_SALE'")
      .get();
    expect(saleAudit).toBeDefined();

    // 4b: Non-opted SKU fails with 409 INSUFFICIENT_STOCK
    const blockedSale = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pp-block-sale',
        paymentMethod: 'cash',
        amountPaid: 480,
        cart: [{ id: blockedProd.id, qty: 4 }],
      },
      cashierToken
    );
    expect(blockedSale.status).toBe(409);
    expect(blockedSale.data.code).toBe('INSUFFICIENT_STOCK');

    // 4c: Composite product with 1 opted-in component (allowed) vs 1 non-opted component (blocked)
    const compAllowed = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'حزمة مسموحة',
          barcode: 'N2-COMP-OK',
          buyPrice: 160,
          sellPrice: 250,
          shopStock: 0,
          metadata: {
            isComposite: true,
            components: [{ productId: allowedProd.id, quantity: 2 }],
          },
        },
        adminToken
      )
    ).data.product;

    const compBlocked = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'حزمة مرفوضة',
          barcode: 'N2-COMP-NO',
          buyPrice: 160,
          sellPrice: 250,
          shopStock: 0,
          metadata: {
            isComposite: true,
            components: [{ productId: blockedProd.id, quantity: 2 }],
          },
        },
        adminToken
      )
    ).data.product;

    const okCompSale = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pp-comp-ok',
        paymentMethod: 'cash',
        amountPaid: 250,
        cart: [{ id: compAllowed.id, qty: 1 }],
      },
      cashierToken
    );
    expect(okCompSale.status).toBe(200);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(allowedProd.id).shopStock
    ).toBe(-5);

    const blockedCompSale = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pp-comp-no',
        paymentMethod: 'cash',
        amountPaid: 250,
        cart: [{ id: compBlocked.id, qty: 1 }],
      },
      cashierToken
    );
    expect(blockedCompSale.status).toBe(409);
    expect(blockedCompSale.data.code).toBe('INSUFFICIENT_STOCK');
  });

  it('5. Mode=global enforces cumulative negativeStockMaxCap and negativeStockBlockFefo guard', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      {
        negativeStockMode: 'global',
        negativeStockMaxCap: 5,
        negativeStockBlockFefo: true,
      },
      adminToken
    );

    const stdProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'منتج عادي',
          barcode: 'N2-CAP-1',
          buyPrice: 50,
          sellPrice: 100,
          shopStock: 2,
        },
        adminToken
      )
    ).data.product;

    // Duplicate lines in same cart: 2 - (4 + 4) = -6 breaches maxCap 5
    const breachRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-cap-breach',
        paymentMethod: 'cash',
        amountPaid: 800,
        cart: [
          { id: stdProd.id, qty: 4 },
          { id: stdProd.id, qty: 4 },
        ],
      },
      cashierToken
    );
    expect(breachRes.status).toBe(409);
    expect(breachRes.data.code).toBe('NEGATIVE_STOCK_CAP_EXCEEDED');
    expect(breachRes.data.maxCap).toBe(5);
    expect(breachRes.data.projectedStock).toBe(-6);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(stdProd.id).shopStock
    ).toBe(2);

    // Exact cap boundary: 2 - 7 = -5 passes
    const edgeRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-cap-edge',
        paymentMethod: 'cash',
        amountPaid: 700,
        cart: [{ id: stdProd.id, qty: 7 }],
      },
      cashierToken
    );
    expect(edgeRes.status).toBe(200);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(stdProd.id).shopStock
    ).toBe(-5);

    // FEFO product protection
    const fefoProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'حليب بصلاحية',
          barcode: 'N2-FEFO-1',
          buyPrice: 90,
          sellPrice: 120,
          shopStock: 2,
          expiryBatches: [
            { batchNo: 'B-2030', qty: 2, expiryDate: '2030-12-31', location: 'shop' },
          ],
        },
        adminToken
      )
    ).data.product;

    const fefoBlocked = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-fefo-block',
        paymentMethod: 'cash',
        amountPaid: 480,
        cart: [{ id: fefoProd.id, qty: 4 }],
      },
      cashierToken
    );
    expect(fefoBlocked.status).toBe(409);
    expect(fefoBlocked.data.code).toBe('NEGATIVE_STOCK_FEFO_BLOCKED');

    // Disable FEFO guard -> succeeds while product_batches stays >= 0
    await postJson(`${baseUrl}/api/settings`, { negativeStockBlockFefo: false }, adminToken);

    const fefoAllowed = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-fefo-allow',
        paymentMethod: 'cash',
        amountPaid: 480,
        cart: [{ id: fefoProd.id, qty: 4 }],
      },
      cashierToken
    );
    expect(fefoAllowed.status).toBe(200);
    expect(
      db.prepare('SELECT shopStock FROM products WHERE id = ?').get(fefoProd.id).shopStock
    ).toBe(-2);
    const minBatchQty = db
      .prepare('SELECT MIN(quantityCents) as m FROM product_batches WHERE productId = ?')
      .get(fefoProd.id).m;
    expect(minBatchQty ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('6. requirePinForNegativeStock skips normal sales, returns 403 (NEVER 401) on missing/wrong PIN with full rollback, and succeeds on valid admin PIN', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      {
        negativeStockMode: 'global',
        negativeStockMaxCap: 0,
        requirePinForNegativeStock: true,
      },
      adminToken
    );

    const prod = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'منتج حساس للـ PIN',
          barcode: 'N2-PIN-1',
          buyPrice: 100,
          sellPrice: 150,
          shopStock: 3,
        },
        adminToken
      )
    ).data.product;

    // In-stock sale passes without PIN
    const normalRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pin-normal',
        paymentMethod: 'cash',
        amountPaid: 300,
        cart: [{ id: prod.id, qty: 2 }],
      },
      cashierToken
    );
    expect(normalRes.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      1
    );

    // Oversold without PIN -> 403 NEGATIVE_STOCK_PIN_REQUIRED (NOT 401)
    const missingPinRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pin-missing',
        paymentMethod: 'cash',
        amountPaid: 450,
        cart: [{ id: prod.id, qty: 3 }],
      },
      cashierToken
    );
    expect(missingPinRes.status).toBe(403);
    expect(missingPinRes.status).not.toBe(401);
    expect(missingPinRes.data.code).toBe('NEGATIVE_STOCK_PIN_REQUIRED');
    expect(Array.isArray(missingPinRes.data.oversoldItems)).toBe(true);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      1
    );

    // Wrong PIN -> 403 INVALID_SUPERVISOR_PIN (NOT 401) with full rollback
    const wrongPinRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pin-wrong',
        paymentMethod: 'cash',
        amountPaid: 450,
        supervisorPin: '9999',
        cart: [{ id: prod.id, qty: 3 }],
      },
      cashierToken
    );
    expect(wrongPinRes.status).toBe(403);
    expect(wrongPinRes.status).not.toBe(401);
    expect(wrongPinRes.data.code).toBe('INVALID_SUPERVISOR_PIN');
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      1
    );
    expect(
      db.prepare('SELECT COUNT(*) as c FROM stock_ledger WHERE product_id = ?').get(prod.id).c
    ).toBe(2); // initial + normalRes only

    // Valid supervisor PIN ('2468') -> 200
    const validPinRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-pin-valid',
        paymentMethod: 'cash',
        amountPaid: 450,
        supervisorPin: '2468',
        cart: [{ id: prod.id, qty: 3 }],
      },
      cashierToken
    );
    expect(validPinRes.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      -2
    );
    expect(validPinRes.data.document.details.negativeStockSupervisor).toMatchObject({
      id: 1,
      fullName: 'Wave N2 Supervisor',
    });
  });

  it('7. Zero-cost (buyPrice=0) oversell preserves costCents=0 in Z-Report after later buyPrice edit and reports oversoldSummary', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'global', negativeStockMaxCap: 0 },
      adminToken
    );

    const openRes = await postJson(
      `${baseUrl}/api/shifts/open`,
      { openingFloatCents: 0 },
      cashierToken
    );
    expect(openRes.status).toBe(201);
    const shiftId = openRes.data.shiftId;

    const zeroCostProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'منتج بدون تكلفة أولية',
          barcode: 'N2-ZERO-1',
          buyPrice: 0,
          sellPrice: 600,
          shopStock: 0,
        },
        adminToken
      )
    ).data.product;

    const saleRes = await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-zero-cost-sale',
        paymentMethod: 'cash',
        amountPaid: 1200,
        cart: [{ id: zeroCostProd.id, qty: 2 }],
      },
      cashierToken
    );
    expect(saleRes.status).toBe(200);
    expect(saleRes.data.document.details.hasZeroCostOversold).toBe(true);
    expect(saleRes.data.document.details.cart[0].costCents).toBe(0);
    expect(saleRes.data.document.details.cart[0].hasMissingCost).toBe(true);

    // Simulate later invoice updating buyPrice to 500 DZD AFTER the sale already closed
    await putJson(`${baseUrl}/api/products/${zeroCostProd.id}`, { buyPrice: 500 }, adminToken);

    const closeRes = await postJson(
      `${baseUrl}/api/shifts/${shiftId}/close`,
      { actualCashCents: 120000 },
      cashierToken
    );
    expect(closeRes.status).toBe(200);
    const zReport = closeRes.data.zReport;

    // Historical 0-cost snapshot at sale time MUST NOT mutate retroactively to 500 * 2 = 100000 cents!
    expect(zReport.profitability.revenueCents).toBe(120000);
    expect(zReport.profitability.cogsCents).toBe(0);

    // Z-Report oversoldSummary contains exact shift oversold details
    expect(zReport.oversoldSummary).toMatchObject({
      oversoldSalesCount: 1,
      oversoldItemsCount: 1,
      totalOversoldQty: 2,
      hasZeroCostOversold: true,
    });
    expect(zReport.oversoldSummary.items[0]).toMatchObject({
      productId: zeroCostProd.id,
      productName: 'منتج بدون تكلفة أولية',
      totalOversoldQty: 2,
      occurrences: 1,
      minStockAfter: -2,
      hasMissingCost: true,
    });
  });

  it('8. Concurrent checkouts under negativeStockMaxCap=5 never breach -5 floor', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'global', negativeStockMaxCap: 5 },
      adminToken
    );

    const prod = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'منتج متزامن',
          barcode: 'N2-CONC-1',
          buyPrice: 100,
          sellPrice: 200,
          shopStock: 0,
        },
        adminToken
      )
    ).data.product;

    // 6 parallel orders of qty=2 each against cap=5 -> at most 2 can succeed (-4), 3rd would hit -6!
    const attempts = Array.from({ length: 6 }, (_, i) =>
      postJson(
        `${baseUrl}/api/checkout`,
        {
          idempotencyKey: `n2-conc-${i}`,
          paymentMethod: 'cash',
          amountPaid: 400,
          cart: [{ id: prod.id, qty: 2 }],
        },
        cashierToken
      )
    );

    const results = await Promise.all(attempts);
    const successes = results.filter(r => r.status === 200);
    const capRejections = results.filter(
      r => r.status === 409 && r.data.code === 'NEGATIVE_STOCK_CAP_EXCEEDED'
    );

    expect(successes.length).toBe(2);
    expect(capRejections.length).toBe(4);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      -4
    );
  });

  it('9. runIntegrityChecks under per_product marks authorized negative stock as info/pass and unauthorized negative stock as warning/fail', async () => {
    await postJson(
      `${baseUrl}/api/settings`,
      { negativeStockMode: 'per_product', negativeStockMaxCap: 0 },
      adminToken
    );

    const allowedProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'سالب مصرح',
          barcode: 'N2-INT-OK',
          buyPrice: 50,
          sellPrice: 100,
          shopStock: 0,
          allowNegativeStock: true,
        },
        adminToken
      )
    ).data.product;

    // Oversell the allowed product to -2
    await postJson(
      `${baseUrl}/api/checkout`,
      {
        idempotencyKey: 'n2-int-ok-sale',
        paymentMethod: 'cash',
        amountPaid: 200,
        cart: [{ id: allowedProd.id, qty: 2 }],
      },
      cashierToken
    );

    const reportPass = runIntegrityChecks(db);
    const checkPass = reportPass.checks.find(c => c.id === 'negative_stock');
    expect(checkPass.severity).toBe('info');
    expect(checkPass.status).toBe('pass');
    expect(checkPass.count).toBe(1);

    // Now create an unauthorized product and force negative stock directly
    const unauthProd = (
      await postJson(
        `${baseUrl}/api/products`,
        {
          name: 'سالب غير مصرح',
          barcode: 'N2-INT-BAD',
          buyPrice: 50,
          sellPrice: 100,
          shopStock: 0,
          allowNegativeStock: false,
        },
        adminToken
      )
    ).data.product;
    db.prepare('UPDATE products SET shopStock = -1 WHERE id = ?').run(unauthProd.id);

    const reportFail = runIntegrityChecks(db);
    const checkFail = reportFail.checks.find(c => c.id === 'negative_stock');
    expect(checkFail.severity).toBe('warning');
    expect(checkFail.status).toBe('fail');
    expect(checkFail.samples).toContain(unauthProd.id);
    expect(checkFail.samples).not.toContain(allowedProd.id);
  });
});
