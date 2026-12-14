import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wave-n1-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_wave_n1_secret_at_least_24_chars';

const serverModule = require('../index.js');
const { app, db } = serverModule;
const { restoreBatchFEFO } = require('../services/fefoService');
const { runIntegrityChecks } = require('../services/integrityCheck');

describe('Wave N1: Accounting, WAC, COGS Variance & FEFO Foundation for Negative Stock', () => {
  let testServer;
  let baseUrl;
  let adminToken;
  let mobileDeviceId = 'n1-scanner-1';

  beforeAll(async () => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });

    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users').run();
    const hash = bcrypt.hashSync('WaveN1TestPass123!', 10);
    db.prepare(
      `INSERT INTO users (id, full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (1, 'Wave N1 Admin', 'n1_admin', '!bcrypt-only!', ?, 3, 1, datetime('now'), 0, 1)`
    ).run(hash);

    adminToken = jwt.sign(
      { uid: 1, username: 'n1_admin', role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET
    );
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
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM inventory_adjustments').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM audit_logs').run();
    db.prepare('DELETE FROM products').run();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('negativeStockMode', 'allowNegativeStock')"
    ).run();
  });

  function insertProduct({
    name = 'N1 SKU',
    barcode = `N1-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    shopStock = 0,
    warehouseStock = 0,
    buyPrice = 100,
    sellPrice = 250,
    minStock = 5,
  }) {
    const info = db
      .prepare(
        `INSERT INTO products (name, barcode, category, unitType, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES (?, ?, 'test', 'piece', ?, ?, ?, ?, ?, ?, ?, 'out')`
      )
      .run(
        name,
        barcode,
        buyPrice,
        Math.round(buyPrice * 100),
        sellPrice,
        Math.round(sellPrice * 100),
        shopStock,
        warehouseStock,
        minStock
      );
    return Number(info.lastInsertRowid);
  }

  function seedInventoryGlBalance(cents, refPrefix = 'SEED-N1') {
    const absDzd = Math.round(Math.abs(cents) / 100);
    if (absDzd <= 0) return;
    const docId = `${refPrefix}-${Math.random().toString(16).slice(2, 8)}`;
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES (?, 'sale', '2026-12-14', ?, ?, 'posted', '{}')`
    ).run(docId, absDzd, absDzd * 100);
    if (cents > 0) {
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, '2026-12-14', 'Inventory', ?, 0, ?, 0, 'Seed Inventory', ?)`
      ).run(`LED-${docId}-1`, absDzd, absDzd * 100, docId);
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, '2026-12-14', 'Capital', 0, ?, 0, ?, 'Seed Inventory', ?)`
      ).run(`LED-${docId}-2`, absDzd, absDzd * 100, docId);
    } else {
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, '2026-12-14', 'COGS', ?, 0, ?, 0, 'Seed Oversold COGS', ?)`
      ).run(`LED-${docId}-1`, absDzd, absDzd * 100, docId);
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, '2026-12-14', 'Inventory', 0, ?, 0, ?, 'Seed Oversold COGS', ?)`
      ).run(`LED-${docId}-2`, absDzd, absDzd * 100, docId);
    }
  }

  function getInventoryGlCents() {
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(COALESCE(debitCents, 0) - COALESCE(creditCents, 0)), 0) AS bal FROM ledger WHERE account = 'Inventory'"
      )
      .get();
    return Number(row?.bal || 0);
  }

  function getCogsGlCents() {
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(COALESCE(debitCents, 0) - COALESCE(creditCents, 0)), 0) AS bal FROM ledger WHERE account = 'COGS'"
      )
      .get();
    return Number(row?.bal || 0);
  }

  it('1. preserves warehouse WAC and posts balanced COGS Variance when purchase covers negative shopStock', async () => {
    const productId = insertProduct({
      name: 'N1 Mixed Loc',
      shopStock: -5,
      warehouseStock: 5,
      buyPrice: 100,
    });
    // Net Inventory GL: +5 warehouse*100 - 5 oversold shop*100 = 0
    const res = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-mixed-loc-1',
        location: 'shop',
        products: [{ id: productId, qtyAdded: 5, buyPrice: 200 }],
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    expect(updated.shopStock).toBe(0);
    expect(updated.warehouseStock).toBe(5);
    // Warehouse 5 units remained untouched at 100 DZD; incoming 5 units solely covered -5 deficit
    expect(updated.buyPriceCents).toBe(10000);
    expect(updated.buyPrice).toBe(100);
    expect(body.document.details.cogsVarianceCents).toBe(50000);

    // GL Inventory: +1000 purchase debit - 500 COGS variance credit = 500 DZD == 5 * 100 valuation
    expect(getInventoryGlCents()).toBe(50000);
    expect(getCogsGlCents()).toBe(50000);

    const checkRes = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const invCheck = checkRes.checks.find(c => c.id === 'inventory_gl_vs_stock_valuation');
    expect(invCheck.samples[0].adjustedDiffCents).toBe(0);
  });

  it('2. posts full COGS Variance when zero-cost oversold SKU receives first purchase invoice', async () => {
    const productId = insertProduct({
      name: 'N1 Zero Cost Oversold',
      shopStock: -5,
      warehouseStock: 0,
      buyPrice: 0,
    });

    const res = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-zero-cost-1',
        location: 'shop',
        products: [{ id: productId, qtyAdded: 10, buyPrice: 120 }],
      }),
    });

    expect(res.status).toBe(200);
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    expect(updated.shopStock).toBe(5);
    expect(updated.buyPriceCents).toBe(12000);
    // Purchase DR Inventory 1200; COGS Variance: DR COGS 600 / CR Inventory 600 -> GL Inventory 600 == 5*120
    expect(getInventoryGlCents()).toBe(60000);
    expect(getCogsGlCents()).toBe(60000);
  });

  it('3. reverses COGS when new purchase cost is lower than estimated cost during negative stock', async () => {
    const productId = insertProduct({
      name: 'N1 Price Drop',
      shopStock: -5,
      warehouseStock: 0,
      buyPrice: 120,
    });
    seedInventoryGlBalance(-60000, 'SEED-DROP');

    const res = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-price-drop-1',
        location: 'shop',
        products: [{ id: productId, qtyAdded: 10, buyPrice: 100 }],
      }),
    });

    expect(res.status).toBe(200);
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    expect(updated.shopStock).toBe(5);
    expect(updated.buyPriceCents).toBe(10000);
    // -600 + 1000 purchase + 100 reverse variance = +500 DZD == 5 * 100 valuation
    expect(getInventoryGlCents()).toBe(50000);
    // +600 seeded COGS - 100 reverse variance = +500 DZD true COGS for the 5 oversold units
    expect(getCogsGlCents()).toBe(50000);
  });

  it('4. closes multi-invoice partial coverage of negative stock with zero GL-vs-Valuation drift', async () => {
    const productId = insertProduct({
      name: 'N1 Partial Coverage',
      shopStock: -5,
      warehouseStock: 0,
      buyPrice: 100,
    });
    seedInventoryGlBalance(-50000, 'SEED-PARTIAL');

    const p1 = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-partial-1',
        location: 'shop',
        products: [{ id: productId, qtyAdded: 3, buyPrice: 120 }],
      }),
    });
    expect(p1.status).toBe(200);
    let mid = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    expect(mid.shopStock).toBe(-2);
    expect(mid.buyPriceCents).toBe(10000); // preserved while still negative
    // -500 + 360 - 3*(120-100)=60 -> -200 DZD (-2 * 100)
    expect(getInventoryGlCents()).toBe(-20000);

    const p2 = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-partial-2',
        location: 'shop',
        products: [{ id: productId, qtyAdded: 2, buyPrice: 130 }],
      }),
    });
    expect(p2.status).toBe(200);
    mid = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    expect(mid.shopStock).toBe(0);
    expect(mid.buyPriceCents).toBe(13000);
    // -200 + 260 - 2*(130-100)=60 -> 0 DZD == Valuation 0!
    expect(getInventoryGlCents()).toBe(0);
    // True COGS: 3*120 + 2*130 = 620 DZD
    expect(getCogsGlCents()).toBe(62000);
  });

  it('5. reconciles incoming purchase FEFO batch quantities against positive post-coverage stock', async () => {
    const productId = insertProduct({
      name: 'N1 FEFO Purchase Reconcile',
      shopStock: -5,
      warehouseStock: 0,
      buyPrice: 100,
    });

    const res = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-pur-fefo-1',
        location: 'shop',
        products: [
          {
            id: productId,
            qtyAdded: 10,
            buyPrice: 110,
            batchNumber: 'LOT-NEG-COVER',
            expiryDate: '2028-05-01',
          },
        ],
      }),
    });
    expect(res.status).toBe(200);

    const batch = db
      .prepare('SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?')
      .get(productId, 'LOT-NEG-COVER');
    expect(batch.quantityCents).toBe(500); // 5 net on-hand units, NOT 10
    const prod = db
      .prepare('SELECT shopStock, expiryBatches FROM products WHERE id = ?')
      .get(productId);
    expect(prod.shopStock).toBe(5);
    expect(JSON.parse(prod.expiryBatches)[0].qty).toBe(5);
  });

  it('6. barcode merge preserves positive warehouse WAC and reconciles FEFO batches on negative shopStock', async () => {
    const productId = insertProduct({
      name: 'N1 Merge Negative',
      barcode: 'N1-MERGE-613',
      shopStock: -5,
      warehouseStock: 5,
      buyPrice: 100,
    });

    const res = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'N1 Merge Negative',
        barcode: 'N1-MERGE-613',
        buyPrice: 200,
        sellPrice: 300,
        shopStock: 10,
        warehouseStock: 0,
        expiryBatches: [
          { batchNo: 'LOT-MRG-1', qty: 10, expiryDate: '2028-02-01', location: 'shop' },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.product.shopStock).toBe(5);
    expect(body.product.warehouseStock).toBe(5);
    // 5 existing warehouse @ 100 + 5 surplus shop @ 200 => WAC 150
    expect(body.product.buyPriceCents).toBe(15000);
    const batch = db
      .prepare('SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?')
      .get(productId, 'LOT-MRG-1');
    expect(batch.quantityCents).toBe(500);
  });

  it('7. restoreBatchFEFO fallback & mobile count approval never fabricate batches or mis-mark status when <= 0', async () => {
    const productId = insertProduct({
      name: 'N1 Mobile & FEFO Cap',
      barcode: 'N1-MOB-001',
      shopStock: -5,
      warehouseStock: 0,
      buyPrice: 100,
    });
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, location, createdAt)
       VALUES ('B-N1-DEPLETED', ?, 'LOT-OLD-0', '2027-06-01', 0, 10000, 'shop', datetime('now'))`
    ).run(productId);

    // Legacy return fallback on negative-stock SKU must NOT revive depleted batch to +2
    restoreBatchFEFO(db, productId, 2, [], { location: 'shop' });
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-N1-DEPLETED')
        .quantityCents
    ).toBe(0);

    // Mobile count approving -5 -> 0 must set status='out' and NOT inflate depleted batch
    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, is_active, created_at)
       VALUES (?, 'N1 Scanner', 1, 1700000000)`
    ).run(mobileDeviceId);
    const evtId = 'evt-n1-count-0';
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, ?, 'inventory_count', 'N1-MOB-001', 'INSERT', '{"counted":0}', 1700000001, 'processed')`
    ).run(evtId, mobileDeviceId);
    const countId = db
      .prepare(
        `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
         VALUES (?, ?, 'N1-MOB-001', 0, 'pending', 1700000001)`
      )
      .run(evtId, mobileDeviceId).lastInsertRowid;

    const appRes = await fetch(`${baseUrl}/api/mobile/counts/${countId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(appRes.status).toBe(200);
    const updated = db
      .prepare('SELECT shopStock, status FROM products WHERE id = ?')
      .get(productId);
    expect(updated.shopStock).toBe(0);
    expect(updated.status).toBe('out');
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-N1-DEPLETED')
        .quantityCents
    ).toBe(0);
  });

  it('8. PUT /api/products/:id permits metadata/price edits on negative SKUs without bogus revaluation, blocks manual negative stock, and DELETE blocks negative stock without force', async () => {
    const negId = insertProduct({
      name: 'N1 Edit Neg',
      barcode: 'N1-EDIT-NEG',
      shopStock: -4,
      warehouseStock: 0,
      buyPrice: 100,
      sellPrice: 150,
    });
    const posId = insertProduct({
      name: 'N1 Edit Pos',
      barcode: 'N1-EDIT-POS',
      shopStock: 5,
      warehouseStock: 0,
      buyPrice: 100,
      sellPrice: 150,
    });

    // Updating name & buyPrice on existing negative-stock SKU succeeds & clamps pure revaluation
    const okEdit = await fetch(`${baseUrl}/api/products/${negId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'N1 Edit Neg Renamed', buyPrice: 140, sellPrice: 200 }),
    });
    expect(okEdit.status).toBe(200);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM documents WHERE id LIKE 'DOC-REVAL-%'").get().c
    ).toBe(0);

    // Manually worsening negative stock or setting positive stock to negative is still rejected (400)
    const worsenNeg = await fetch(`${baseUrl}/api/products/${negId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ shopStock: -6 }),
    });
    expect(worsenNeg.status).toBe(400);

    const introduceNeg = await fetch(`${baseUrl}/api/products/${posId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ shopStock: -2 }),
    });
    expect(introduceNeg.status).toBe(400);

    // DELETE negative-stock product blocked without force=true, allowed with ?force=true
    const delBlocked = await fetch(`${baseUrl}/api/products/${negId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delBlocked.status).toBe(409);
    const delBlockedBody = await delBlocked.json();
    expect(delBlockedBody.code).toBe('PRODUCT_HAS_STOCK');

    const delForced = await fetch(`${baseUrl}/api/products/${negId}?force=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delForced.status).toBe(200);
  });

  it('9. pack-unpack delta mode permits warehouse -> negative shop deficit reduction while blocking negative source', async () => {
    const prodId = insertProduct({
      name: 'N1 Transfer',
      shopStock: -5,
      warehouseStock: 10,
      buyPrice: 100,
    });

    const okTransfer = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-trf-pos-delta-1',
        productId: prodId,
        shopDelta: 2,
        warehouseDelta: -2,
      }),
    });
    expect(okTransfer.status).toBe(200);
    const afterOk = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(prodId);
    expect(afterOk).toEqual({ shopStock: -3, warehouseStock: 8 });

    const badTransfer = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        idempotencyKey: 'n1-trf-bad-delta-1',
        productId: prodId,
        shopDelta: -2,
        warehouseDelta: 2,
      }),
    });
    expect(badTransfer.status).toBe(400);
  });

  it('10. Data Doctor & integrityCheck guard intentional negative stock when policy is active', async () => {
    const prodId = insertProduct({
      name: 'N1 Doctor & Integrity',
      shopStock: -3,
      warehouseStock: 0,
      buyPrice: 100,
    });
    seedInventoryGlBalance(-30000, 'SEED-DOC-INT');

    // Mode off -> integrityCheck fails negative_stock as warning
    const offCheck = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const negOff = offCheck.checks.find(c => c.id === 'negative_stock');
    expect(negOff.severity).toBe('warning');
    expect(negOff.status).toBe('fail');
    const valOff = offCheck.checks.find(c => c.id === 'inventory_gl_vs_stock_valuation');
    expect(valOff.samples[0].openNegativeStockValueCents).toBe(30000);
    expect(valOff.samples[0].adjustedDiffCents).toBe(0);

    // Enable policy -> integrityCheck reports info (pass), Data Doctor blocks auto-fix without confirmation
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('negativeStockMode', 'global')"
    ).run();
    const onCheck = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const negOn = onCheck.checks.find(c => c.id === 'negative_stock');
    expect(negOn.severity).toBe('info');
    expect(negOn.status).toBe('pass');
    expect(negOn.count).toBe(1);

    const doctorBlocked = await fetch(`${baseUrl}/api/system/doctor/fix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        type: 'negativeStock',
        idempotencyKey: 'n1-doc-fix-block-1',
      }),
    });
    expect(doctorBlocked.status).toBe(409);
    const blockedBody = await doctorBlocked.json();
    expect(blockedBody.code).toBe('NEGATIVE_STOCK_POLICY_ACTIVE');
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(
      -3
    );

    const doctorConfirmed = await fetch(`${baseUrl}/api/system/doctor/fix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        type: 'negativeStock',
        confirmAccountingVariance: true,
        idempotencyKey: 'n1-doc-fix-confirm-1',
      }),
    });
    expect(doctorConfirmed.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(0);
  });
});
