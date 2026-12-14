const request = require('supertest');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const { app, db } = require('../index');
const { runIntegrityChecks } = require('../services/integrityCheck');
const { ShiftsRepository } = require('../repositories/shifts.repository');

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long';

function signToken(payload) {
  return jwt.sign({ tokenVersion: 1, ...payload }, JWT_SECRET, { expiresIn: '1h' });
}

describe('Wave 2: Financial, Inventory, Procurement & Shifts Integrity Suite', () => {
  let adminToken;
  let cashierToken;
  const adminActorId = 9901;
  const cashierActorId = 9902;

  beforeAll(async () => {
    const adminPinHash = await argon2.hash('7788');
    const cashierPinHash = await argon2.hash('1122');

    const adminRoleRow = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get();
    const cashierRoleRow = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get();
    const adminRoleId = adminRoleRow ? adminRoleRow.id : 1;
    const cashierRoleId = cashierRoleRow ? cashierRoleRow.id : adminRoleId;
    const nowIso = new Date().toISOString();

    const userCols = db
      .prepare("PRAGMA table_info('users')")
      .all()
      .map(c => c.name);
    if (userCols.includes('username')) {
      db.prepare(
        `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, ?, 1, 1, ?)`
      ).run(adminActorId, 'w2_admin', 'Wave2 Admin', adminRoleId, adminPinHash, nowIso);
      db.prepare(
        `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, ?, 1, 1, ?)`
      ).run(cashierActorId, 'w2_cashier', 'Wave2 Cashier', cashierRoleId, cashierPinHash, nowIso);
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO users (id, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, 1, 1, ?)`
      ).run(adminActorId, 'Wave2 Admin', adminRoleId, adminPinHash, nowIso);
      db.prepare(
        `INSERT OR REPLACE INTO users (id, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, 1, 1, ?)`
      ).run(cashierActorId, 'Wave2 Cashier', cashierRoleId, cashierPinHash, nowIso);
    }

    adminToken = signToken({ id: adminActorId, username: 'w2_admin', role: 'admin' });
    cashierToken = signToken({ id: cashierActorId, username: 'w2_cashier', role: 'cashier' });
  });

  function asAdmin(req) {
    return req
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(adminActorId));
  }

  function asCashier(req) {
    return req
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', String(cashierActorId));
  }

  afterAll(() => {
    resetWave2Policies();
    cleanupWave2Data();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(adminActorId, cashierActorId);
  });

  function resetWave2Policies() {
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    upsert.run('lockDate', '');
    upsert.run('enforceOpenShift', 'false');
    upsert.run('requirePinForVoid', 'false');
    upsert.run('enforceShiftBalance', 'false');
    upsert.run('creditMarkupPct', '5');
  }

  function cleanupWave2Data() {
    db.prepare(
      "DELETE FROM shift_cash_events WHERE shift_id LIKE 'w2-%' OR shift_id IN (SELECT id FROM shifts WHERE cashier_user_id IN (?, ?))"
    ).run(adminActorId, cashierActorId);
    db.prepare('DELETE FROM shifts WHERE cashier_user_id IN (?, ?)').run(
      adminActorId,
      cashierActorId
    );
    db.prepare(
      "DELETE FROM invoice_cancellations WHERE idempotencyKey LIKE 'w2-%' OR invoiceId IN (SELECT id FROM documents WHERE idempotencyKey LIKE 'w2-%' OR cashier_user_id IN (?, ?))"
    ).run(adminActorId, cashierActorId);
    db.prepare(
      "DELETE FROM document_items WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'W2-%') OR document_id IN (SELECT id FROM documents WHERE id LIKE '%w2-%' OR idempotencyKey LIKE 'w2-%' OR id LIKE 'DOC-INV-%' OR id LIKE 'DOC-AST-w2-%' OR cashier_user_id IN (?, ?))"
    ).run(adminActorId, cashierActorId);
    db.prepare(
      "DELETE FROM ledger WHERE id LIKE 'LED-w2-%' OR documentRef LIKE '%w2-%' OR documentRef IN (SELECT id FROM documents WHERE idempotencyKey LIKE 'w2-%' OR cashier_user_id IN (?, ?)) OR documentRef LIKE 'DOC-INV-%' OR documentRef LIKE 'SHIFT-%'"
    ).run(adminActorId, cashierActorId);
    db.prepare(
      "DELETE FROM product_daily_sales WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W2-%')"
    ).run();
    db.prepare(
      "DELETE FROM inventory_adjustments WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W2-%')"
    ).run();
    db.prepare(
      "DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode LIKE 'W2-%')"
    ).run();
    db.prepare(
      "DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'W2-%')"
    ).run();
    db.prepare(
      "DELETE FROM product_batches WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W2-%')"
    ).run();
    db.prepare(
      "DELETE FROM documents WHERE id LIKE '%w2-%' OR idempotencyKey LIKE 'w2-%' OR id LIKE 'DOC-INV-%' OR id LIKE 'DOC-AST-w2-%' OR cashier_user_id IN (?, ?)"
    ).run(adminActorId, cashierActorId);
    db.prepare("DELETE FROM fixed_assets WHERE id LIKE 'AST-w2-%'").run();
    db.prepare("DELETE FROM expenses WHERE id LIKE 'EXP-w2-%'").run();
    db.prepare("DELETE FROM loan_payments WHERE id LIKE 'LPAY-w2-%'").run();
    db.prepare("DELETE FROM loans WHERE id LIKE 'LOAN-w2-%'").run();
    db.prepare("DELETE FROM expense_templates WHERE id LIKE 'TPL-w2-%'").run();
    db.prepare("DELETE FROM products WHERE barcode LIKE 'W2-%'").run();
    db.prepare("DELETE FROM customers WHERE phone LIKE '0599W2%'").run();
    db.prepare("DELETE FROM supplier_invoices WHERE id LIKE 'INV-w2-%'").run();
    db.prepare("DELETE FROM suppliers WHERE id LIKE 'supp-w2-%'").run();
    db.prepare("DELETE FROM idempotency_keys WHERE key LIKE '%w2-%'").run();
  }

  beforeEach(() => {
    resetWave2Policies();
    cleanupWave2Data();
  });

  function insertProduct({
    barcode,
    name = 'Wave2 Product',
    buyPriceCents = 10000,
    sellPriceCents = 15000,
    shopStock = 20,
    warehouseStock = 0,
  }) {
    const info = db
      .prepare(
        `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES (?, ?, 'عام', ?, ?, ?, ?, ?, ?, 5, 'good')`
      )
      .run(
        barcode,
        name,
        buyPriceCents / 100,
        sellPriceCents / 100,
        buyPriceCents,
        sellPriceCents,
        shopStock,
        warehouseStock
      );
    return Number(info.lastInsertRowid);
  }

  function insertCustomer(name = 'Wave2 Customer', phone = '0599W20001') {
    const info = db
      .prepare(
        `INSERT INTO customers (name, phone, creditLimit, creditLimitCents, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue, lifetimeValueCents)
         VALUES (?, ?, 100000, 10000000, 0, 0, 0, 0, 0, 0)`
      )
      .run(name, phone);
    return Number(info.lastInsertRowid);
  }

  function insertSupplier(id, name = 'Wave2 Supplier', balanceCents = 0) {
    db.prepare(
      `INSERT INTO suppliers (id, name, phone, balanceCents, isArchived)
       VALUES (?, ?, '0550998877', ?, 0)`
    ).run(id, name, balanceCents);
  }

  it('T1: 0035 triggers preserve explicit cents columns & product_batches supports (productId, batchNumber, location)', () => {
    const cols = db.prepare("PRAGMA table_info('product_batches')").all();
    expect(cols.some(c => c.name === 'location')).toBe(true);

    const pid = insertProduct({ barcode: 'W2-T1-01', shopStock: 10, warehouseStock: 5 });
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES (?, ?, 'LOT-1', 'shop', '2027-06-01', 1000, 10000, ?)`
    ).run('BATCH-w2-shop-1', pid, new Date().toISOString());
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES (?, ?, 'LOT-1', 'warehouse', '2027-06-01', 500, 10000, ?)`
    ).run('BATCH-w2-wh-1', pid, new Date().toISOString());

    const rows = db
      .prepare('SELECT location, quantityCents FROM product_batches WHERE productId = ?')
      .all(pid);
    expect(rows).toHaveLength(2);

    // Explicitly passing amountCents should NOT be overwritten by float ROUND(amount*100)
    db.prepare(
      `INSERT INTO expenses (id, amount, amountCents, date, category, notes)
       VALUES ('EXP-w2-trig', 50, 5000, '2026-11-18', 'utilities', 'test')`
    ).run();
    const exp = db.prepare('SELECT amountCents FROM expenses WHERE id = ?').get('EXP-w2-trig');
    expect(exp.amountCents).toBe(5000);
  });

  it('T2: unpaid credit markup rounds to whole dinars & split overpayment can addChangeToCredit with balanced ledger', async () => {
    const pid = insertProduct({
      barcode: 'W2-T2-01',
      buyPriceCents: 15000,
      sellPriceCents: 23000,
      shopStock: 10,
    });
    const cid = insertCustomer('Wave2 Credit Cust', '0599W20002');

    // 230 DA * 5% = 11.50 DA raw markup -> must round to whole dinar (12 DA = 1200 cents) -> 242 DA total
    const creditRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'credit',
      amountPaid: 0,
      customerId: cid,
      idempotencyKey: 'w2-credit-odd-markup',
    });

    expect(creditRes.status).toBe(200);
    const creditDoc = db
      .prepare('SELECT id, amountCents, cashier_user_id FROM documents WHERE id = ?')
      .get(creditRes.body.document.id);
    expect(creditDoc.amountCents % 100).toBe(0);
    expect(creditDoc.amountCents).toBe(24200);
    expect(creditDoc.cashier_user_id).toBe(adminActorId);

    const creditItems = db
      .prepare('SELECT * FROM document_items WHERE document_id = ?')
      .all(creditDoc.id);
    expect(creditItems).toHaveLength(1);
    expect(creditItems[0].product_id).toBe(pid);

    const creditLedger = db
      .prepare(
        'SELECT SUM(debitCents) as d, SUM(creditCents) as c FROM ledger WHERE documentRef = ?'
      )
      .get(creditDoc.id);
    expect(creditLedger.d).toBe(creditLedger.c);

    // Split payment with cash overpayment: first reduces existing 242 DA debt -> 142 DA debt (surplus = 100 DA)
    const pid2 = insertProduct({
      barcode: 'W2-T2-02',
      buyPriceCents: 20000,
      sellPriceCents: 35000,
      shopStock: 10,
    });
    // 2 * 350 = 700 DA; split cash 500 + card 300 = 800 DA (+100 DA surplus)
    const splitRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid2, qty: 2 }],
      paymentMethod: 'split',
      amountPaid: 500,
      cardPaid: 300,
      addChangeToCredit: true,
      customerId: cid,
      idempotencyKey: 'w2-split-surplus',
    });

    expect(splitRes.status).toBe(200);
    const cust = db
      .prepare(
        'SELECT currentDebtCents, creditBalanceCents, lifetimeValueCents FROM customers WHERE id = ?'
      )
      .get(cid);
    expect(cust.currentDebtCents).toBe(14200);
    expect(cust.creditBalanceCents).toBe(0);
    expect(cust.lifetimeValueCents).toBeGreaterThanOrEqual(creditDoc.amountCents + 70000);

    // Split payment with cash overpayment on zero-debt customer -> credits creditBalanceCents = 10000
    const cidNoDebt = insertCustomer('Wave2 Zero Debt Cust', '0599W20099');
    const splitCleanRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid2, qty: 2 }],
      paymentMethod: 'split',
      amountPaid: 500,
      cardPaid: 300,
      addChangeToCredit: true,
      customerId: cidNoDebt,
      idempotencyKey: 'w2-split-surplus-clean',
    });
    expect(splitCleanRes.status).toBe(200);
    const cleanCust = db
      .prepare('SELECT creditBalanceCents FROM customers WHERE id = ?')
      .get(cidNoDebt);
    expect(cleanCust.creditBalanceCents).toBe(10000);

    const splitLedger = db
      .prepare(
        'SELECT SUM(debitCents) as d, SUM(creditCents) as c FROM ledger WHERE documentRef = ?'
      )
      .get(splitRes.body.document.id);
    expect(splitLedger.d).toBe(splitLedger.c);

    const splitCleanLedger = db
      .prepare(
        'SELECT SUM(debitCents) as d, SUM(creditCents) as c FROM ledger WHERE documentRef = ?'
      )
      .get(splitCleanRes.body.document.id);
    expect(splitCleanLedger.d).toBe(splitCleanLedger.c);
  });

  it('T3 & T4: FEFO skips expired batches, sale increments customer LTV, partial/quick returns & void restore exact batches', async () => {
    const openShiftRes = await asAdmin(request(app).post('/api/shifts/open')).send({
      openingFloatCents: 100000,
    });
    expect(openShiftRes.status).toBe(201);
    const t3ShiftId = openShiftRes.body.shiftId;

    const pid = insertProduct({
      barcode: 'W2-T3-01',
      buyPriceCents: 10000,
      sellPriceCents: 20000,
      shopStock: 15,
    });
    const cid = insertCustomer('Wave2 LTV Cust', '0599W20003');

    // Batch 1: EXPIRED (5 qty), Batch 2: VALID SOON (4 qty), Batch 3: VALID LATER (6 qty)
    await asAdmin(request(app).post(`/api/products/${pid}/batches`)).send({
      batchNo: 'EXP-OLD',
      expiryDate: '2020-01-01',
      qty: 5,
      location: 'shop',
    });
    await asAdmin(request(app).post(`/api/products/${pid}/batches`)).send({
      batchNo: 'VALID-1',
      expiryDate: '2027-03-01',
      qty: 4,
      location: 'shop',
    });
    await asAdmin(request(app).post(`/api/products/${pid}/batches`)).send({
      batchNo: 'VALID-2',
      expiryDate: '2028-03-01',
      qty: 6,
      location: 'shop',
    });

    // Cash sale of 5 units: must skip EXP-OLD and take 4 from VALID-1 + 1 from VALID-2
    const saleRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 5 }],
      paymentMethod: 'cash',
      customerId: cid,
      idempotencyKey: 'w2-fefo-sale-1',
    });

    expect(saleRes.status).toBe(200);
    const saleDocId = saleRes.body.document.id;

    const batchesAfterSale = db
      .prepare(
        'SELECT batchNumber, quantityCents FROM product_batches WHERE productId = ? ORDER BY expiryDate ASC'
      )
      .all(pid);
    expect(batchesAfterSale.find(b => b.batchNumber === 'EXP-OLD').quantityCents).toBe(500);
    expect(batchesAfterSale.find(b => b.batchNumber === 'VALID-1').quantityCents).toBe(0);
    expect(batchesAfterSale.find(b => b.batchNumber === 'VALID-2').quantityCents).toBe(500);

    // Cash sale updates customer LTV!
    let cust = db.prepare('SELECT lifetimeValueCents FROM customers WHERE id = ?').get(cid);
    expect(cust.lifetimeValueCents).toBe(100000);

    // Partial return of 2 units via POST /api/returns
    const retRes = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: saleDocId,
      items: [{ productId: pid, returnQty: 2 }],
      refundMethod: 'cash',
      reason: 'defect',
      idempotencyKey: 'w2-fefo-return-1',
    });

    expect(retRes.status).toBe(200);
    const retDocId = retRes.body.document.id;
    const retItems = db.prepare('SELECT * FROM document_items WHERE document_id = ?').all(retDocId);
    expect(retItems).toHaveLength(1);
    expect(retItems[0].quantity).toBe(-2);

    const stockLedgerRet = db
      .prepare('SELECT valuationRateCents, qty_change FROM stock_ledger WHERE voucher_ref = ?')
      .get(retDocId);
    expect(stockLedgerRet.qty_change).toBe(2);
    expect(stockLedgerRet.valuationRateCents).toBe(10000);

    cust = db.prepare('SELECT lifetimeValueCents FROM customers WHERE id = ?').get(cid);
    expect(cust.lifetimeValueCents).toBe(60000);

    // Quick return of 1 unit via POST /api/returns/quick
    const quickRes = await asAdmin(request(app).post('/api/returns/quick')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'cash',
      customerId: cid,
      reason: 'quick exchange',
      idempotencyKey: 'w2-quick-ret-1',
    });
    expect(quickRes.status).toBe(200);
    cust = db.prepare('SELECT lifetimeValueCents FROM customers WHERE id = ?').get(cid);
    expect(cust.lifetimeValueCents).toBe(40000);

    // R3 invariant: cannot cancel saleDocId while it has active partial returns -> 409 INVOICE_HAS_RETURNS
    const cancelBlockedRes = await asAdmin(
      request(app).post(`/api/invoices/${saleDocId}/cancel`)
    ).send({ idempotencyKey: 'w2-cancel-blocked-1', reason: 'test void blocked' });
    expect(cancelBlockedRes.status).toBe(409);
    expect(cancelBlockedRes.body.code).toBe('INVOICE_HAS_RETURNS');

    // Separate clean sale for void + LTV reversal + FEFO batch restore + customer ledger hiding
    const batchesBeforeVoidSale = db
      .prepare(
        'SELECT SUM(quantityCents) as total FROM product_batches WHERE productId = ? AND quantityCents > 0'
      )
      .get(pid).total;

    const sale2Res = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 2 }],
      paymentMethod: 'cash',
      customerId: cid,
      idempotencyKey: 'w2-fefo-sale-2',
    });
    expect(sale2Res.status).toBe(200);
    const sale2DocId = sale2Res.body.document.id;
    cust = db.prepare('SELECT lifetimeValueCents FROM customers WHERE id = ?').get(cid);
    expect(cust.lifetimeValueCents).toBe(80000);

    const cancelRes = await asAdmin(request(app).post(`/api/invoices/${sale2DocId}/cancel`)).send({
      idempotencyKey: 'w2-cancel-sale-2',
      reason: 'test void',
    });
    expect(cancelRes.status).toBe(200);

    const batchesAfterCancel = db
      .prepare(
        'SELECT SUM(quantityCents) as total FROM product_batches WHERE productId = ? AND quantityCents > 0'
      )
      .get(pid).total;
    expect(batchesAfterCancel).toBe(batchesBeforeVoidSale);

    cust = db.prepare('SELECT lifetimeValueCents FROM customers WHERE id = ?').get(cid);
    expect(cust.lifetimeValueCents).toBe(40000);

    // Credit sale -> return_credit + void hiding in customer ledger
    const creditSaleA = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'credit',
      amountPaid: 0,
      customerId: cid,
      idempotencyKey: 'w2-credit-keep-a',
    });
    expect(creditSaleA.status).toBe(200);

    const creditSaleB = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'credit',
      amountPaid: 0,
      customerId: cid,
      idempotencyKey: 'w2-credit-void-b',
    });
    expect(creditSaleB.status).toBe(200);

    const voidCreditB = await asAdmin(
      request(app).post(`/api/invoices/${creditSaleB.body.document.id}/cancel`)
    ).send({ idempotencyKey: 'w2-cancel-credit-b', reason: 'void credit sale' });
    expect(voidCreditB.status).toBe(200);

    const retCreditA = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: creditSaleA.body.document.id,
      items: [{ productId: pid, returnQty: 1 }],
      refundMethod: 'credit',
      reason: 'credit return',
      idempotencyKey: 'w2-ret-credit-a',
    });
    expect(retCreditA.status).toBe(200);

    const custLedgerRes = await asAdmin(request(app).get(`/api/customers/${cid}/ledger`));
    expect(custLedgerRes.status).toBe(200);
    const refs = custLedgerRes.body.map(r => r.documentRef);
    expect(refs).not.toContain(creditSaleB.body.document.id);
    expect(refs).toContain(creditSaleA.body.document.id);
    expect(refs).toContain(retCreditA.body.document.id);
    const returnEntry = custLedgerRes.body.find(r => r.documentRef === retCreditA.body.document.id);
    expect(returnEntry.type).toBe('return_credit');
    const ids = custLedgerRes.body.map(r => r.id);
    expect(ids.some(id => String(id).startsWith('LED-CANCEL-'))).toBe(false);

    // Close T3 shift cleanly so subsequent tests don't have an open shift for adminActorId
    const reconT3 = new ShiftsRepository(db).getShiftReconciliation(t3ShiftId);
    await asAdmin(request(app).post(`/api/shifts/${t3ShiftId}/close`)).send({
      actualCashCents: reconT3.expectedCashCents,
    });
  });

  it('T5: /api/sales/today & /api/reports/top-products reflect net sales minus returns', async () => {
    const beforeTodayRes = await asAdmin(request(app).get('/api/sales/today'));
    const beforeTotal = beforeTodayRes.body?.total || 0;

    const pid = insertProduct({
      barcode: 'W2-T5-01',
      name: 'Report Juice',
      buyPriceCents: 5000,
      sellPriceCents: 10000,
      shopStock: 20,
    });

    const saleRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 4 }],
      paymentMethod: 'cash',
      idempotencyKey: 'w2-rep-sale-1',
    });
    expect(saleRes.status).toBe(200);

    const retRes = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: saleRes.body.document.id,
      items: [{ productId: pid, returnQty: 1 }],
      refundMethod: 'cash',
      reason: 'partial return',
      idempotencyKey: 'w2-rep-ret-1',
    });
    expect(retRes.status).toBe(200);

    const todayRes = await asAdmin(request(app).get('/api/sales/today'));
    expect(todayRes.status).toBe(200);
    // +400 DA sale - 100 DA return = +300 DA delta
    expect(todayRes.body.total - beforeTotal).toBe(300);

    const topRes = await asAdmin(request(app).get('/api/reports/top-products'));
    expect(topRes.status).toBe(200);
    const juiceRow = (topRes.body.items || []).find(p => String(p.id) === String(pid));
    expect(juiceRow).toBeDefined();
    expect(juiceRow.qty).toBe(3); // 4 sold - 1 returned
  });

  it('T6: enforces lockDateGuard, optional enforceOpenShift (default false), requirePinForVoid & enforceShiftBalance', async () => {
    const pid = insertProduct({
      barcode: 'W2-T6-01',
      buyPriceCents: 10000,
      sellPriceCents: 20000,
      shopStock: 20,
    });

    // 1. Default enforceOpenShift = false permits cashier sale outside open shift (Decision A4)
    const freeSale = await asCashier(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'cash',
      idempotencyKey: 'w2-a4-free-sale',
    });
    expect(freeSale.status).toBe(200);

    // 2. Enabling enforceOpenShift rejects sale without open shift, then allows once opened
    await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enforceOpenShift: true });

    const blockedSale = await asCashier(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'cash',
      idempotencyKey: 'w2-a4-blocked-sale',
    });
    expect(blockedSale.status).toBe(409);
    expect(blockedSale.body.code).toBe('SHIFT_REQUIRED');

    const openShiftRes = await asCashier(request(app).post('/api/shifts/open')).send({
      openingFloatCents: 100000,
    });
    expect(openShiftRes.status).toBe(201);
    const shiftId = openShiftRes.body.shiftId;

    const shiftSale = await asCashier(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 1 }],
      paymentMethod: 'cash',
      idempotencyKey: 'w2-a4-shift-sale',
    });
    expect(shiftSale.status).toBe(200);

    // 3. requirePinForVoid enforces supervisor PIN on invoice cancellation
    await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requirePinForVoid: true });

    const voidNoPin = await asAdmin(
      request(app).post(`/api/invoices/${shiftSale.body.document.id}/cancel`)
    ).send({ idempotencyKey: 'w2-void-nopin', reason: 'test' });
    expect(voidNoPin.status).toBe(403);
    expect(voidNoPin.body.code).toBe('VOID_PIN_REQUIRED');

    const voidBadPin = await asAdmin(
      request(app).post(`/api/invoices/${shiftSale.body.document.id}/cancel`)
    ).send({ idempotencyKey: 'w2-void-badpin', reason: 'test', supervisorPin: '0000' });
    expect(voidBadPin.status).toBe(401);
    expect(voidBadPin.body.code).toBe('INVALID_SUPERVISOR_PIN');

    const voidOkPin = await asAdmin(
      request(app).post(`/api/invoices/${shiftSale.body.document.id}/cancel`)
    ).send({ idempotencyKey: 'w2-void-okpin', reason: 'test', supervisorPin: '7788' });
    expect(voidOkPin.status).toBe(200);

    // 4. enforceShiftBalance rejects mismatched close, accepts exact expected cash
    await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enforceShiftBalance: true });

    const closeMismatch = await asCashier(request(app).post(`/api/shifts/${shiftId}/close`)).send({
      actualCashCents: 99900,
    });
    expect(closeMismatch.status).toBe(400);
    expect(closeMismatch.body.code).toBe('SHIFT_BALANCE_MISMATCH');

    const closeMatch = await asCashier(request(app).post(`/api/shifts/${shiftId}/close`)).send({
      actualCashCents: 100000,
    });
    expect(closeMatch.status).toBe(200);

    // 5. Invalid lockDate rejected; valid lockDate blocks backdated mutations across endpoints
    const badLockRes = await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lockDate: '2026-02-30' });
    expect(badLockRes.status).toBe(400);
    expect(badLockRes.body.code).toBe('INVALID_LOCK_DATE');

    const lockRes = await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lockDate: '2026-11-10' });
    expect(lockRes.status).toBe(200);

    const lockedExpRes = await request(app)
      .post('/api/expenses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        id: 'EXP-w2-locked',
        amount: 500,
        date: '2026-11-05',
        category: 'ops',
        idempotencyKey: 'w2-locked-exp',
        newDoc: {
          id: 'DOC-EXP-w2-locked',
          type: 'expense',
          date: '2026-11-05',
          amount: 500,
          status: 'posted',
        },
        entries: [
          { id: 'LED-w2-l1', date: '2026-11-05', account: 'Expenses', debit: 500, credit: 0 },
          { id: 'LED-w2-l2', date: '2026-11-05', account: 'Cash', debit: 0, credit: 500 },
        ],
      });
    expect(lockedExpRes.status).toBe(403);
    expect(lockedExpRes.body.code).toBe('LOCK_DATE_VIOLATION');
  });

  it('T7 & T8: Supplier payment methods, itemized return guards, product variance GL parity, cash asset shift recon & integrityCheck', async () => {
    insertSupplier('supp-w2-1', 'Wave2 Supplier One', 100000);
    const pid = insertProduct({
      barcode: 'W2-T7-01',
      name: 'Stock Parity Item',
      buyPriceCents: 10000,
      sellPriceCents: 15000,
      shopStock: 10,
      warehouseStock: 0,
    });

    // Attach a batch before PUT /api/products/:id omitting expiryBatches -> must preserve!
    await request(app)
      .post(`/api/products/${pid}/batches`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchNo: 'KEEP-LOT', expiryDate: '2027-12-31', qty: 10, location: 'shop' });

    // Edit product increasing shopStock from 10 -> 15 without sending expiryBatches
    const putRes = await request(app)
      .put(`/api/products/${pid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        barcode: 'W2-T7-01',
        name: 'Stock Parity Item',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 15,
        warehouseStock: 0,
      });
    expect(putRes.status).toBe(200);
    expect(JSON.parse(putRes.body.product.expiryBatches)).toHaveLength(1);

    const varianceLedger = db
      .prepare(
        "SELECT l.account, l.debitCents, l.creditCents FROM ledger l JOIN documents d ON d.id = l.documentRef WHERE d.id LIKE 'DOC-INV-EDIT-%'"
      )
      .all();
    expect(varianceLedger.length).toBeGreaterThanOrEqual(2);

    // Supplier payment using 'safe' (treasury safe, NOT drawer cash)
    const openShiftRes = await asAdmin(request(app).post('/api/shifts/open')).send({
      openingFloatCents: 500000,
    });
    expect(openShiftRes.status).toBe(201);
    const adminShiftId = openShiftRes.body.shiftId;

    const supPayRes = await request(app)
      .post('/api/suppliers/supp-w2-1/payment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 400,
        paymentMethod: 'safe',
        idempotencyKey: 'w2-suppay-safe',
      });
    expect(supPayRes.status).toBe(200);

    const safeLedger = db
      .prepare('SELECT account, creditCents FROM ledger WHERE documentRef = ? AND creditCents > 0')
      .get(supPayRes.body.docId);
    expect(safeLedger.account).toBe('Safe');

    // Overpayment without allowAdvancePayment must be rejected (409)
    const overPayRes = await request(app)
      .post('/api/suppliers/supp-w2-1/payment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 900,
        paymentMethod: 'cash',
        idempotencyKey: 'w2-suppay-over',
      });
    expect(overPayRes.status).toBe(409);
    expect(overPayRes.body.code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');

    // Supplier return: insufficient stock rejected (409), mismatch rejected (400), valid shop return succeeds
    const tooMuchRet = await request(app)
      .post('/api/suppliers/supp-w2-1/return')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 2000,
        items: [{ productId: pid, qty: 20, buyPrice: 100 }],
        idempotencyKey: 'w2-supret-insuff',
      });
    expect(tooMuchRet.status).toBe(409);
    expect(tooMuchRet.body.code).toBe('INSUFFICIENT_STOCK');

    const mismatchRet = await request(app)
      .post('/api/suppliers/supp-w2-1/return')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 999,
        items: [{ productId: pid, qty: 2, buyPrice: 100 }],
        idempotencyKey: 'w2-supret-mismatch',
      });
    expect(mismatchRet.status).toBe(400);

    const okRet = await request(app)
      .post('/api/suppliers/supp-w2-1/return')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 200,
        items: [{ productId: pid, qty: 2, buyPrice: 100 }],
        idempotencyKey: 'w2-supret-ok',
      });
    expect(okRet.status).toBe(200);

    // Cash fixed asset purchase links shiftId & reconciles in ShiftsRepository
    const assetRes = await asAdmin(request(app).post('/api/assets')).send({
      id: 'AST-w2-1',
      name: 'باركود سكنر',
      category: 'معدات',
      purchaseDate: '2026-11-18',
      purchaseValue: 1000,
      salvageValue: 0,
      usefulLifeMonths: 24,
      accumulatedDepreciation: 0,
      lastDepreciationDate: '2026-11-18',
      status: 'active',
      idempotencyKey: 'w2-asset-cash',
      newDoc: {
        id: 'DOC-AST-w2-1',
        type: 'asset_purchase',
        date: '2026-11-18',
        amount: 1000,
        status: 'posted',
      },
      entries: [
        {
          id: 'LED-w2-a1',
          date: '2026-11-18',
          account: 'fixed_assets',
          debit: 1000,
          credit: 0,
          documentRef: 'DOC-AST-w2-1',
        },
        {
          id: 'LED-w2-a2',
          date: '2026-11-18',
          account: 'cash',
          debit: 0,
          credit: 1000,
          documentRef: 'DOC-AST-w2-1',
        },
      ],
    });
    expect(assetRes.status).toBe(200);

    const repo = new ShiftsRepository(db);
    const recon = repo.getShiftReconciliation(adminShiftId);
    // 5000 DA float - 1000 DA cash asset = 4000 DA (safe supplier payment untouched!)
    expect(recon.otherCashMovementsCents).toBe(-100000);
    expect(recon.expectedCashCents).toBe(400000);

    await asAdmin(request(app).post(`/api/shifts/${adminShiftId}/close`)).send({
      actualCashCents: 400000,
    });

    const integrityReport = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    expect(integrityReport.summary.error).toBe(0);
    expect(
      integrityReport.checks.find(c => c.id === 'product_batches_duplicate_location')?.status
    ).toBe('pass');
    expect(
      integrityReport.checks.find(c => c.id === 'purchase_missing_inventory_ledger')?.status
    ).toBe('pass');
    expect(integrityReport.checks.find(c => c.id === 'return_missing_ledger')?.status).toBe('pass');
  });

  it('[F-03] consecutive partial returns over HTTP restore exact per-batch FEFO quantities without exceeding batch 1', async () => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'enforceOpenShift',
      'false'
    );
    const barcode = 'W2-FEFO-MULTI-RET-01';
    const prodRes = await asAdmin(request(app).post('/api/products')).send({
      name: 'Multi-Batch Return Oil',
      barcode,
      category: 'مواد غذائية',
      buyPrice: 100,
      sellPrice: 200,
      wholesalePrice: 180,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 1,
    });
    expect(prodRes.status).toBe(200);
    const pid = prodRes.body.product.id;

    // Purchase 4 units in early batch (B1) and 3 units in later batch (B2)
    const p1 = await asAdmin(request(app).post('/api/purchase')).send({
      idempotencyKey: 'w2-multi-ret-pur-1',
      products: [
        { id: pid, qtyAdded: 4, buyPrice: 100, batchNumber: 'LOT-MR-1', expiryDate: '2028-02-01' },
      ],
    });
    expect(p1.status).toBe(200);

    const p2 = await asAdmin(request(app).post('/api/purchase')).send({
      idempotencyKey: 'w2-multi-ret-pur-2',
      products: [
        { id: pid, qtyAdded: 3, buyPrice: 100, batchNumber: 'LOT-MR-2', expiryDate: '2028-09-01' },
      ],
    });
    expect(p2.status).toBe(200);

    // Sell 5 units -> takes 4 from LOT-MR-1 (leaving 0) and 1 from LOT-MR-2 (leaving 200c)
    const saleRes = await asAdmin(request(app).post('/api/checkout')).send({
      cart: [{ id: pid, qty: 5 }],
      paymentMethod: 'cash',
      amountPaid: 1000,
      idempotencyKey: 'w2-multi-ret-sale-1',
    });
    expect(saleRes.status).toBe(200);
    const saleDocId = saleRes.body.document.id;

    const getBatchCents = batchNo =>
      db
        .prepare(
          'SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?'
        )
        .get(pid, batchNo)?.quantityCents;

    expect(getBatchCents('LOT-MR-1')).toBe(0);
    expect(getBatchCents('LOT-MR-2')).toBe(200);

    // Partial return #1 (2 units) -> LOT-MR-1 becomes 200c, LOT-MR-2 remains 200c
    const r1 = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: saleDocId,
      items: [{ productId: pid, returnQty: 2 }],
      refundMethod: 'cash',
      reason: 'partial 1',
      idempotencyKey: 'w2-multi-ret-r1',
    });
    expect(r1.status).toBe(200);
    expect(getBatchCents('LOT-MR-1')).toBe(200);
    expect(getBatchCents('LOT-MR-2')).toBe(200);

    // Partial return #2 (2 units) -> LOT-MR-1 reaches exact 400c (NEVER 500c!), LOT-MR-2 stays 200c
    const r2 = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: saleDocId,
      items: [{ productId: pid, returnQty: 2 }],
      refundMethod: 'cash',
      reason: 'partial 2',
      idempotencyKey: 'w2-multi-ret-r2',
    });
    expect(r2.status).toBe(200);
    expect(getBatchCents('LOT-MR-1')).toBe(400);
    expect(getBatchCents('LOT-MR-2')).toBe(200);

    // Partial return #3 (1 unit) -> overflow skips filled LOT-MR-1 and restores 100c to LOT-MR-2 (300c)
    const r3 = await asAdmin(request(app).post('/api/returns')).send({
      originalDocId: saleDocId,
      items: [{ productId: pid, returnQty: 1 }],
      refundMethod: 'cash',
      reason: 'partial 3',
      idempotencyKey: 'w2-multi-ret-r3',
    });
    expect(r3.status).toBe(200);
    expect(getBatchCents('LOT-MR-1')).toBe(400);
    expect(getBatchCents('LOT-MR-2')).toBe(300);
  });
});
