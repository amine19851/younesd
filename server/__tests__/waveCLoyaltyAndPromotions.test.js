import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wavec-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'wavec_loyalty_promo_secret_key_12345';

const { db } = require('../db');
const posRoutes = require('../routes/posRoutes');
const loyaltyPromoRoutes = require('../routes/loyaltyPromoRoutes');
const { ShiftsRepository } = require('../repositories/shifts.repository');

describe('Wave C: Server Loyalty Points Ledger, Redemption, Reversal & Promotions Engine', () => {
  let app;
  let customerId;
  let drinkId;
  let snackId;

  const withRole = role => (req, res, next) => {
    req.user = { id: 1, username: `tester-${role}`, role };
    next();
  };

  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin WaveC', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    const shiftsRepo = new ShiftsRepository(db);
    if (!shiftsRepo.findOpenShiftForCashier(1)) {
      shiftsRepo.openShift('SHIFT-WAVEC-1', 1, 500000, '2026-11-27T08:00:00Z');
    }

    app = express();
    app.use(express.json());
    app.use('/api', withRole('admin'), loyaltyPromoRoutes.router);
    app.use('/api', withRole('admin'), posRoutes.router);

    const prodStmt = db.prepare(
      `INSERT INTO products (name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    drinkId = Number(
      prodStmt.run('عصير برتقال', '6130000100011', 'مشروبات', 60, 100, 6000, 10000, 100, 0, 5)
        .lastInsertRowid
    );
    snackId = Number(
      prodStmt.run('بسكويت', '6130000100028', 'بقالة', 150, 250, 15000, 25000, 100, 0, 5)
        .lastInsertRowid
    );

    customerId = Number(
      db
        .prepare(
          `INSERT INTO customers (name, phone, creditLimit, creditLimitCents, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, loyaltyPoints, lifetimeValue, lifetimeValueCents)
           VALUES ('كريم', '0550000001', 50000, 5000000, 0, 0, 0, 0, 0, 0, 0)`
        )
        .run().lastInsertRowid
    );
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM promotions').run();
    db.prepare('DELETE FROM loyalty_ledger').run();
    db.prepare(
      'UPDATE customers SET loyaltyPoints = 0, currentDebt = 0, currentDebtCents = 0, creditBalance = 0, creditBalanceCents = 0, lifetimeValue = 0, lifetimeValueCents = 0 WHERE id = ?'
    ).run(customerId);
  });

  it('earns authoritative loyalty points on sale, reverses proportionally on return, and reverses completely on invoice cancel', async () => {
    // Sale 1: 1,000 DA -> earns 10 loyalty points (1 pt / 100 DA default)
    const saleRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'wavec-sale-1',
        customerId,
        paymentMethod: 'cash',
        amountPaid: 1000,
        cart: [{ id: snackId, qty: 4 }],
      });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.document.details.loyaltyEarnedPoints).toBe(10);

    let cust = db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId);
    expect(cust.loyaltyPoints).toBe(10);

    // Partial return of 2 units (500 DA out of 1,000 DA) -> claws back 5 points
    const retRes = await request(app)
      .post('/api/returns')
      .send({
        idempotencyKey: 'wavec-ret-1',
        originalDocId: saleRes.body.document.id,
        refundMethod: 'cash',
        items: [{ productId: snackId, returnQty: 2 }],
      });
    expect(retRes.status).toBe(200);

    cust = db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId);
    expect(cust.loyaltyPoints).toBe(5);

    // Sale 2: 500 DA with redemption of all 5 remaining points? Policy min is 10 by default, test validation first then cancel on earn sale
    const failRedeem = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'wavec-sale-fail-min',
        customerId,
        paymentMethod: 'cash',
        amountPaid: 495,
        redeemPoints: 5,
        cart: [{ id: snackId, qty: 2 }],
      });
    expect(failRedeem.status).toBe(400);
    expect(failRedeem.body.code).toBe('LOYALTY_BELOW_MINIMUM');

    // Sale 3: earn 15 more points -> 20 points total, then cancel Sale 3 -> back to 5 points
    const sale3Res = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'wavec-sale-3',
        customerId,
        paymentMethod: 'cash',
        amountPaid: 1500,
        cart: [{ id: snackId, qty: 6 }],
      });
    expect(sale3Res.status).toBe(200);
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId).loyaltyPoints
    ).toBe(20);

    const cancelRes = await request(app)
      .post(`/api/invoices/${sale3Res.body.document.id}/cancel`)
      .send({ idempotencyKey: 'wavec-cancel-3', reason: 'خطأ في الإدخال' });
    expect(cancelRes.status).toBe(200);
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId).loyaltyPoints
    ).toBe(5);

    const histRes = await request(app).get(`/api/customers/${customerId}/loyalty-ledger`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.loyaltyPoints).toBe(5);
    expect(histRes.body.entries.length).toBeGreaterThanOrEqual(4);
  });

  it('redeems loyalty points accurately as discount, keeps ledger balanced, and refunds redeemed points if voided', async () => {
    db.prepare('UPDATE customers SET loyaltyPoints = 200 WHERE id = ?').run(customerId);

    const saleRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'wavec-redeem-sale-1',
        customerId,
        paymentMethod: 'cash',
        amountPaid: 900, // 1000 DA subtotal - 100 pts (100 DA) = 900 DA
        redeemPoints: 100,
        cart: [{ id: snackId, qty: 4 }],
      });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.document.details.loyaltyRedeemedPoints).toBe(100);
    expect(saleRes.body.document.details.loyaltyDiscountCents).toBe(10000);
    expect(saleRes.body.document.details.loyaltyEarnedPoints).toBe(9);
    expect(saleRes.body.document.amount).toBe(900);

    // 200 - 100 redeemed + 9 earned = 109
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId).loyaltyPoints
    ).toBe(109);

    // Verify double-entry balance
    const led = db
      .prepare(
        'SELECT SUM(debitCents) AS d, SUM(creditCents) AS c FROM ledger WHERE documentRef = ?'
      )
      .get(saleRes.body.document.id);
    expect(led.d).toBe(led.c);

    // Void/cancel restores 100 redeemed points and revokes 9 earned points -> 200 again!
    const cancelRes = await request(app)
      .post(`/api/invoices/${saleRes.body.document.id}/cancel`)
      .send({ idempotencyKey: 'wavec-redeem-cancel-1', reason: 'إلغاء تجربة' });
    expect(cancelRes.status).toBe(200);
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(customerId).loyaltyPoints
    ).toBe(200);
  });

  it('applies bundle and category promotions authoritatively on checkout', async () => {
    const promoRes = await request(app).post('/api/promotions').send({
      name: 'اشتري 2 عصير واحصل على 1 مجاناً',
      type: 'bundle_qty',
      bundleQty: 2,
      freeQty: 1,
      scope: 'category',
      targetValue: 'مشروبات',
      isActive: true,
    });
    expect(promoRes.status).toBe(201);

    // 3 drinks * 100 DA = 300 DA gross -> 100 DA bundle discount = 200 DA payable
    const saleRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'wavec-promo-sale-1',
        paymentMethod: 'cash',
        amountPaid: 200,
        cart: [{ id: drinkId, qty: 3 }],
      });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.document.details.promotionDiscountCents).toBe(10000);
    expect(saleRes.body.document.details.appliedPromotions).toHaveLength(1);
    expect(saleRes.body.document.amount).toBe(200);
  });
});
