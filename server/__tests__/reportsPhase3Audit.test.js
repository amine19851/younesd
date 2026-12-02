const express = require('express');
const request = require('supertest');
const Database = require('better-sqlite3');
const { calculateProfit } = require('../services/profitService');

describe('Phase 3 Audit & Enhancement Regression Suite (Server)', () => {
  describe('calculateProfit (Algiers boundary, CreditMarkup, Cashflow & Returns)', () => {
    function createProfitDb() {
      const db = new Database(':memory:');
      db.exec(`
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL,
          amountCents INTEGER DEFAULT 0,
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}'
        );
        CREATE TABLE expenses (
          id TEXT PRIMARY KEY,
          amount INTEGER,
          amountCents INTEGER DEFAULT 0,
          date TEXT,
          notes TEXT,
          category TEXT,
          reference TEXT
        );
        CREATE TABLE ledger (
          id TEXT PRIMARY KEY,
          date TEXT,
          account TEXT,
          debit REAL DEFAULT 0,
          credit REAL DEFAULT 0,
          debitCents INTEGER DEFAULT 0,
          creditCents INTEGER DEFAULT 0,
          documentRef TEXT
        );
        CREATE TABLE supplier_invoices (
          id TEXT PRIMARY KEY,
          totalAmount REAL,
          totalAmountCents INTEGER DEFAULT 0,
          date TEXT,
          status TEXT
        );
      `);
      return db;
    }

    it('includes credit markupAmountCents in sale revenue and profit', () => {
      const db = createProfitDb();
      const details = {
        paymentMethod: 'credit',
        markupAmountCents: 2500, // 25 DZD fee
        cart: [
          {
            id: 1,
            name: 'هاتف',
            qty: 1,
            priceCents: 10000,
            costCents: 7000,
            effectiveLineTotalCents: 10000,
          },
        ],
      };
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-M1', 'sale', '2026-11-20 15:00', 125, 12500, 'posted', ?)`
      ).run(JSON.stringify(details));

      const res = calculateProfit({ from: '2026-11-20', to: '2026-11-20', db });
      expect(res.revenue).toBe(125);
      expect(res.cogs).toBe(70);
      expect(res.grossProfit).toBe(55);
    });

    it('handles negative-signed return amounts and details.cart fallback cleanly without inflating profit', () => {
      const db = createProfitDb();
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-S1', 'sale', '2026-11-20 10:00', 200, 20000, 'posted', ?)`
      ).run(
        JSON.stringify({
          cart: [
            {
              id: 1,
              name: 'P1',
              qty: 2,
              priceCents: 10000,
              costCents: 6000,
              effectiveLineTotalCents: 20000,
            },
          ],
        })
      );

      // Legacy return stored with details.cart and negative amountCents
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-R1', 'return', '2026-11-20 12:00', -100, -10000, 'posted', ?)`
      ).run(
        JSON.stringify({
          cart: [
            {
              productId: 1,
              name: 'P1',
              qty: 1,
              priceCents: 10000,
              costCents: 6000,
            },
          ],
        })
      );

      // Return without item lines and negative amountCents
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-R2', 'return', '2026-11-20 13:00', -50, -5000, 'posted', '{}')`
      ).run();

      const res = calculateProfit({ from: '2026-11-20', to: '2026-11-20', db });
      expect(res.returnsTotal).toBe(150);
      expect(res.revenue).toBe(50);
      expect(res.cogs).toBe(60);
    });

    it('includes quick POS cashflow expenses in ledger without double-counting expenses table', () => {
      const db = createProfitDb();
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-S2', 'sale', '2026-11-20 09:00', 500, 50000, 'posted', ?)`
      ).run(
        JSON.stringify({
          cart: [
            {
              id: 1,
              name: 'Item',
              qty: 1,
              priceCents: 50000,
              costCents: 30000,
              effectiveLineTotalCents: 50000,
            },
          ],
        })
      );

      // Regular expense row (also mirrored to ledger with documentRef = EXP-1 / document type 'expense')
      db.prepare(
        `INSERT INTO expenses (id, amount, amountCents, date, notes, category)
         VALUES ('EXP-1', 40, 4000, '2026-11-20 10:00', 'فاتورة كهرباء', 'فواتير')`
      ).run();
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
         VALUES ('LED-EXP-1', '2026-11-20 10:00', 'expense', 40, 0, 4000, 0, 'EXP-1')`
      ).run();

      // Quick cashflow expense from POS drawer (only in documents + ledger, not expenses table)
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES ('DOC-CF-1', 'cashflow', '2026-11-20 14:00', 15, 1500, 'posted', 'نثريات المحل')`
      ).run();
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
         VALUES ('LED-CF-1', '2026-11-20 14:00', 'expense', 15, 0, 1500, 0, 'DOC-CF-1')`
      ).run();

      const res = calculateProfit({ from: '2026-11-20', to: '2026-11-20', db });
      expect(res.expenses).toBe(55); // 40 + 15 (no double-count of EXP-1!)
      expect(res.netProfit).toBe(145); // 200 gross - 55 expenses
    });
  });

  describe('generalRoutes & reportRoutes contracts', () => {
    let dbMod;
    let app;
    const origDb = {};

    beforeAll(async () => {
      dbMod = require('../db');
      const generalRouter = require('../routes/generalRoutes').router;
      const reportRouter = require('../routes/reportRoutes').router;

      const memDb = new Database(':memory:');
      memDb.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY,
          username TEXT,
          full_name TEXT
        );
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL,
          amountCents INTEGER DEFAULT 0,
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}',
          cashier_user_id INTEGER
        );
        CREATE TABLE ledger (
          id TEXT PRIMARY KEY,
          date TEXT,
          account TEXT,
          debit REAL DEFAULT 0,
          credit REAL DEFAULT 0,
          debitCents INTEGER DEFAULT 0,
          creditCents INTEGER DEFAULT 0,
          documentRef TEXT
        );
        CREATE TABLE products (
          id INTEGER PRIMARY KEY,
          name TEXT,
          barcode TEXT,
          category TEXT,
          shopStock REAL DEFAULT 0,
          warehouseStock REAL DEFAULT 0,
          minStock REAL DEFAULT 10,
          buyPrice REAL DEFAULT 0,
          buyPriceCents INTEGER DEFAULT 0,
          sellPrice REAL DEFAULT 0,
          status TEXT,
          metadata TEXT DEFAULT '{}'
        );
        CREATE TABLE stock_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER,
          location TEXT,
          qty_change REAL,
          valuation_rate REAL DEFAULT 0,
          valuationRateCents INTEGER DEFAULT 0,
          posting_date TEXT,
          voucher_type TEXT,
          voucher_ref TEXT,
          created_by TEXT
        );
      `);

      memDb
        .prepare('INSERT INTO users (id, username, full_name) VALUES (1, ?, ?)')
        .run('ahmed_pos', 'أحمد بن علي');
      // UTC timestamp 2026-11-25T23:30:00Z is 2026-11-26 00:30 in Africa/Algiers
      memDb
        .prepare(
          `INSERT INTO documents (id, type, date, amount, amountCents, status, details, cashier_user_id)
           VALUES ('DOC-ALG-1', 'sale', '2026-11-25T23:30:00Z', 100, 10000, 'posted', '{}', 1)`
        )
        .run();
      // ISO string with 'T' at end of day 2026-11-26 (note: '2026-11-26T22:00:00' > '2026-11-26 23:59:59' ASCII!)
      memDb
        .prepare(
          `INSERT INTO documents (id, type, date, amount, amountCents, status, details, cashier_user_id)
           VALUES ('DOC-ALG-2', 'sale', '2026-11-26T21:15:00+01:00', 200, 20000, 'posted', '{}', 1)`
        )
        .run();
      memDb
        .prepare(
          `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
           VALUES ('LED-ALG-1', '2026-11-25T23:30:00Z', 'cash', 100, 0, 10000, 0, 'DOC-ALG-1')`
        )
        .run();

      // Composite product vs component product
      memDb
        .prepare(
          `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, buyPriceCents, sellPrice, metadata)
           VALUES
             (1, 'منتج مركب (عرض)', 'CMP-1', 'عروض', 0, 0, 10, 500, 50000, 700, '{"isComposite":true}'),
             (2, 'عصير طبيعي', 'STD-2', 'مشروبات', 3, 2, 10, 80, 8000, 100, '{"isComposite":false}')`
        )
        .run();

      memDb
        .prepare(
          `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, valuationRateCents, posting_date, voucher_type, voucher_ref, created_by)
           VALUES (2, 'shop', 5, 0, 8000, '2026-11-25T23:30:00Z', 'purchase', 'PUR-1', 'admin')`
        )
        .run();

      origDb.prepare = dbMod.db.prepare;
      dbMod.db.prepare = sql => memDb.prepare(sql);

      app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.user = { id: 1, username: 'admin', role: { name: 'admin' } };
        next();
      });
      app.use('/api', generalRouter);
      app.use('/api', reportRouter);
    });

    afterAll(() => {
      dbMod.db.prepare = origDb.prepare;
    });

    it('GET /api/documents handles Africa/Algiers day boundaries, T-timestamps, and cashier join', async () => {
      const res = await request(app).get('/api/documents?from=2026-11-26&to=2026-11-26');
      expect(res.status).toBe(200);
      expect(res.body.map(d => d.id).sort()).toEqual(['DOC-ALG-1', 'DOC-ALG-2']);
      expect(res.body[0].cashier).toBe('أحمد بن علي');
    });

    it('GET /api/ledger filters UTC timestamps accurately in Africa/Algiers', async () => {
      const resNov25 = await request(app).get('/api/ledger?from=2026-11-25&to=2026-11-25');
      expect(resNov25.status).toBe(200);
      expect(resNov25.body.length).toBe(0);

      const resNov26 = await request(app).get('/api/ledger?from=2026-11-26&to=2026-11-26');
      expect(resNov26.status).toBe(200);
      expect(resNov26.body.map(l => l.id)).toEqual(['LED-ALG-1']);
    });

    it('GET /api/reports/low-stock and /valuation exclude composite products', async () => {
      const lowRes = await request(app).get('/api/reports/low-stock');
      expect(lowRes.status).toBe(200);
      expect(lowRes.body.items.map(i => i.id)).toEqual([2]);

      const valRes = await request(app).get('/api/reports/valuation');
      expect(valRes.status).toBe(200);
      expect(valRes.body.totalQty).toBe(5);
      expect(valRes.body.totalValue).toBe(400); // 5 * 80 DZD
    });

    it('GET /api/reports/movements returns 400 on invalid dates and uses valuationRateCents', async () => {
      const badRes = await request(app).get('/api/reports/movements?from=not-a-date&to=2026-11-26');
      expect(badRes.status).toBe(400);

      const okRes = await request(app).get('/api/reports/movements?from=2026-11-26&to=2026-11-26');
      expect(okRes.status).toBe(200);
      expect(okRes.body.movements.length).toBe(1);
      expect(okRes.body.movements[0].valuation_rate).toBe(80);
    });

    it('GET /api/reports/top-products strips TVA consistently with summary and handles malformed metadata & free returns', async () => {
      dbMod.db
        .prepare(
          `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
           VALUES
             ('DOC-TVA-1', 'sale', '2026-11-27 10:00', 1290, 129000, 'posted', ?, 'not-valid-json'),
             ('DOC-TVA-RET', 'return', '2026-11-27 12:00', 0, 0, 'completed', ?, 'not-valid-json')`
        )
        .run(
          JSON.stringify({
            taxAmountCents: 19000,
            cart: [
              {
                id: 10,
                name: 'جهاز خاضع للضريبة',
                qty: 1,
                priceCents: 119000,
                costCents: 80000,
                taxRatePct: 19,
                effectiveLineTotalCents: 119000,
              },
              {
                id: 11,
                name: 'حليب معفى مجاني',
                qty: 1,
                priceCents: 10000,
                costCents: 7000,
                taxRatePct: 0,
                effectiveLineTotalCents: 10000,
              },
            ],
          }),
          JSON.stringify({
            items: [
              {
                productId: 11,
                name: 'حليب معفى مجاني',
                returnQty: 1,
                priceCents: 10000,
                costCents: 7000,
                lineRefundCents: 0,
                lineCogsCents: 0,
              },
            ],
          })
        );

      const topRes = await request(app).get(
        '/api/reports/top-products?from=2026-11-27&to=2026-11-27&sortBy=revenue'
      );
      expect(topRes.status).toBe(200);
      const taxedItem = topRes.body.items.find(i => Number(i.id) === 10);
      expect(taxedItem).toBeDefined();
      // 1190 TTC minus 190 TVA = 1000 HT revenue; profit = 1000 - 800 = 200 (matches profitService!)
      expect(taxedItem.revenue).toBe(1000);
      expect(taxedItem.profit).toBe(200);
    });
  });
});
