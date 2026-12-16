// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-p1b-seal-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_p1b_test_secret_at_least_32_chars';
process.env.AUDIT_CHAIN_KEY = 'superpos_p1b_audit_chain_key_at_least_32_chars';

const nodeRequire = createRequire(import.meta.url);
const { app, db } = await import('../index.js');
const { verifyChain } = nodeRequire('../services/auditLog.service.js');

const idem = value => value;

function sealedRows(action) {
  return db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC').all(action);
}

async function withLedgerOffline(fn) {
  db.exec('ALTER TABLE audit_log RENAME TO audit_log_offline_p1b');
  try {
    return await fn();
  } finally {
    db.exec('ALTER TABLE audit_log_offline_p1b RENAME TO audit_log');
  }
}

describe('P1-B: Seal Remaining Money/Identity/Policy Paths, Restrict /documents/deposit & Lock Batch Routes', () => {
  let prodIdA;
  let prodIdB;
  let customerId;

  beforeAll(() => {
    const pA = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
         VALUES ('P1B Product A', ?, 100, 150, 10000, 15000, 40, 20, 'active')`
      )
      .run(`6138881${Date.now().toString().slice(-5)}`);
    prodIdA = Number(pA.lastInsertRowid);

    const pB = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
         VALUES ('P1B Product B', ?, 200, 300, 20000, 30000, 10, 5, 'active')`
      )
      .run(`6138882${Date.now().toString().slice(-5)}`);
    prodIdB = Number(pB.lastInsertRowid);

    const cust = db
      .prepare(
        `INSERT INTO customers (name, phone, currentDebt, currentDebtCents) VALUES ('عميل P1B', '0550112233', 5000, 500000)`
      )
      .run();
    customerId = Number(cust.lastInsertRowid);
  });

  it('POST /api/documents/deposit rejects non-treasury GL accounts (400 INVALID_DEPOSIT_ACCOUNT), seals valid transfer, and aborts fail-closed', async () => {
    const badDocId = `DOC-DEP-BAD-${crypto.randomUUID().slice(0, 8)}`;
    const badRes = await request(app)
      .post('/api/documents/deposit')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`dep-bad-${badDocId}`),
        newDoc: {
          id: badDocId,
          type: 'cash_deposit',
          date: '2026-12-16 10:00:00',
          amount: 1000,
          amountCents: 100000,
        },
        entries: [
          {
            id: `LED-${badDocId}-1`,
            date: '2026-12-16 10:00:00',
            account: 'SalesRevenue',
            debit: 1000,
            debitCents: 100000,
            credit: 0,
            creditCents: 0,
          },
          {
            id: `LED-${badDocId}-2`,
            date: '2026-12-16 10:00:00',
            account: 'Expenses',
            debit: 0,
            debitCents: 0,
            credit: 1000,
            creditCents: 100000,
          },
        ],
      });
    expect(badRes.status).toBe(400);
    expect(badRes.body.code).toBe('INVALID_DEPOSIT_ACCOUNT');
    expect(db.prepare('SELECT id FROM documents WHERE id = ?').get(badDocId)).toBeUndefined();

    const okDocId = `DOC-DEP-OK-${crypto.randomUUID().slice(0, 8)}`;
    const beforeCount = sealedRows('TREASURY_DEPOSIT').length;
    const okRes = await request(app)
      .post('/api/documents/deposit')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`dep-ok-${okDocId}`),
        newDoc: {
          id: okDocId,
          type: 'safe_deposit',
          date: '2026-12-16 10:05:00',
          amount: 2000,
          amountCents: 200000,
        },
        entries: [
          {
            id: `LED-${okDocId}-1`,
            date: '2026-12-16 10:05:00',
            account: 'safe',
            debit: 2000,
            debitCents: 200000,
            credit: 0,
            creditCents: 0,
          },
          {
            id: `LED-${okDocId}-2`,
            date: '2026-12-16 10:05:00',
            account: 'cash',
            debit: 0,
            debitCents: 0,
            credit: 2000,
            creditCents: 200000,
          },
        ],
      });
    expect(okRes.status, JSON.stringify(okRes.body)).toBe(200);
    expect(sealedRows('TREASURY_DEPOSIT')).toHaveLength(beforeCount + 1);
    expect(sealedRows('TREASURY_DEPOSIT')[0].entity_id).toBe(okDocId);

    // Fail-closed rollback when audit_log is offline
    const failDocId = `DOC-DEP-FAIL-${crypto.randomUUID().slice(0, 8)}`;
    const failRes = await withLedgerOffline(() =>
      request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          idempotencyKey: idem(`dep-fail-${failDocId}`),
          newDoc: {
            id: failDocId,
            type: 'cash_deposit',
            date: '2026-12-16 10:10:00',
            amount: 500,
            amountCents: 50000,
          },
          entries: [
            {
              id: `LED-${failDocId}-1`,
              date: '2026-12-16 10:10:00',
              account: 'bank',
              debit: 500,
              debitCents: 50000,
              credit: 0,
              creditCents: 0,
            },
            {
              id: `LED-${failDocId}-2`,
              date: '2026-12-16 10:10:00',
              account: 'cash',
              debit: 0,
              debitCents: 0,
              credit: 500,
              creditCents: 50000,
            },
          ],
        })
    );
    expect(failRes.status).toBe(500);
    expect(db.prepare('SELECT id FROM documents WHERE id = ?').get(failDocId)).toBeUndefined();
    expect(db.prepare('SELECT id FROM ledger WHERE documentRef = ?').all(failDocId)).toHaveLength(
      0
    );
  });

  it('POST /api/customers/:id/payment seals CUSTOMER_PAYMENT and rolls back debt update if audit_log fails', async () => {
    const beforeCount = sealedRows('CUSTOMER_PAYMENT').length;
    const payRes = await request(app)
      .post(`/api/customers/${customerId}/payment`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`cust-pay-${crypto.randomUUID()}`),
        amount: 1000,
        paymentMethod: 'cash',
      });
    expect(payRes.status, JSON.stringify(payRes.body)).toBe(200);
    expect(sealedRows('CUSTOMER_PAYMENT')).toHaveLength(beforeCount + 1);
    const debtAfterOk = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(customerId).currentDebtCents;
    expect(debtAfterOk).toBe(400000);

    const failRes = await withLedgerOffline(() =>
      request(app)
        .post(`/api/customers/${customerId}/payment`)
        .set('x-test-role', 'cashier')
        .set('x-test-uid', '1')
        .send({
          idempotencyKey: idem(`cust-pay-fail-${crypto.randomUUID()}`),
          amount: 1000,
          paymentMethod: 'cash',
        })
    );
    expect(failRes.status).toBe(500);
    expect(
      db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(customerId)
        .currentDebtCents
    ).toBe(400000);
  });

  it('POST /api/assets, /assets/depreciation/batch & /loans seal ASSET_CREATED, ASSET_DEPRECIATION_BATCH, LOAN_CREATED and roll back fail-closed', async () => {
    const assetId = `ASSET-P1B-${crypto.randomUUID().slice(0, 6)}`;
    const assetDocId = `DOC-AST-${crypto.randomUUID().slice(0, 6)}`;
    const beforeAsset = sealedRows('ASSET_CREATED').length;

    const aRes = await request(app)
      .post('/api/assets')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`ast-${assetId}`),
        id: assetId,
        name: 'ثلاجة عرض P1B',
        category: 'equipment',
        purchaseDate: '2026-12-10',
        purchaseValue: 10000,
        salvageValue: 1000,
        usefulLifeMonths: 36,
        accumulatedDepreciation: 0,
        status: 'active',
        paymentSource: 'cash',
        newDoc: {
          id: assetDocId,
          type: 'asset_purchase',
          date: '2026-12-10',
          amount: 10000,
          amountCents: 1000000,
          status: 'مكتملة',
          reference: 'شراء ثلاجة',
        },
        entries: [
          {
            id: `LED-${assetId}-1`,
            date: '2026-12-10',
            account: 'fixed_assets',
            debit: 10000,
            credit: 0,
            documentRef: assetDocId,
          },
          {
            id: `LED-${assetId}-2`,
            date: '2026-12-10',
            account: 'cash',
            debit: 0,
            credit: 10000,
            documentRef: assetDocId,
          },
        ],
      });
    expect(aRes.status, JSON.stringify(aRes.body)).toBe(200);
    expect(sealedRows('ASSET_CREATED')).toHaveLength(beforeAsset + 1);

    const badAssetId = `ASSET-FAIL-${crypto.randomUUID().slice(0, 6)}`;
    const failAsset = await withLedgerOffline(() =>
      request(app)
        .post('/api/assets')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          idempotencyKey: idem(`ast-fail-${badAssetId}`),
          id: badAssetId,
          name: 'أصل فاشل',
          category: 'equipment',
          purchaseDate: '2026-12-10',
          purchaseValue: 5000,
          salvageValue: 0,
          usefulLifeMonths: 24,
          accumulatedDepreciation: 0,
          status: 'active',
          paymentSource: 'cash',
        })
    );
    expect(failAsset.status).toBe(500);
    expect(db.prepare('SELECT id FROM fixed_assets WHERE id = ?').get(badAssetId)).toBeUndefined();

    // Depreciation batch
    const depDocId = `DOC-DEPB-${crypto.randomUUID().slice(0, 6)}`;
    const beforeDep = sealedRows('ASSET_DEPRECIATION_BATCH').length;
    const depRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`depb-${depDocId}`),
        date: '2026-12-16',
        totalDepreciationAmount: 500,
        items: [
          {
            assetId,
            depreciationForPeriod: 500,
            newAccumulated: 500,
            newStatus: 'active',
          },
        ],
        newDoc: {
          id: depDocId,
          type: 'depreciation',
          date: '2026-12-16',
          amount: 500,
          amountCents: 50000,
          status: 'مكتملة',
          reference: 'قسط إهلاك',
        },
        entries: [
          {
            id: `LED-${depDocId}-1`,
            date: '2026-12-16',
            account: 'depreciation_expense',
            debit: 500,
            credit: 0,
            documentRef: depDocId,
          },
          {
            id: `LED-${depDocId}-2`,
            date: '2026-12-16',
            account: 'accumulated_depreciation',
            debit: 0,
            credit: 500,
            documentRef: depDocId,
          },
        ],
      });
    expect(depRes.status, JSON.stringify(depRes.body)).toBe(200);
    expect(sealedRows('ASSET_DEPRECIATION_BATCH')).toHaveLength(beforeDep + 1);

    // Loan issue
    const loanId = `LOAN-P1B-${crypto.randomUUID().slice(0, 6)}`;
    const loanDocId = `DOC-LOAN-${crypto.randomUUID().slice(0, 6)}`;
    const beforeLoan = sealedRows('LOAN_CREATED').length;
    const loanRes = await request(app)
      .post('/api/loans')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`loan-${loanId}`),
        id: loanId,
        employeeName: 'موظف P1B',
        issueDate: '2026-12-16',
        totalAmount: 3000,
        paidAmount: 0,
        status: 'active',
        paymentSource: 'cash',
        newDoc: {
          id: loanDocId,
          type: 'loan',
          date: '2026-12-16',
          amount: 3000,
          amountCents: 300000,
          status: 'مكتملة',
          reference: 'سلفة موظف',
        },
        entries: [
          {
            id: `LED-${loanId}-1`,
            date: '2026-12-16',
            account: 'employee_loans',
            debit: 3000,
            credit: 0,
            documentRef: loanDocId,
          },
          {
            id: `LED-${loanId}-2`,
            date: '2026-12-16',
            account: 'cash',
            debit: 0,
            credit: 3000,
            documentRef: loanDocId,
          },
        ],
      });
    expect(loanRes.status, JSON.stringify(loanRes.body)).toBe(200);
    expect(sealedRows('LOAN_CREATED')).toHaveLength(beforeLoan + 1);

    const failLoanId = `LOAN-FAIL-${crypto.randomUUID().slice(0, 6)}`;
    const failLoan = await withLedgerOffline(() =>
      request(app)
        .post('/api/loans')
        .set('x-test-role', 'manager')
        .set('x-test-uid', '1')
        .send({
          idempotencyKey: idem(`loan-fail-${failLoanId}`),
          id: failLoanId,
          employeeName: 'موظف فاشل',
          issueDate: '2026-12-16',
          totalAmount: 1000,
          paidAmount: 0,
          status: 'active',
        })
    );
    expect(failLoan.status).toBe(500);
    expect(db.prepare('SELECT id FROM loans WHERE id = ?').get(failLoanId)).toBeUndefined();
  });

  it('POST /api/inventory/pack-unpack and /inventory/reconcile seal audit_log events atomically', async () => {
    const beforeSingle = sealedRows('STOCK_PACK_UNPACK').length;
    const singleRes = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`pack-s-${crypto.randomUUID()}`),
        productId: prodIdA,
        shopDelta: 2,
        warehouseDelta: -2,
        reason: 'تحويل للمحل',
      });
    expect(singleRes.status, JSON.stringify(singleRes.body)).toBe(200);
    expect(sealedRows('STOCK_PACK_UNPACK')).toHaveLength(beforeSingle + 1);

    const beforeConv = sealedRows('STOCK_PACK_UNPACK_CONVERT').length;
    const convRes = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`pack-c-${crypto.randomUUID()}`),
        productId: prodIdB,
        targetProductId: prodIdA,
        sourceQty: 1,
        targetQty: 2,
      });
    expect(convRes.status, JSON.stringify(convRes.body)).toBe(200);
    expect(sealedRows('STOCK_PACK_UNPACK_CONVERT')).toHaveLength(beforeConv + 1);

    const beforeRec = sealedRows('STOCK_RECONCILIATION').length;
    const curA = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(prodIdA);
    const recRes = await request(app)
      .post('/api/inventory/reconcile')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem(`rec-${crypto.randomUUID()}`),
        reconciliationItems: [
          {
            productId: prodIdA,
            shopStock: curA.shopStock + 1,
            warehouseStock: curA.warehouseStock,
          },
        ],
        reason: 'جرد P1B',
      });
    expect(recRes.status, JSON.stringify(recRes.body)).toBe(200);
    expect(sealedRows('STOCK_RECONCILIATION')).toHaveLength(beforeRec + 1);
  });

  it('POST/DELETE /api/products/:id/batches enforce lockDateGuard (403) and seal BATCH_UPSERTED & BATCH_DELETED fail-closed', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '2099-12-31')"
    ).run();

    try {
      const lockedPost = await request(app)
        .post(`/api/products/${prodIdA}/batches`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({ batchNo: 'B-LOCK-1', expiryDate: '2027-12-31', qty: 5, cost: 100 });
      expect(lockedPost.status).toBe(403);
      expect(lockedPost.body.code).toBe('LOCK_DATE_VIOLATION');

      const lockedDel = await request(app)
        .delete(`/api/products/${prodIdA}/batches/B-LOCK-1`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1');
      expect(lockedDel.status).toBe(403);
      expect(lockedDel.body.code).toBe('LOCK_DATE_VIOLATION');
    } finally {
      db.prepare("DELETE FROM settings WHERE key = 'lockDate'").run();
    }

    const beforeUp = sealedRows('BATCH_UPSERTED').length;
    const upRes = await request(app)
      .post(`/api/products/${prodIdA}/batches`)
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1')
      .send({ batchNo: 'B-P1B-1', expiryDate: '2027-12-31', qty: 3, cost: 100 });
    expect(upRes.status, JSON.stringify(upRes.body)).toBe(200);
    expect(sealedRows('BATCH_UPSERTED')).toHaveLength(beforeUp + 1);

    const beforeDel = sealedRows('BATCH_DELETED').length;
    const delRes = await request(app)
      .delete(`/api/products/${prodIdA}/batches/B-P1B-1`)
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1');
    expect(delRes.status, JSON.stringify(delRes.body)).toBe(200);
    expect(sealedRows('BATCH_DELETED')).toHaveLength(beforeDel + 1);
  });

  it('POST /api/import/products, /import/customers, /users, /settings and /settings/:domain seal audit_log (with secrets redacted) and abort fail-closed', async () => {
    const beforeImpProd = sealedRows('IMPORT_PRODUCTS').length;
    const impProdRes = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `imp-p-${crypto.randomUUID()}`)
      .send({
        products: [
          {
            name: 'صنف مستورد P1B',
            barcode: `613777${Date.now().toString().slice(-6)}`,
            buyPrice: 100,
            sellPrice: 150,
            shopStock: 5,
          },
        ],
      });
    expect(impProdRes.status, JSON.stringify(impProdRes.body)).toBe(200);
    expect(sealedRows('IMPORT_PRODUCTS')).toHaveLength(beforeImpProd + 1);

    const beforeImpCust = sealedRows('IMPORT_CUSTOMERS').length;
    const impCustRes = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `imp-c-${crypto.randomUUID()}`)
      .send({
        customers: [{ name: 'عميل مستورد P1B', phone: '0770998877', debt: 200 }],
      });
    expect(impCustRes.status, JSON.stringify(impCustRes.body)).toBe(200);
    expect(sealedRows('IMPORT_CUSTOMERS')).toHaveLength(beforeImpCust + 1);

    // POST /api/users
    const beforeUser = sealedRows('USER_CREATED').length;
    const uname = `p1b_user_${Date.now()}`;
    const userRes = await request(app)
      .post('/api/users')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        username: uname,
        fullName: 'مستخدم P1B',
        pin: '649281',
        role: 'cashier',
      });
    expect(userRes.status, JSON.stringify(userRes.body)).toBe(200);
    expect(sealedRows('USER_CREATED')).toHaveLength(beforeUser + 1);

    const failUname = `p1b_fail_${Date.now()}`;
    const failUserRes = await withLedgerOffline(() =>
      request(app).post('/api/users').set('x-test-role', 'admin').set('x-test-uid', '1').send({
        username: failUname,
        fullName: 'مستخدم فاشل',
        pin: '753951',
        role: 'cashier',
      })
    );
    expect(failUserRes.status).toBe(500);
    expect(db.prepare('SELECT id FROM users WHERE username = ?').get(failUname)).toBeUndefined();

    // POST /api/settings (policy + redacted secret) & POST /api/settings/:domain
    const beforeSecSet = sealedRows('UPDATE_SECURITY_POLICY_SETTING').length;
    const beforeKeySet = sealedRows('UPDATE_GEMINI_API_KEY').length;
    const setRes = await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        requirePinForVoid: true,
        geminiApiKey: 'AIzaSyFakeSecretDoNotLeak123456',
      });
    expect(setRes.status, JSON.stringify(setRes.body)).toBe(200);
    expect(sealedRows('UPDATE_SECURITY_POLICY_SETTING')).toHaveLength(beforeSecSet + 1);
    const keyRow = sealedRows('UPDATE_GEMINI_API_KEY');
    expect(keyRow).toHaveLength(beforeKeySet + 1);
    expect(keyRow[0].payload_json).toContain('[REDACTED]');
    expect(keyRow[0].payload_json).not.toContain('AIzaSyFakeSecretDoNotLeak123456');

    const beforeDomain = sealedRows('SETTING_DOMAIN_UPDATED').length;
    const domRes = await request(app)
      .post('/api/settings/test.domain')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ data: { soundEnabled: true } });
    expect(domRes.status, JSON.stringify(domRes.body)).toBe(200);
    expect(sealedRows('SETTING_DOMAIN_UPDATED')).toHaveLength(beforeDomain + 1);

    // Every newly appended row must form a valid sealed HMAC chain
    expect(verifyChain(db).ok).toBe(true);
  });
});
