const request = require('supertest');
const { app, db } = require('../index');
const { calculateProfit, getTodayAlgiers } = require('../services/profitService');
const { runIntegrityChecks } = require('../services/integrityCheck');

describe('Stage 5 Audit Fixes: Treasury, Fixed Assets Depreciation, Profit Reports & System Integrity', () => {
  describe('1. Profit & Reports Engine: Supplier Returns Excluded from Customer Sale Returns', () => {
    it('does NOT deduct supplier purchase returns from store sales revenue and profit', async () => {
      const today = getTodayAlgiers();

      // Create product (cost 100 DA, sell 150 DA)
      const prodRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'شوكولاتة بالحليب 100غ',
          barcode: '6130006667771',
          category: 'حلويات',
          buyPrice: 100,
          sellPrice: 150,
          shopStock: 50,
        });
      expect(prodRes.status).toBe(200);
      const productId = prodRes.body.product.id;

      // Baseline profit before test sale
      const beforeSummary = calculateProfit({ from: today, to: today, db });

      // 1. Sell 10 units -> Revenue +1500 DA, COGS +1000 DA, Gross Profit +500 DA
      const saleRes = await request(app)
        .post('/api/checkout')
        .set('x-test-role', 'cashier')
        .send({
          cart: [{ id: productId, qty: 10, price: 150, priceCents: 15000 }],
          paymentMethod: 'cash',
          amountPaid: 1500,
          amountPaidCents: 150000,
          idempotencyKey: 'idem-stage5-sale-1',
        });
      expect(saleRes.status).toBe(200);

      // 2. Create supplier and record a 5000 DA supplier return
      await request(app)
        .post('/api/suppliers')
        .set('x-test-role', 'manager')
        .send({
          id: 'SUP-STAGE5-1',
          name: 'مورد الشوكولاتة',
          creditLimitCents: 50000000,
        });

      const supRetRes = await request(app)
        .post('/api/suppliers/SUP-STAGE5-1/return')
        .set('x-test-role', 'manager')
        .send({
          amount: 5000,
          amountCents: 500000,
          reference: 'BR-STAGE5-01',
          idempotencyKey: 'idem-stage5-supret-1',
        });
      expect(supRetRes.status).toBe(200);

      // 3. Calculate profit -> revenue must increase by +1500 DA and grossProfit by +500 DA (NOT reduced by 5000 DA supplier return!)
      const afterSummary = calculateProfit({ from: today, to: today, db });
      expect(afterSummary.revenue - beforeSummary.revenue).toBe(1500);
      expect(afterSummary.grossProfit - beforeSummary.grossProfit).toBe(500);
      expect(afterSummary.returnsCount).toBe(beforeSummary.returnsCount);
    });
  });

  describe('2. Fixed Assets Purchase & Depreciation Validation (/api/assets)', () => {
    it('accepts both initial asset purchase and subsequent period depreciation installment', async () => {
      // 1. Record new fixed asset (purchaseValue = 60,000 DA)
      const createRes = await request(app)
        .post('/api/assets')
        .set('x-test-role', 'manager')
        .send({
          id: 'AST-STAGE5-1',
          name: 'ثلاجة عرض تجارية',
          category: 'معدات تبريد',
          purchaseDate: '2026-01-01',
          purchaseValue: 60000,
          salvageValue: 0,
          usefulLifeMonths: 60,
          accumulatedDepreciation: 0,
          lastDepreciationDate: '2026-01-01',
          status: 'active',
          idempotencyKey: 'idem-stage5-asset-create-1',
          newDoc: {
            id: 'DOC-AST-STAGE5-1',
            type: 'asset_purchase',
            date: '2026-01-01',
            amount: 60000,
            status: 'posted',
            reference: 'شراء ثلاجة عرض تجارية',
          },
          entries: [
            {
              id: 'LED-AST-S5-1',
              date: '2026-01-01',
              account: 'fixed_assets',
              debit: 60000,
              credit: 0,
              description: 'شراء أصل ثابت',
              documentRef: 'DOC-AST-STAGE5-1',
            },
            {
              id: 'LED-AST-S5-2',
              date: '2026-01-01',
              account: 'cash',
              debit: 0,
              credit: 60000,
              description: 'سداد قيمة شراء أصل',
              documentRef: 'DOC-AST-STAGE5-1',
            },
          ],
        });

      expect(createRes.status).toBe(200);
      expect(createRes.body.success).toBe(true);

      // 2. Record period depreciation installment of 2,000 DA (while purchaseValue remains 60,000 DA)
      const depRes = await request(app)
        .post('/api/assets')
        .set('x-test-role', 'manager')
        .send({
          id: 'AST-STAGE5-1',
          name: 'ثلاجة عرض تجارية',
          category: 'معدات تبريد',
          purchaseDate: '2026-01-01',
          purchaseValue: 60000,
          salvageValue: 0,
          usefulLifeMonths: 60,
          accumulatedDepreciation: 2000,
          lastDepreciationDate: '2026-03-01',
          status: 'active',
          idempotencyKey: 'idem-stage5-asset-dep-1',
          newDoc: {
            id: 'DOC-DEP-STAGE5-1',
            type: 'depreciation',
            date: '2026-03-01',
            amount: 2000,
            status: 'posted',
            reference: 'إهلاك الأصول الثابتة',
          },
          entries: [
            {
              id: 'LED-DEP-S5-1',
              date: '2026-03-01',
              account: 'depreciation_expense',
              debit: 2000,
              credit: 0,
              description: 'مصروف إهلاك الأصول الثابتة',
              documentRef: 'DOC-DEP-STAGE5-1',
            },
            {
              id: 'LED-DEP-S5-2',
              date: '2026-03-01',
              account: 'fixed_assets',
              debit: 0,
              credit: 2000,
              description: 'مجمع إهلاك الأصول الثابتة',
              documentRef: 'DOC-DEP-STAGE5-1',
            },
          ],
        });

      expect(depRes.status).toBe(200);
      expect(depRes.body.success).toBe(true);

      const assetRow = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get('AST-STAGE5-1');
      expect(assetRow.accumulatedDepreciation).toBe(2000);
      expect(assetRow.accumulatedDepreciationCents).toBe(200000);

      const depDocRow = db.prepare('SELECT * FROM documents WHERE id = ?').get('DOC-DEP-STAGE5-1');
      expect(depDocRow).toBeDefined();
      expect(depDocRow.amountCents).toBe(200000);
    });
  });

  describe('3. Treasury Transfers (/api/documents/deposit) & System Integrity Check', () => {
    it('records treasury transfer document with balanced ledger entries and passes integrity check without false-positive orphan warnings', async () => {
      const trfRes = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'manager')
        .send({
          idempotencyKey: 'idem-stage5-trf-1',
          newDoc: {
            id: 'TRF-STAGE5-1',
            type: 'safe_deposit',
            date: '2026-11-16 18:00',
            amount: 10000,
            amountCents: 1000000,
            status: 'مكتملة',
            details: 'توريد نقدية إلى الخزينة المركزية',
          },
          entries: [
            {
              id: 'LED-TRF-S5-1',
              date: '2026-11-16 18:00',
              account: 'safe',
              debit: 10000,
              debitCents: 1000000,
              credit: 0,
              creditCents: 0,
              description: 'توريد نقدية إلى الخزينة المركزية',
              documentRef: 'TRF-STAGE5-1',
            },
            {
              id: 'LED-TRF-S5-2',
              date: '2026-11-16 18:00',
              account: 'cash',
              debit: 0,
              debitCents: 0,
              credit: 10000,
              creditCents: 1000000,
              description: 'توريد نقدية إلى الخزينة المركزية',
              documentRef: 'TRF-STAGE5-1',
            },
          ],
        });

      expect(trfRes.status).toBe(200);
      expect(trfRes.body.success).toBe(true);

      const report = runIntegrityChecks(db, { quick: true });
      const orphanCheck = report.checks.find(c => c.id === 'ledger_orphan_ref');
      expect(orphanCheck).toBeDefined();
      // Ensure REC-* and MOB-COUNT-* are not flagged as orphan refs
      const recOrMobOrphans = (orphanCheck.samples || []).filter(
        ref => String(ref).startsWith('REC-') || String(ref).startsWith('MOB-COUNT-')
      );
      expect(recOrMobOrphans.length).toBe(0);
    });
  });
});
