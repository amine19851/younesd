import { describe, it, expect, beforeEach } from 'vitest';
const express = require('express');
const request = require('supertest');
const { app, db } = require('../index');
const authRoutes = require('../routes/authRoutes');

describe('Bundle 3 Regression Fixes: MONEY-01, MONEY-02, AUTH-01, PERF-01', () => {
  const prefix = `B3-${Date.now()}`;

  beforeEach(() => {
    db.prepare('DELETE FROM ledger WHERE id LIKE ? OR documentRef LIKE ?').run(
      `LED-${prefix}%`,
      `DOC-${prefix}%`
    );
    db.prepare('DELETE FROM documents WHERE id LIKE ?').run(`DOC-${prefix}%`);
    db.prepare('DELETE FROM expenses WHERE id LIKE ?').run(`EXP-${prefix}%`);
    db.prepare('DELETE FROM loan_payments WHERE loan_id LIKE ?').run(`LOAN-${prefix}%`);
    db.prepare('DELETE FROM loans WHERE id LIKE ?').run(`LOAN-${prefix}%`);

    const prodIds = db
      .prepare('SELECT id FROM products WHERE barcode LIKE ?')
      .all(`${prefix}-BC-%`)
      .map(r => r.id);
    if (prodIds.length > 0) {
      const ph = prodIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM product_daily_sales WHERE productId IN (${ph})`).run(...prodIds);
      db.prepare(`DELETE FROM product_batches WHERE productId IN (${ph})`).run(...prodIds);
      db.prepare(`DELETE FROM products WHERE id IN (${ph})`).run(...prodIds);
    }
  });

  describe('MONEY-01: POST /api/expenses amount vs amountCents consistency', () => {
    it('rejects conflicting amount and amountCents with 400 AMOUNT_CENTS_MISMATCH and writes nothing', async () => {
      const expId = `EXP-${prefix}-CONFLICT`;
      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 100,
          amountCents: 5000,
          date: '2026-12-01',
          idempotencyKey: `idem-${expId}`,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AMOUNT_CENTS_MISMATCH');
      expect(res.body.expectedAmountCents).toBe(10000);
      expect(db.prepare('SELECT id FROM expenses WHERE id = ?').get(expId)).toBeUndefined();
    });

    it('rejects non-whole-dinar amountCents with 400 NON_WHOLE_DINARS', async () => {
      const expId = `EXP-${prefix}-FRAC`;
      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 100,
          amountCents: 5050,
          date: '2026-12-01',
          idempotencyKey: `idem-${expId}`,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NON_WHOLE_DINARS');
      expect(db.prepare('SELECT id FROM expenses WHERE id = ?').get(expId)).toBeUndefined();
    });

    it('accepts matching amount and amountCents cleanly', async () => {
      const expId = `EXP-${prefix}-MATCH`;
      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 250,
          amountCents: 25000,
          date: '2026-12-01',
          idempotencyKey: `idem-${expId}`,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const row = db.prepare('SELECT amount, amountCents FROM expenses WHERE id = ?').get(expId);
      expect(row).toEqual({ amount: 250, amountCents: 25000 });
    });
  });

  describe('MONEY-02: Atomic double-entry ledger inserts reject colliding entry IDs', () => {
    it('rolls back entire expense, document, and first ledger leg on colliding second ledger entry ID', async () => {
      const exp1 = `EXP-${prefix}-1`;
      const doc1 = `DOC-${prefix}-1`;
      const collideLedgerId = `LED-${prefix}-COLLIDE`;

      const first = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: exp1,
          amount: 100,
          date: '2026-12-01',
          idempotencyKey: `idem-${exp1}`,
          newDoc: { id: doc1, type: 'expense', date: '2026-12-01', amount: 100, status: 'posted' },
          entries: [
            {
              id: `LED-${prefix}-1A`,
              date: '2026-12-01',
              account: 'expense',
              debit: 100,
              debitCents: 10000,
              credit: 0,
              creditCents: 0,
              documentRef: doc1,
            },
            {
              id: collideLedgerId,
              date: '2026-12-01',
              account: 'cash',
              debit: 0,
              debitCents: 0,
              credit: 100,
              creditCents: 10000,
              documentRef: doc1,
            },
          ],
        });
      expect(first.status).toBe(200);

      const exp2 = `EXP-${prefix}-2`;
      const doc2 = `DOC-${prefix}-2`;
      const leg2A = `LED-${prefix}-2A`;

      const second = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: exp2,
          amount: 500,
          date: '2026-12-01',
          idempotencyKey: `idem-${exp2}`,
          newDoc: { id: doc2, type: 'expense', date: '2026-12-01', amount: 500, status: 'posted' },
          entries: [
            {
              id: leg2A,
              date: '2026-12-01',
              account: 'expense',
              debit: 500,
              debitCents: 50000,
              credit: 0,
              creditCents: 0,
              documentRef: doc2,
            },
            {
              id: collideLedgerId,
              date: '2026-12-01',
              account: 'cash',
              debit: 0,
              debitCents: 0,
              credit: 500,
              creditCents: 50000,
              documentRef: doc2,
            },
          ],
        });

      expect(second.status).toBe(409);
      expect(second.body.code).toBe('DUPLICATE_LEDGER_ENTRY_ID');

      // Ensure full atomic rollback: expense 2, doc 2, AND leg2A must NOT exist
      expect(db.prepare('SELECT id FROM expenses WHERE id = ?').get(exp2)).toBeUndefined();
      expect(db.prepare('SELECT id FROM documents WHERE id = ?').get(doc2)).toBeUndefined();
      expect(db.prepare('SELECT id FROM ledger WHERE id = ?').get(leg2A)).toBeUndefined();
    });

    it('rolls back entire POST /api/documents/deposit on duplicate ledger entry ID', async () => {
      const doc1 = `DOC-${prefix}-DEP-1`;
      const collideId = `LED-${prefix}-DEP-COLLIDE`;

      const first = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .send({
          idempotencyKey: `idem-${doc1}`,
          newDoc: { id: doc1, type: 'deposit', date: '2026-12-01', amount: 200 },
          entries: [
            {
              id: `LED-${prefix}-DEP-1A`,
              date: '2026-12-01',
              account: 'bank',
              debit: 200,
              credit: 0,
            },
            {
              id: collideId,
              date: '2026-12-01',
              account: 'cash',
              debit: 0,
              credit: 200,
            },
          ],
        });
      expect(first.status).toBe(200);

      const doc2 = `DOC-${prefix}-DEP-2`;
      const leg2A = `LED-${prefix}-DEP-2A`;

      const second = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .send({
          idempotencyKey: `idem-${doc2}`,
          newDoc: { id: doc2, type: 'deposit', date: '2026-12-01', amount: 300 },
          entries: [
            {
              id: leg2A,
              date: '2026-12-01',
              account: 'bank',
              debit: 300,
              credit: 0,
            },
            {
              id: collideId,
              date: '2026-12-01',
              account: 'cash',
              debit: 0,
              credit: 300,
            },
          ],
        });

      expect(second.status).toBe(409);
      expect(second.body.code).toBe('DUPLICATE_LEDGER_ENTRY_ID');
      expect(db.prepare('SELECT id FROM documents WHERE id = ?').get(doc2)).toBeUndefined();
      expect(db.prepare('SELECT id FROM ledger WHERE id = ?').get(leg2A)).toBeUndefined();
    });
  });

  describe('AUTH-01: GET /api/auth/me fails closed without role', () => {
    it('returns 403 instead of admin fallback when req.user lacks role', async () => {
      const isolatedApp = express();
      isolatedApp.use(express.json());
      isolatedApp.use((req, _res, next) => {
        if (req.headers['x-inject-user'] === 'missing-role') {
          req.user = { id: 77, username: 'roleless_user', role: {} };
        } else if (req.headers['x-inject-user'] === 'cashier') {
          req.user = { id: 78, username: 'cashier_user', role: { name: 'cashier' } };
        }
        next();
      });
      isolatedApp.use('/api', authRoutes);

      const unauth = await request(isolatedApp).get('/api/auth/me');
      expect(unauth.status).toBe(401);

      const roleless = await request(isolatedApp)
        .get('/api/auth/me')
        .set('x-inject-user', 'missing-role');
      expect(roleless.status).toBe(403);
      expect(roleless.body.role).toBeUndefined();

      const validCashier = await request(isolatedApp)
        .get('/api/auth/me')
        .set('x-inject-user', 'cashier');
      expect(validCashier.status).toBe(200);
      expect(validCashier.body.role).toBe('cashier');
    });

    it('returns active role through mounted app', async () => {
      const res = await request(app).get('/api/auth/me').set('x-test-role', 'cashier');
      expect(res.status).toBe(200);
      expect(res.body.role).toBe('cashier');
    });
  });

  describe('PERF-01: GET /api/products search, limit, offset, and paginated cursor', () => {
    it('filters by search and category, honors limit/offset and paginated=1 cursor, and preserves unpaginated array', async () => {
      const items = [
        { bc: `${prefix}-BC-01`, name: `${prefix} Coffee 250g`, cat: 'drinks', batch: 'B-01' },
        { bc: `${prefix}-BC-02`, name: `${prefix} Milk 1L`, cat: 'dairy', batch: 'B-02' },
        { bc: `${prefix}-BC-03`, name: `${prefix} Tea %Special_1`, cat: 'drinks', batch: 'B-03' },
        { bc: `${prefix}-BC-04`, name: `${prefix} Juice Orange`, cat: 'drinks', batch: 'B-04' },
        { bc: `${prefix}-BC-05`, name: `${prefix} Cheese Block`, cat: 'dairy', batch: 'B-05' },
      ];

      const insertProd = db.prepare(
        `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES (?, ?, ?, 100, 150, 10000, 15000, 10, 0, 0)`
      );
      const insertBatch = db.prepare(
        `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
         VALUES (?, ?, ?, '2099-12-31', 1000, 10000, ?, 'shop')`
      );

      for (const item of items) {
        const info = insertProd.run(item.bc, item.name, item.cat);
        insertBatch.run(
          `BATCH-${item.bc}`,
          info.lastInsertRowid,
          item.batch,
          new Date().toISOString()
        );
      }

      // 1. Backward compatible array response when no params passed
      const allRes = await request(app).get('/api/products').set('x-test-role', 'cashier');
      expect(allRes.status).toBe(200);
      expect(Array.isArray(allRes.body)).toBe(true);
      expect(allRes.body.length).toBeGreaterThanOrEqual(5);

      // 2. limit + offset + search returns bounded array & scoped batches
      const limRes = await request(app)
        .get(`/api/products?search=${encodeURIComponent(prefix)}&limit=2&offset=0`)
        .set('x-test-role', 'cashier');
      expect(limRes.status).toBe(200);
      expect(Array.isArray(limRes.body)).toBe(true);
      expect(limRes.body).toHaveLength(2);
      expect(JSON.parse(limRes.body[0].expiryBatches)).toHaveLength(1);

      const page2OffsetRes = await request(app)
        .get(`/api/products?search=${encodeURIComponent(prefix)}&limit=2&offset=2`)
        .set('x-test-role', 'cashier');
      expect(page2OffsetRes.status).toBe(200);
      expect(page2OffsetRes.body).toHaveLength(2);
      expect(page2OffsetRes.body[0].id).not.toBe(limRes.body[0].id);
      expect(page2OffsetRes.body[0].id).not.toBe(limRes.body[1].id);

      // 3. Literal LIKE wildcards (% and _) are escaped properly
      const escapedSearchRes = await request(app)
        .get(`/api/products?search=${encodeURIComponent('%Special_')}`)
        .set('x-test-role', 'cashier');
      expect(escapedSearchRes.status).toBe(200);
      expect(escapedSearchRes.body).toHaveLength(1);
      expect(escapedSearchRes.body[0].barcode).toBe(`${prefix}-BC-03`);

      // 4. Category filter + search
      const catRes = await request(app)
        .get(`/api/products?search=${encodeURIComponent(prefix)}&category=dairy`)
        .set('x-test-role', 'cashier');
      expect(catRes.status).toBe(200);
      expect(catRes.body).toHaveLength(2);

      // 5. Cursor pagination mode (paginated=1)
      const cur1 = await request(app)
        .get(`/api/products?paginated=1&limit=3&search=${encodeURIComponent(prefix)}`)
        .set('x-test-role', 'cashier');
      expect(cur1.status).toBe(200);
      expect(cur1.body.items).toHaveLength(3);
      expect(cur1.body.hasMore).toBe(true);
      expect(cur1.body.nextCursor?.lastId).toBe(cur1.body.items[2].id);

      const cur2 = await request(app)
        .get(
          `/api/products?paginated=1&limit=3&search=${encodeURIComponent(prefix)}&last_id=${cur1.body.nextCursor.lastId}`
        )
        .set('x-test-role', 'cashier');
      expect(cur2.status).toBe(200);
      expect(cur2.body.items).toHaveLength(2);
      expect(cur2.body.hasMore).toBe(false);
    });
  });
});
