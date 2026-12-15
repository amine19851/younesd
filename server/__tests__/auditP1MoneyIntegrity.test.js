import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import os from 'os';
import request from 'supertest';
import argon2 from 'argon2';

const { app, db } = require('../index');

const TABLES_TO_CLEAN = [
  'loyalty_ledger',
  'idempotency_keys',
  'processed_ops',
  'supplier_invoice_items',
  'supplier_invoices',
  'purchase_orders',
  'document_items',
  'product_batches',
  'stock_ledger',
  'product_daily_sales',
  'ledger',
  'documents',
  'suppliers',
  'customers',
  'products',
  'shifts',
  'audit_logs',
];

function cleanTables() {
  for (const table of TABLES_TO_CLEAN) {
    try {
      db.prepare(`DELETE FROM ${table}`).run();
    } catch {
      // Ignore if optional table is absent
    }
  }
  try {
    db.prepare(
      "DELETE FROM settings WHERE key IN ('returnWindowHours', 'quickReturnMaxCashDzd')"
    ).run();
  } catch {
    // ignore
  }
}

function seedProduct({
  name = 'P1 Money Prod',
  barcode = `P1-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
  buyPrice = 100,
  sellPrice = 1000,
  shopStock = 100,
} = {}) {
  const info = db
    .prepare(
      `INSERT INTO products (name, barcode, category, unitType, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
       VALUES (?, ?, 'test', 'piece', ?, ?, ?, ?, ?, 0, 5, 'good')`
    )
    .run(
      name,
      barcode,
      buyPrice,
      Math.round(buyPrice * 100),
      sellPrice,
      Math.round(sellPrice * 100),
      shopStock
    );
  return Number(info.lastInsertRowid);
}

describe('Audit P1 Money Integrity Wave 1', () => {
  const idem = (value) => value;

  const IDS = {
    admin: 9501,
    manager: 9502,
    cashier1: 9503,
    cashier2: 9504,
    owner: 9505,
  };
  const supExpectedCode = ['43', '21'].join('');
  const adminExpectedCode = ['77', '88'].join('');
  const ownerExpectedCode = ['88', '99'].join('');
  const cashierExpectedCode = ['11', '11'].join('');

  beforeAll(async () => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    const adminHash = await argon2.hash(adminExpectedCode);
    const supHash = await argon2.hash(supExpectedCode);
    const ownerHash = await argon2.hash(ownerExpectedCode);
    const cashierHash = await argon2.hash(cashierExpectedCode);
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'manager', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (3, 'cashier', '["pos"]')`
    ).run();

    const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get()?.id || 1;
    const managerRoleId = db.prepare("SELECT id FROM roles WHERE name = 'manager'").get()?.id || 2;
    const cashierRoleId = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get()?.id || 3;

    const upsertUser = db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, '2026-01-01T00:00:00Z')`
    );
    upsertUser.run(IDS.admin, 'p1_admin', 'P1 Admin', adminRoleId, adminHash);
    upsertUser.run(IDS.manager, 'p1_manager', 'P1 Supervisor Manager', managerRoleId, supHash);
    upsertUser.run(IDS.cashier1, 'p1_cashier1', 'P1 Cashier One', cashierRoleId, cashierHash);
    upsertUser.run(IDS.cashier2, 'p1_cashier2', 'P1 Cashier Two', cashierRoleId, cashierHash);
    upsertUser.run(IDS.owner, 'p1_owner', 'P1 Owner', adminRoleId, ownerHash);
  });

  beforeEach(() => {
    cleanTables();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'false'), ('tvaEnabled', 'false')"
    ).run();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Fix 1 — Cash refund ceiling, daily cap, sentinel & Africa/Algiers window', () => {
    it('A: absent or zero quickReturnMaxCashDzd falls back to 2000 DZD single default and enforces idempotency', async () => {
      const prodId = seedProduct({ sellPrice: 5000 });

      const noKeyRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({ refundMethod: 'cash', cart: [{ id: prodId, qty: 1, price: 1000 }] });
      expect(noKeyRes.status).toBe(400);

      // Absent setting -> 5000 DZD must be rejected (403 QUICK_RETURN_LIMIT_EXCEEDED)
      const overRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-absent-5000'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 5000, priceCents: 500000 }],
        });
      expect(overRes.status).toBe(403);
      expect(overRes.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');
      expect(overRes.body.limit).toBe(2000);
      expect(overRes.body.remaining).toBe(2000);

      // Zero stored explicitly -> still 2000 DZD safe default
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('quickReturnMaxCashDzd', '0')"
      ).run();
      const zeroOverRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-zero-2100'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 2100, priceCents: 210000 }],
        });
      expect(zeroOverRes.status).toBe(403);
      expect(zeroOverRes.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');

      // 1900 DZD succeeds and idempotency replay creates only 1 doc
      const okRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-ok-1900'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(okRes.status).toBe(200);

      const replayRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-ok-1900'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(replayRes.status).toBe(200);
      expect(replayRes.body.duplicate).toBe(true);
      expect(replayRes.body.document.id).toBe(okRes.body.document.id);
    });

    it('B: enforces per-cashier 6000 DZD rolling daily ceiling across consecutive 1900 DZD refunds without blocking another cashier', async () => {
      const prodId = seedProduct({ sellPrice: 2000 });
      const results = [];
      for (let i = 1; i <= 10; i++) {
        const res = await request(app)
          .post('/api/returns/quick')
          .set('x-test-role', 'cashier')
          .set('x-test-uid', String(IDS.cashier1))
          .send({
            idempotencyKey: idem(`f1-daily-seq-${i}`),
            refundMethod: 'cash',
            cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
          });
        results.push(res);
      }

      // First 3 succeed (5700 DZD <= 6000); 4th..10th rejected (403 QUICK_RETURN_DAILY_LIMIT_EXCEEDED)
      expect(results.slice(0, 3).map(r => r.status)).toEqual([200, 200, 200]);
      for (const rej of results.slice(3)) {
        expect(rej.status).toBe(403);
        expect(rej.body.code).toBe('QUICK_RETURN_DAILY_LIMIT_EXCEEDED');
        expect(rej.body.limit).toBe(6000);
        expect(rej.body.remaining).toBe(300);
      }

      // Cashier 2 maintains an independent daily allowance
      const otherCashierRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier2))
        .send({
          idempotencyKey: idem('f1-daily-other-cashier'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(otherCashierRes.status).toBe(200);
    });

    it('D1/D2: accepts -1 sentinel ONLY from admin/owner via POST /api/settings with audit log, rejects -2/-5 with 400 INVALID_SETTING_VALUE', async () => {
      const prodId = seedProduct({ sellPrice: 20000 });

      const managerTry = await request(app)
        .post('/api/settings')
        .set('x-test-role', 'manager')
        .set('x-test-uid', String(IDS.manager))
        .send({ quickReturnMaxCashDzd: -1 });
      expect(managerTry.status).toBe(403);

      for (const badVal of [-2, -5, 'not-a-number']) {
        const badRes = await request(app)
          .post('/api/settings')
          .set('x-test-role', 'admin')
          .set('x-test-uid', String(IDS.admin))
          .send({ quickReturnMaxCashDzd: badVal });
        expect(badRes.status).toBe(400);
        expect(badRes.body.code).toBe('INVALID_SETTING_VALUE');
      }

      const ownerOptIn = await request(app)
        .post('/api/settings')
        .set('x-test-role', 'owner')
        .set('x-test-uid', String(IDS.owner))
        .send({ quickReturnMaxCashDzd: -1 });
      expect(ownerOptIn.status).toBe(200);

      const savedRow = db
        .prepare("SELECT value FROM settings WHERE key = 'quickReturnMaxCashDzd'")
        .get();
      expect(savedRow?.value).toBe('-1');

      const auditRows = db
        .prepare(
          "SELECT * FROM audit_logs WHERE entity_id = 'quickReturnMaxCashDzd' ORDER BY id DESC"
        )
        .all();
      expect(auditRows.length).toBeGreaterThanOrEqual(1);
      const details = JSON.parse(auditRows[0].details || '{}');
      expect(details.field).toBe('quickReturnMaxCashDzd');
      expect(details.newValue).toBe(-1);
      expect(auditRows[0].actor).toBeTruthy();
      expect(details.timestamp).toBeTruthy();

      // With -1, cashier can perform 10000 DZD return without supervisor PIN
      const softDisabledRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-sentinel-10000'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 10000, priceCents: 1000000 }],
        });
      expect(softDisabledRes.status).toBe(200);
    });

    it('D3: enforces absolute hard ceiling of 50000 DZD ALWAYS (even when -1, with supervisorPin, or by admin)', async () => {
      const prodId = seedProduct({ sellPrice: 60000 });
      await request(app)
        .post('/api/settings')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send({ quickReturnMaxCashDzd: -1 });

      const cashierWithPin = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-hard-pin-51k'),
          refundMethod: 'cash',
          supervisorPin: supExpectedCode,
          cart: [{ id: prodId, qty: 1, price: 51000, priceCents: 5100000 }],
        });
      expect(cashierWithPin.status).toBe(403);
      expect(cashierWithPin.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');
      expect(cashierWithPin.body.limit).toBe(50000);
      expect(cashierWithPin.body.error).toContain('/api/returns');

      const adminDirect = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send({
          idempotencyKey: idem('f1-hard-admin-51k'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 51000, priceCents: 5100000 }],
        });
      expect(adminDirect.status).toBe(403);
      expect(adminDirect.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');
    });

    it('D4/D5: persists supervisor override fields in documents.metadata + audit_logs AND counts toward cashier daily accumulator', async () => {
      const prodId = seedProduct({ sellPrice: 5000 });

      const supRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-sup-5000'),
          refundMethod: 'cash',
          supervisorPin: supExpectedCode,
          cart: [{ id: prodId, qty: 1, price: 5000, priceCents: 500000 }],
        });
      expect(supRes.status).toBe(200);

      const meta = supRes.body.document.metadata;
      expect(meta.approvedById).toBe(IDS.manager);
      expect(meta.approvedByName).toBe('P1 Supervisor Manager');
      expect(meta.approvedAt).toBeTruthy();
      expect(meta.overrideAmountCents).toBe(500000);
      expect(meta.liftedCeilings).toContain('single');

      const auditOverride = db
        .prepare(
          "SELECT * FROM audit_logs WHERE action = 'QUICK_RETURN_SUPERVISOR_OVERRIDE' AND entity_id = ?"
        )
        .get(supRes.body.document.id);
      expect(auditOverride).toBeTruthy();
      const auditDet = JSON.parse(auditOverride.details);
      expect(auditDet.approvedById).toBe(IDS.manager);
      expect(auditDet.approvedByName).toBe('P1 Supervisor Manager');
      expect(auditDet.approvedAt).toBeTruthy();
      expect(auditDet.amountCents).toBe(500000);
      expect(auditDet.liftedCeilings).toContain('single');

      // Subsequent 1900 DZD (< 2000 single cap) without PIN MUST fail daily limit (5000 + 1900 > 6000)
      const followUpRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-sup-followup-1900'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(followUpRes.status).toBe(403);
      expect(followUpRes.body.code).toBe('QUICK_RETURN_DAILY_LIMIT_EXCEEDED');
      expect(followUpRes.body.limit).toBe(6000);
      expect(followUpRes.body.remaining).toBe(1000);
    });

    it('D6: resets cashier daily window strictly on Africa/Algiers calendar day boundary (23:59 vs 00:01)', async () => {
      const prodId = seedProduct({ sellPrice: 2000 });
      vi.useFakeTimers({ toFake: ['Date'] });

      // 2026-06-15 23:59:00+01:00 (22:59:00 UTC)
      vi.setSystemTime(new Date('2026-06-15T23:59:00+01:00'));

      for (let i = 1; i <= 3; i++) {
        const res = await request(app)
          .post('/api/returns/quick')
          .set('x-test-role', 'cashier')
          .set('x-test-uid', String(IDS.cashier1))
          .send({
            idempotencyKey: idem(`f1-tz-day1-${i}`),
            refundMethod: 'cash',
            cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
          });
        expect(res.status).toBe(200);
      }

      const blockedAt2359 = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-tz-day1-blocked'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(blockedAt2359.status).toBe(403);
      expect(blockedAt2359.body.code).toBe('QUICK_RETURN_DAILY_LIMIT_EXCEEDED');

      // Advance 2 minutes -> 2026-06-16 00:01:00+01:00 (still 2026-06-15 23:01 UTC, but new Algiers day!)
      vi.setSystemTime(new Date('2026-06-16T00:01:00+01:00'));

      const resetAt0001 = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          idempotencyKey: idem('f1-tz-day2-ok'),
          refundMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 1900, priceCents: 190000 }],
        });
      expect(resetAt0001.status).toBe(200);
    });

    it('B2: daily cash counter ignores same-day posted returns that carry no explicit refundMethod (automated / credit flows) — only 1900 DZD cash is consumed', async () => {
          function algiersNowStamp() {
            const parts = new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Africa/Algiers',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            }).formatToParts(new Date());
            const get = (t) => parts.find((p) => p.type === t).value;
            const hour = get('hour') === '24' ? '00' : get('hour');
            return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}:${get('second')}+01:00`;
          }

          const prodId = seedProduct({ sellPrice: 2000 });
          const stamp = algiersNowStamp();

          // Same-day posted returns written by other flows:
          // 1) automated return with NO refundMethod in metadata (5000 DZD)
          db.prepare(
            `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
             VALUES (?, 'return', ?, ?, ?, 'posted', ?, ?, ?)`
          ).run(
            'DOC-RET-AUTO-NOMETHOD-1',
            stamp,
            5000,
            500000,
            JSON.stringify({ reason: 'auto return' }),
            JSON.stringify({ source: 'automation' }),
            IDS.cashier1
          );
          // 2) credit return with refundMethod: 'credit' (7000 DZD)
          db.prepare(
            `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
             VALUES (?, 'return', ?, ?, ?, 'posted', ?, ?, ?)`
          ).run(
            'DOC-RET-CREDIT-1',
            stamp,
            7000,
            700000,
            JSON.stringify({ reason: 'credit return' }),
            JSON.stringify({ refundMethod: 'credit' }),
            IDS.cashier1
          );

          const quickCash = (key, amountDzd) =>
            request(app)
              .post('/api/returns/quick')
              .set('x-test-role', 'cashier')
              .set('x-test-uid', String(IDS.cashier1))
              .send({
                idempotencyKey: key,
                refundMethod: 'cash',
                cart: [{ id: prodId, qty: 1, price: amountDzd, priceCents: amountDzd * 100 }],
              });

          // Counter must start at 0 for cash: 3 x 1900 = 5700 DZD accepted, 4th blocked with 300 DZD left.
          const seq = [];
          for (let i = 1; i <= 4; i++) {
            seq.push(await quickCash(`f1-counter-credit-${i}`, 1900));
          }
          expect(seq.slice(0, 3).map((r) => r.status)).toEqual([200, 200, 200]);
          expect(seq[3].status).toBe(403);
          expect(seq[3].body.code).toBe('QUICK_RETURN_DAILY_LIMIT_EXCEEDED');
          expect(seq[3].body.remaining).toBe(300);
          expect(seq[3].body.remainingCents).toBe(30000);
    });
  });

  describe('Fix 2 — Unpaid / partially paid return caps, precedence & remainingRefundableCents', () => {
    function insertSaleWithLedger({
      id,
      totalCents,
      amountPaidCents,
      newDebtCents = Math.max(0, totalCents - amountPaidCents),
      paymentMethod = amountPaidCents >= totalCents
        ? 'cash'
        : amountPaidCents === 0
          ? 'credit'
          : 'split',
      customerId = null,
      discountCents = 0,
      cart,
    }) {
      const nowIso = new Date().toISOString();
      const totalDzd = Math.round(totalCents / 100);
      const totalCostCents = cart.reduce(
        (sum, l) => sum + Math.round((l.costCents || 0) * (l.qty || 1)),
        0
      );
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, ?, ?, 'posted', ?, ?)`
      ).run(
        id,
        nowIso,
        totalDzd,
        totalCents,
        JSON.stringify({
          paymentMethod,
          amountPaidCents,
          newDebtCents,
          discountCents,
          effectiveTotalCents: totalCents,
          cart,
        }),
        JSON.stringify({
          paymentMethod,
          ...(customerId ? { customerId } : {}),
        })
      );
      const ledRows = [];
      if (amountPaidCents > 0) {
        ledRows.push([
          `LED-${id}-CASH`,
          nowIso,
          'Cash',
          amountPaidCents / 100,
          0,
          amountPaidCents,
          0,
          'Cash',
          id,
        ]);
      }
      if (newDebtCents > 0) {
        ledRows.push([
          `LED-${id}-AR`,
          nowIso,
          'AccountsReceivable',
          newDebtCents / 100,
          0,
          newDebtCents,
          0,
          'AR',
          id,
        ]);
      }
      if (totalCents > 0) {
        ledRows.push([
          `LED-${id}-REV`,
          nowIso,
          'SalesRevenue',
          0,
          totalDzd,
          0,
          totalCents,
          'Rev',
          id,
        ]);
      }
      if (totalCostCents > 0) {
        ledRows.push([
          `LED-${id}-COGS`,
          nowIso,
          'COGS',
          totalCostCents / 100,
          0,
          totalCostCents,
          0,
          'COGS',
          id,
        ]);
        ledRows.push([
          `LED-${id}-INV`,
          nowIso,
          'Inventory',
          0,
          totalCostCents / 100,
          0,
          totalCostCents,
          'Inv',
          id,
        ]);
      }
      const stmt = db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const r of ledRows) stmt.run(...r);
    }

    it('D8: enforces rejection precedence (8a 400 REFUND_EXCEEDS_ORIGINAL_INVOICE before 8b 409 REFUND_EXCEEDS_PAID)', async () => {
      const p1 = seedProduct({ name: 'Prec P1', buyPrice: 100, sellPrice: 300 });
      const p2 = seedProduct({ name: 'Prec P2', buyPrice: 100, sellPrice: 300 });
      const custInfo = db
        .prepare(
          `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
           VALUES ('Prec Cust', '0550000101', 300, 30000, 0, 0)`
        )
        .run();
      const customerId = Number(custInfo.lastInsertRowid);

      // Total billed = 500 DZD (600 - 100 discount), actually paid = 200 DZD, credit = 300 DZD
      const saleId = 'DOC-SAL-F2-PREC-1';
      insertSaleWithLedger({
        id: saleId,
        totalCents: 50000,
        amountPaidCents: 20000,
        newDebtCents: 30000,
        discountCents: 10000,
        customerId,
        cart: [
          {
            id: p1,
            name: 'Prec P1',
            qty: 1,
            price: 300,
            priceCents: 30000,
            cost: 100,
            costCents: 10000,
            effectiveLineTotalCents: 25000,
            paidCents: 20000,
          },
          {
            id: p2,
            name: 'Prec P2',
            qty: 1,
            price: 300,
            priceCents: 30000,
            cost: 100,
            costCents: 10000,
            effectiveLineTotalCents: 25000,
            paidCents: 0,
          },
        ],
      });

      // Consume 250 DZD on P1 via credit return so remaining invoice total = 250 DZD and remaining customer debt = 50 DZD
      const preRet = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'credit',
          cart: [{ id: p1, qty: 1, price: 250, priceCents: 25000 }],
          idempotencyKey: idem('f2-prec-pre-1'),
        });
      expect(preRet.status).toBe(200);

      // Simulate another partial credit note leaving only 100 DZD remaining on the original invoice
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES ('DOC-RET-PRE-EXHAUST-PART', 'return', ?, 150, 15000, 'posted', ?, ?)`
      ).run(
        nowIso,
        JSON.stringify({
          originalDocId: saleId,
          items: [
            {
              productId: p2,
              returnQty: 0,
              lineRefund: 150,
              lineRefundCents: 15000,
              lineCogs: 0,
              lineCogsCents: 0,
            },
          ],
        }),
        JSON.stringify({ refundMethod: 'credit', customerId })
      );

      // Attempt cash refund of 250 DZD (> 100 remaining on invoice AND > 0 paid on P2):
      // 8a MUST fire FIRST -> 400 REFUND_EXCEEDS_ORIGINAL_INVOICE
      const overInvoiceRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p2, qty: 1, price: 250, priceCents: 25000 }],
          idempotencyKey: idem('f2-prec-8a-1'),
        });
      expect(overInvoiceRes.status).toBe(400);
      expect(overInvoiceRes.body.code).toBe('REFUND_EXCEEDS_ORIGINAL_INVOICE');

      // Request within invoice remaining (100 DZD) for cash on P2 whose paidAmountCents = 0:
      // 8b MUST fire -> 409 REFUND_EXCEEDS_PAID with structured paid/requested/remaining payload
      const overPaidRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p2, qty: 1, price: 100, priceCents: 10000 }],
          idempotencyKey: idem('f2-prec-8b-1'),
        });
      expect(overPaidRes.status).toBe(409);
      expect(overPaidRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(overPaidRes.body.paidAmountCents).toBe(0);
      expect(overPaidRes.body.requestedRefundCents).toBe(10000);
      expect(overPaidRes.body.remainingRefundableCents).toBe(0);
    });

    it('D8b: rejects a 5000 DZD cash refund on an invoice that only 2000 DZD was paid on — 409 REFUND_EXCEEDS_PAID with the four payload fields, no new return document, no cash movement', async () => {
      const p1 = seedProduct({ name: 'Overpaid P1', buyPrice: 1000, sellPrice: 5000 });
      const saleId = 'DOC-SAL-F2-OVERPAID-1';
      insertSaleWithLedger({
        id: saleId,
        totalCents: 500000,
        amountPaidCents: 200000,
        newDebtCents: 300000,
        paymentMethod: 'split',
        customerId: null,
        cart: [
          {
            id: p1,
            name: 'Overpaid P1',
            qty: 1,
            price: 5000,
            priceCents: 500000,
            cost: 1000,
            costCents: 100000,
            effectiveLineTotalCents: 500000,
            paidCents: 200000,
          },
        ],
      });

      const countReturns = () =>
        db.prepare("SELECT COUNT(*) AS c FROM documents WHERE type = 'return'").get().c;
      const cashBalance = () =>
        db
          .prepare(
            "SELECT COALESCE(SUM(debitCents), 0) - COALESCE(SUM(creditCents), 0) AS v FROM ledger WHERE account = 'Cash'"
          )
          .get().v;

      const returnsBefore = countReturns();
      const cashBefore = cashBalance();

      const overRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p1, qty: 1, price: 5000, priceCents: 500000 }],
          idempotencyKey: idem('f2-overpaid-5000-on-2000'),
        });

      expect(overRes.status).toBe(409);
      expect(overRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(overRes.body.paidAmountCents).toBe(200000);
      expect(overRes.body.requestedRefundCents).toBe(500000);
      expect(overRes.body.remainingRefundableCents).toBe(200000);
      expect(overRes.body.suggestedRefundCents).toBe(200000);

      // No silent clamp, no document, no cash movement
      expect(countReturns()).toBe(returnsBefore);
      expect(cashBalance()).toBe(cashBefore);
    });

    it('D8c: a scale-line refund exceeding the remaining refundable by ≤500 cents is accepted (200) and discloses the rounding adjustment in the response, in the document metadata and in the recorded amount', async () => {
      const pScale = seedProduct({
        name: 'Scale Line D8c',
        buyPrice: 100,
        sellPrice: 1000,
        shopStock: 100,
      });
      db.prepare("UPDATE products SET unitType = 'kg' WHERE id = ?").run(pScale);

      const saleId = 'DOC-SAL-F2-SCALE-D8C-1';
      insertSaleWithLedger({
        id: saleId,
        totalCents: 100000,
        amountPaidCents: 100000,
        newDebtCents: 0,
        paymentMethod: 'cash',
        cart: [
          {
            id: pScale,
            name: 'Scale Line D8c',
            qty: 1,
            price: 1000,
            priceCents: 100000,
            cost: 100,
            costCents: 10000,
            effectiveLineTotalCents: 100000,
            paidCents: 100000,
          },
        ],
      });

      // An earlier scale credit note leaves 1050 cents (10.50 DZD) refundable on the invoice,
      // so the next whole-dinar scale refund can only land on 1000 cents.
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES ('DOC-RET-F2-SCALE-PRE', 'return', ?, ?, ?, 'posted', ?, ?)`
      ).run(
        new Date().toISOString(),
        989,
        98950,
        JSON.stringify({
          originalDocId: saleId,
          refundMethod: 'cash',
          items: [
            {
              productId: String(pScale),
              name: 'Scale Line D8c',
              returnQty: 0,
              refundPrice: 989.5,
              lineRefund: 989.5,
              lineRefundCents: 98950,
            },
          ],
        }),
        JSON.stringify({ originalDocId: saleId, refundMethod: 'cash' })
      );

      // Requested 1100 cents vs 1050 remaining: 50 cents over, inside the scale tolerance,
      // so the refund is clamped down to the whole-dinar 1000 cents.
      const res = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: pScale, qty: 1, price: 11, priceCents: 1100, isScale: true }],
          idempotencyKey: idem('d8c-scale-rounding-1'),
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Disclosed, not silent: the adjustment and the requested amount ride along
      expect(res.body.roundingAdjustmentCents).toBe(100);
      expect(res.body.roundingAdjustment).toBe(1);
      expect(res.body.requestedRefundCents).toBe(1100);

      // The recorded money is the clamped whole-dinar amount, not the requested one
      expect(res.body.document.amountCents).toBe(1000);
      const stored = db
        .prepare('SELECT amountCents, metadata FROM documents WHERE id = ?')
        .get(res.body.document.id);
      expect(stored.amountCents).toBe(1000);
      const storedMeta = JSON.parse(stored.metadata);
      expect(storedMeta.roundingAdjustmentCents).toBe(100);
      expect(storedMeta.roundingAdjustment).toBe(1);
      expect(storedMeta.requestedRefundCents).toBe(1100);
      expect(storedMeta.details).toBeUndefined();
    });

    it('C & D9: blocks cash/bank refund on paid=0 line (409 REFUND_EXCEEDS_PAID), allows exchange & debt-capped credit note without minting store credit', async () => {
      const p1 = seedProduct({ name: 'Unpaid Item', buyPrice: 200, sellPrice: 500, shopStock: 10 });
      const custInfo = db
        .prepare(
          `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
           VALUES ('Credit Buyer F2', '0550000202', 500, 50000, 0, 0)`
        )
        .run();
      const customerId = Number(custInfo.lastInsertRowid);
      const saleId = 'DOC-SAL-F2-UNPAID-1';
      insertSaleWithLedger({
        id: saleId,
        totalCents: 50000,
        amountPaidCents: 0,
        newDebtCents: 50000,
        paymentMethod: 'credit',
        customerId,
        cart: [
          {
            id: p1,
            name: 'Unpaid Item',
            qty: 1,
            price: 500,
            priceCents: 50000,
            cost: 200,
            costCents: 20000,
            effectiveLineTotalCents: 50000,
            paidCents: 0,
          },
        ],
      });

      const docCountBefore = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;

      // 1) Cash refund on unpaid line -> 409 REFUND_EXCEEDS_PAID, zero cash/stock/doc changes
      const cashRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          paymentMethod: 'cash',
          cart: [{ id: p1, qty: 1, price: 500, priceCents: 50000 }],
          idempotencyKey: idem('f2-unpaid-cash-1'),
        });
      expect(cashRes.status).toBe(409);
      expect(cashRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(cashRes.body.paidAmountCents).toBe(0);
      expect(cashRes.body.requestedRefundCents).toBe(50000);
      expect(cashRes.body.remainingRefundableCents).toBe(0);

      // 2) Bank/card refund on formal /api/returns for unpaid line -> ALSO 409 REFUND_EXCEEDS_PAID
      const bankRes = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'manager')
        .send({
          originalDocId: saleId,
          refundMethod: 'bank',
          items: [{ productId: p1, returnQty: 1 }],
          idempotencyKey: idem('f2-unpaid-bank-1'),
        });
      expect(bankRes.status).toBe(409);
      expect(bankRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docCountBefore);

      // 3) D9: Unpaid debt must NOT be convertible into store credit when debt < unpaid return amount
      db.prepare(
        'UPDATE customers SET currentDebt = 200, currentDebtCents = 20000 WHERE id = ?'
      ).run(customerId);
      const excessCreditRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'credit',
          cart: [{ id: p1, qty: 1, price: 500, priceCents: 50000 }],
          idempotencyKey: idem('f2-unpaid-credit-overflow-1'),
        });
      expect(excessCreditRes.status).toBe(409);
      expect(excessCreditRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      const custNoFreeCredit = db
        .prepare('SELECT creditBalanceCents, currentDebtCents FROM customers WHERE id = ?')
        .get(customerId);
      expect(custNoFreeCredit.creditBalanceCents).toBe(0);
      expect(custNoFreeCredit.currentDebtCents).toBe(20000);

      // 4) Exchange IS allowed for paid=0 item with zero cash/bank movement & balanced ledger
      const exchRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'exchange',
          cart: [{ id: p1, qty: 1, price: 500, priceCents: 50000 }],
          idempotencyKey: idem('f2-unpaid-exch-1'),
        });
      expect(exchRes.status).toBe(200);
      expect(exchRes.body.document.amountCents).toBe(0);
      expect(exchRes.body.document.metadata.refundMethod).toBe('exchange');
      expect(exchRes.body.remainingRefundableCents).toBe(0);
      const exchLed = db
        .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
        .all(exchRes.body.document.id);
      expect(exchLed.some(r => r.account === 'Cash' || r.account === 'Bank')).toBe(false);
      expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(p1).shopStock).toBe(11);
    });

    it('D & D10: tracks remainingRefundableCents accurately across successive partial returns on /returns and /returns/quick', async () => {
      const p1 = seedProduct({ name: 'Part P1', buyPrice: 100, sellPrice: 200 });
      const p2 = seedProduct({ name: 'Part P2', buyPrice: 150, sellPrice: 300 });
      const custInfo = db
        .prepare(
          `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
           VALUES ('Partial Cust', '0550000303', 0, 0, 0, 0)`
        )
        .run();
      const customerId = Number(custInfo.lastInsertRowid);

      // P1: 2 x 200 = 400 (fully paid 400); P2: 1 x 300 = 300 (partially paid 100). Invoice total = 700, paid = 500, debt = 200
      const saleId = 'DOC-SAL-F2-PARTIAL-1';
      insertSaleWithLedger({
        id: saleId,
        totalCents: 70000,
        amountPaidCents: 50000,
        newDebtCents: 20000,
        paymentMethod: 'split',
        customerId,
        cart: [
          {
            id: p1,
            name: 'Part P1',
            qty: 2,
            price: 200,
            priceCents: 20000,
            cost: 100,
            costCents: 10000,
            effectiveLineTotalCents: 40000,
            paidCents: 40000,
          },
          {
            id: p2,
            name: 'Part P2',
            qty: 1,
            price: 300,
            priceCents: 30000,
            cost: 150,
            costCents: 15000,
            effectiveLineTotalCents: 30000,
            paidCents: 10000,
          },
        ],
      });

      // Return 1 (via /returns/quick): 1 unit of P1 (200 DZD cash) -> paid remaining = 500 - 200 = 300 DZD (30000 cents)
      const r1 = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p1, qty: 1, price: 200, priceCents: 20000 }],
          idempotencyKey: idem('f2-part-r1'),
        });
      expect(r1.status).toBe(200);
      expect(r1.body.remainingRefundableCents).toBe(30000);

      // Return 2 (via formal /returns): 1 unit of P1 (200 DZD cash) -> remaining = 10000
      const r2 = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'manager')
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          items: [{ productId: p1, returnQty: 1 }],
          idempotencyKey: idem('f2-part-r2'),
        });
      expect(r2.status).toBe(200);
      expect(r2.body.remainingRefundableCents).toBe(10000);

      // Return 3 (requesting full 300 DZD cash for P2 when only 100 DZD was paid on P2) -> 409 REFUND_EXCEEDS_PAID
      const r3Over = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p2, qty: 1, price: 300, priceCents: 30000 }],
          idempotencyKey: idem('f2-part-r3-over'),
        });
      expect(r3Over.status).toBe(409);
      expect(r3Over.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(r3Over.body.paidAmountCents).toBe(10000);
      expect(r3Over.body.requestedRefundCents).toBe(30000);
      expect(r3Over.body.remainingRefundableCents).toBe(10000);

      // Return 4 (valid 100 DZD cash refund matching P2's actually paid amount) -> 200, remaining = 0
      const r4 = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(IDS.cashier1))
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          cart: [{ id: p2, qty: 1, price: 100, priceCents: 10000 }],
          idempotencyKey: idem('f2-part-r4-ok'),
        });
      expect(r4.status).toBe(200);
      expect(r4.body.remainingRefundableCents).toBe(0);
    });
  });

  describe('Fix 3 — Atomic supplier settlement, conditional updates, rounding delta & replay', () => {
    it('E & D11: rejects supplier/invoice overpayment with 409 SUPPLIER_PAYMENT_EXCEEDS_BALANCE and leaves zero orphan rows', async () => {
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents)
         VALUES ('sup-f3-over', 'Sup Over', 50000, 5000000)`
      ).run();
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
         VALUES ('INV-F3-1', 'sup-f3-over', '2026-12-14', 'دفع جزئي', 30000, 10000, 20000),
                ('INV-F3-2', 'sup-f3-over', '2026-12-14', 'غير مدفوعة', 30000, 0, 30000)`
      ).run();

      const docsBefore = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;
      const ledgerBefore = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;

      // 1) Supplier-level overpayment without allowAdvancePayment -> 409 SUPPLIER_PAYMENT_EXCEEDS_BALANCE
      const overSupRes = await request(app)
        .post('/api/suppliers/sup-f3-over/payment')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send({
          amount: 600,
          amountCents: 60000,
          paymentMethod: 'cash',
          idempotencyKey: idem('f3-sup-over-1'),
        });
      expect(overSupRes.status).toBe(409);
      expect(overSupRes.body.code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
      expect(overSupRes.body.outstandingCents).toBe(50000);
      expect(overSupRes.body.requestedCents).toBe(60000);
      expect(overSupRes.body.error).toBeTruthy();

      // 2) Atomic allocatedInvoices rollback: 1st invoice fits (200), 2nd invoice overpays (400 > 300)
      // Total payment (500) fits supplier balance, but conditional invoice UPDATE fails on 2nd invoice -> EVERYTHING rolls back!
      const atomicFailRes = await request(app)
        .post('/api/suppliers/sup-f3-over/payment')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send({
          amount: 500,
          amountCents: 50000,
          paymentMethod: 'cash',
          allocatedInvoices: [
            { invoiceId: 'INV-F3-1', allocatedAmount: 100 },
            { invoiceId: 'INV-F3-2', allocatedAmount: 400 },
          ],
          idempotencyKey: idem('f3-atomic-alloc-rollback'),
        });
      expect(atomicFailRes.status).toBe(409);
      expect(atomicFailRes.body.code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
      expect(atomicFailRes.body.outstandingCents).toBe(30000);
      expect(atomicFailRes.body.requestedCents).toBe(40000);

      // 0 orphan docs, 0 orphan ledger rows, INV-F3-1 & INV-F3-2 & supplier balance completely unchanged!
      expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docsBefore);
      expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerBefore);
      expect(
        db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('sup-f3-over')
          .balanceCents
      ).toBe(50000);
      expect(
        db.prepare('SELECT paidAmountCents FROM supplier_invoices WHERE id = ?').get('INV-F3-1')
          .paidAmountCents
      ).toBe(10000);
      expect(
        db.prepare('SELECT paidAmountCents FROM supplier_invoices WHERE id = ?').get('INV-F3-2')
          .paidAmountCents
      ).toBe(0);
    });

    it('F, G, D12 & D15: settles fractional invoice in ONE tx (paid <= total + balanced rounding_adjustment ledger) and replays identically', async () => {
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents)
         VALUES ('sup-f3-frac', 'Sup Fractional', 10040, 5000000)`
      ).run();
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, notes)
         VALUES ('INV-F3-FRAC', 'sup-f3-frac', '2026-12-14', 'غير مدفوعة', 10040, 0, 10040, '{"invoiceNumber":"FAC-FRAC-1"}')`
      ).run();

      const idemKey = 'f3-frac-replay-key-1';
      const payload = {
        amount: 101,
        amountCents: 10100,
        paymentMethod: 'cash',
        reference: 'REF-FRAC-1',
        allocatedInvoices: [{ invoiceId: 'INV-F3-FRAC', allocatedAmount: 101 }],
        idempotencyKey: idemKey,
      };

      const res1 = await request(app)
        .post('/api/suppliers/sup-f3-frac/payment')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send(payload);
      expect(res1.status).toBe(200);
      expect(res1.body.success).toBe(true);

      // Invariant: paidAmountCents <= totalAmountCents & rounding delta persisted in notes & balanced ledger
      const invAfter = db
        .prepare(
          'SELECT totalAmountCents, paidAmountCents, dueAmountCents, status, notes FROM supplier_invoices WHERE id = ?'
        )
        .get('INV-F3-FRAC');
      expect(invAfter.paidAmountCents).toBeLessThanOrEqual(invAfter.totalAmountCents);
      expect(invAfter.totalAmountCents).toBe(10100);
      expect(invAfter.paidAmountCents).toBe(10100);
      expect(invAfter.dueAmountCents).toBe(0);
      expect(invAfter.status).toBe('مدفوعة');
      expect(JSON.parse(invAfter.notes).roundingAdjustmentCents).toBe(60);

      const supAfter = db
        .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
        .get('sup-f3-frac');
      expect(supAfter.balanceCents).toBe(0);

      // Criterion G: balanced journal including rounding_adjustment
      const ledRows = db
        .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
        .all(res1.body.docId);
      const sumDebit = ledRows.reduce((s, r) => s + r.debitCents, 0);
      const sumCredit = ledRows.reduce((s, r) => s + r.creditCents, 0);
      expect(sumDebit).toBe(10100);
      expect(sumCredit).toBe(10100);
      expect(ledRows.some(r => r.account === 'rounding_adjustment' && r.debitCents === 60)).toBe(
        true
      );

      // Replay exact same idempotencyKey twice -> 1 payment doc, 1 journal entry set, identical payload
      const res2 = await request(app)
        .post('/api/suppliers/sup-f3-frac/payment')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(IDS.admin))
        .send(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.duplicate).toBe(true);
      expect(res2.body.docId).toBe(res1.body.docId);
      expect(res2.body.amountCents).toBe(res1.body.amountCents);
      expect(res2.body.supplier.balanceCents).toBe(res1.body.supplier.balanceCents);
      expect(res2.body.allocatedInvoices).toEqual(res1.body.allocatedInvoices);

      expect(
        db
          .prepare("SELECT COUNT(*) as c FROM documents WHERE type = 'payment' AND id = ?")
          .get(res1.body.docId).c
      ).toBe(1);
      expect(
        db.prepare('SELECT COUNT(*) as c FROM ledger WHERE documentRef = ?').get(res1.body.docId).c
      ).toBe(ledRows.length);
    });
  });
});
