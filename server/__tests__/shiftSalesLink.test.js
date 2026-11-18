const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const { randomUUID: uuid } = require('crypto');

describe('Shift Sales and Cashflow Link', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["shift:open","shift:close","shift:cash_event"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (2, 'Cashier1', 'hash', 2, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (3, 'Cashier2', 'hash', 2, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      'INSERT OR IGNORE INTO products (id, name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(1, 'Item', 500, 1000, 50000, 100000, 100);
    db.prepare(
      'INSERT OR IGNORE INTO customers (id, name, category, currentDebt, creditBalance, currentDebtCents, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(1, 'Test Customer', 'regular', 0, 0, 0, 0);
  });

  beforeEach(() => {
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM product_daily_sales').run();
  });

  function buildSalePayload(amountDZD, paymentMethod, isReturn = false) {
    const newDocId = isReturn ? `RET-${uuid()}` : `INV-${uuid()}`;
    const date = new Date().toISOString();
    return {
      customerId: paymentMethod === 'debt' ? 1 : undefined,
      cart: [{ id: 1, name: 'Item', price: amountDZD, qty: isReturn ? -1 : 1 }],
      total: isReturn ? -amountDZD : amountDZD,
      paymentMethod,
      amountPaid: isReturn ? 0 : paymentMethod === 'debt' ? 0 : amountDZD,
      amountPaidCents: isReturn ? 0 : paymentMethod === 'debt' ? 0 : amountDZD * 100,
      newDoc: {
        id: newDocId,
        type: isReturn ? 'return' : 'sale',
        date,
        amount: isReturn ? -amountDZD : amountDZD,
        status: 'posted',
        details: 'Test sale',
      },
      entries: [
        {
          id: `LED-${uuid()}`,
          date,
          account: isReturn
            ? 'Sales'
            : paymentMethod === 'cash'
              ? 'Cash'
              : paymentMethod === 'card'
                ? 'Bank'
                : 'AccountsReceivable',
          debit: isReturn ? amountDZD : amountDZD,
          credit: isReturn ? 0 : 0,
          description: 'Test sale debit',
          documentRef: newDocId,
        },
        {
          id: `LED-${uuid()}`,
          date,
          account: isReturn ? 'Cash' : 'Sales',
          debit: 0,
          credit: amountDZD,
          description: 'Test sale credit',
          documentRef: newDocId,
        },
      ],
      idempotencyKey: uuid(),
    };
  }

  function buildCashflowPayload(amountDZD, type) {
    const docId = `CF-tmp_${uuid().substring(0, 6)}`;
    const date = new Date().toISOString();
    return {
      cart: [],
      total: amountDZD,
      paymentMethod: 'cash',
      newDoc: {
        id: docId,
        type: 'cashflow',
        date,
        amount: amountDZD,
        status: 'مكتمل',
        details: 'Test cashflow',
      },
      entries: [
        {
          id: `LED-tmp_${uuid()}-1`,
          date,
          account: 'cash', // LOWERCASE
          debit: type === 'in' ? amountDZD : 0,
          credit: type === 'out' ? amountDZD : 0,
          description: 'Cashflow',
          documentRef: docId,
        },
        {
          id: `LED-tmp_${uuid()}-2`,
          date,
          account: type === 'in' ? 'equity' : 'scrap_expense',
          debit: type === 'out' ? amountDZD : 0,
          credit: type === 'in' ? amountDZD : 0,
          description: 'Cashflow counterpart',
          documentRef: docId,
        },
      ],
      idempotencyKey: uuid(),
    };
  }

  it('T1 cash sale 1000 DA then close with counted = opening + 1000', async () => {
    // Open
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    // Sale
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildSalePayload(1000, 'cash'));

    // Close
    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 600000 });

    expect(closeRes.body.zReport.totalSalesCents).toBe(100000);
    expect(closeRes.body.zReport.expectedCashCents).toBe(600000);
    expect(closeRes.body.zReport.cashDiffCents).toBe(0);

    const shiftLedger = db.prepare(`SELECT * FROM ledger WHERE documentRef LIKE 'SHIFT-%'`).all();
    expect(shiftLedger.length).toBe(0);
  });

  it('T2 split payment cash 600 + card 400', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payload = buildSalePayload(1000, 'split');
    payload.amountPaid = 600;
    payload.amountPaidCents = 60000;
    payload.cardPaid = 400;
    payload.cardPaidCents = 40000;
    // Tweak entries to simulate checkoutLogic real behaviour for split
    payload.entries = [
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Cash',
        debit: 600,
        credit: 0,
        documentRef: payload.newDoc.id,
      },
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Bank',
        debit: 400,
        credit: 0,
        documentRef: payload.newDoc.id,
      },
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Sales',
        debit: 0,
        credit: 1000,
        documentRef: payload.newDoc.id,
      },
    ];

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 60000 });

    expect(closeRes.body.zReport.totalSalesCents).toBe(100000);
    expect(closeRes.body.zReport.expectedCashCents).toBe(60000);
  });

  it('T3 credit sale to a customer on debt (no cash) => 0 counted', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payload = buildSalePayload(1000, 'credit');
    payload.customerId = 1;
    payload.amountPaid = 0;
    payload.amountPaidCents = 0;
    payload.entries = [
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Receivable',
        debit: 1000,
        debitCents: 100000,
        credit: 0,
        creditCents: 0,
        documentRef: payload.newDoc.id,
      },
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Sales',
        debit: 0,
        debitCents: 0,
        credit: 1000,
        creditCents: 100000,
        documentRef: payload.newDoc.id,
      },
    ];

    const res = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);
    expect(res.status).toBe(200);

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 0 });
    expect(closeRes.body.zReport.totalSalesCents).toBe(100000);
    expect(closeRes.body.zReport.expectedCashCents).toBe(0);
    expect(closeRes.body.zReport.cashMovementsCents).toBe(0);
    expect(closeRes.body.zReport.cashDiffCents).toBe(0);
  });

  it('T4 customer pays 2000 for a 1500 invoice (change returned) => 1500 counted', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payload = buildSalePayload(1500, 'cash');
    payload.amountPaid = 2000;
    payload.amountPaidCents = 200000;
    // simulate checkoutLogic change entry
    payload.entries = [
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Cash',
        debit: 2000,
        credit: 0,
        documentRef: payload.newDoc.id,
      },
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Cash',
        debit: 0,
        credit: 500,
        documentRef: payload.newDoc.id,
      }, // Change
      {
        id: `LED-${uuid()}`,
        date: new Date().toISOString(),
        account: 'Sales',
        debit: 0,
        credit: 1500,
        documentRef: payload.newDoc.id,
      },
    ];

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 150000 });
    expect(closeRes.body.zReport.expectedCashCents).toBe(150000);
  });

  it('T5 a net return in the shift => expected cash UNCHANGED (limitation)', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    const payload = buildSalePayload(1000, 'cash', true); // isReturn
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 500000 });
    // Known limitation: returns don't touch Cash account in debit/credit logic
    expect(closeRes.body.zReport.expectedCashCents).toBe(500000);
  });

  it('T6 cash withdrawal via cashflow payload => expected cash decreases', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildCashflowPayload(1000, 'out'));

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 400000 });
    expect(closeRes.body.zReport.expectedCashCents).toBe(400000);
  });

  it('T6b cash deposit via cashflow payload => expected cash increases', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildCashflowPayload(1000, 'in'));

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 600000 });
    expect(closeRes.body.zReport.expectedCashCents).toBe(600000);
  });

  it('T7 sale with NO open shift for that cashier => succeeds', async () => {
    const res = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildSalePayload(1000, 'cash'));
    expect(res.status).toBe(200);
    const doc = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(res.body.document.id);
    expect(doc.metadata).not.toContain('shiftId');
  });

  it('T8 forged openingFloatCents in close request is IGNORED', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 500000 });
    expect(closeRes.body.zReport.openingCashCents).toBe(500000);
    expect(closeRes.body.zReport.expectedCashCents).toBe(500000);
  });

  it('T9 closing twice => same Z-report, no extra ledger entry', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    const close1 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 450000 });
    const close2 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 0 }); // Different actual sent

    expect(close2.body.zReport).toEqual(close1.body.zReport);

    const shiftLedger = db
      .prepare(`SELECT * FROM ledger WHERE documentRef = ?`)
      .all('SHIFT-' + shiftId);
    expect(shiftLedger.length).toBe(2); // Two ledger entries (cash and cash_over_short) for one adjustment, not four
  });

  it('T10 another cashier sale is not counted in this cashier shift', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    // Cashier 3 sells
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '3')
      .set('x-test-role', 'cashier')
      .send(buildSalePayload(1000, 'cash'));

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 0 });
    expect(closeRes.body.zReport.totalSalesCents).toBe(0);
    expect(closeRes.body.zReport.expectedCashCents).toBe(0);
  });

  it('T11 repeating the same idempotencyKey does not double count', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payload = buildSalePayload(1000, 'cash');
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload); // Duplicate

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 100000 });
    expect(closeRes.body.zReport.totalSalesCents).toBe(100000); // Only one
  });

  it('T12a (existing): cashflow with forged newDoc.metadata.shiftId and NO open shift', async () => {
    const payload = buildCashflowPayload(1000, 'in');
    payload.newDoc.metadata = { shiftId: '12345' };

    const res = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);

    const doc = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(res.body.document.id);
    expect(doc.metadata).not.toContain('12345');
    expect(doc.metadata).not.toContain('shiftId');
  });

  it('T12b: cashflow with forged newDoc.metadata.shiftId and an OPEN shift for the cashier', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payload = buildCashflowPayload(1000, 'in');
    payload.newDoc.metadata = { shiftId: '12345' };

    const res = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payload);
    const doc = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(res.body.document.id);
    expect(doc.metadata).not.toContain('12345');
    expect(doc.metadata).toContain(shiftId);
  });

  it('T12c: sale path: send a forged shiftId both at the top level of the body and in newDoc.metadata', async () => {
    // NO open shift
    const payloadNo = buildSalePayload(1000, 'cash');
    payloadNo.shiftId = '99999';
    payloadNo.newDoc.metadata = { shiftId: '99999' };
    const resNo = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '3')
      .set('x-test-role', 'cashier')
      .send(payloadNo);
    const docNo = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(resNo.body.document.id);
    expect(docNo.metadata).not.toContain('99999');
    expect(docNo.metadata).not.toContain('shiftId');

    // OPEN shift
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    const payloadOpen = buildSalePayload(1000, 'cash');
    payloadOpen.shiftId = '99999';
    payloadOpen.newDoc.metadata = { shiftId: '99999' };
    const resOpen = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payloadOpen);
    const docOpen = db
      .prepare(`SELECT * FROM documents WHERE id = ?`)
      .get(resOpen.body.document.id);
    expect(docOpen.metadata).not.toContain('99999');
    expect(docOpen.metadata).toContain(shiftId);
  });

  it('T12d: cashflow whose newDoc.metadata is the JSON string "null" (and another case: an array [])', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    // "null"
    const payloadNull = buildCashflowPayload(1000, 'in');
    payloadNull.newDoc.metadata = 'null';
    const resNull = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payloadNull);
    expect(resNull.status).toBe(200);
    const docNull = db
      .prepare(`SELECT * FROM documents WHERE id = ?`)
      .get(resNull.body.document.id);
    const metaNull = JSON.parse(docNull.metadata);
    expect(metaNull.shiftId).toBe(shiftId);

    // "[]"
    const payloadArr = buildCashflowPayload(1000, 'in');
    payloadArr.newDoc.metadata = '[]';
    const resArr = await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(payloadArr);
    expect(resArr.status).toBe(200);
    const docArr = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(resArr.body.document.id);
    const metaArr = JSON.parse(docArr.metadata);
    expect(metaArr.shiftId).toBe(shiftId);
  });

  it('T13 shift closing adjustment entries are never counted as cash movements of the shift itself', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildSalePayload(1000, 'cash'));

    const close1 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 550000 });

    // Exactly 2 ledger rows with documentRef SHIFT-<id>
    const shiftLedger = db
      .prepare(`SELECT * FROM ledger WHERE documentRef = ?`)
      .all('SHIFT-' + shiftId);
    expect(shiftLedger.length).toBe(2);

    expect(close1.body.zReport.cashMovementsCents).toBe(100000);
    expect(close1.body.zReport.expectedCashCents).toBe(600000);
    expect(close1.body.zReport.cashDiffCents).toBe(-50000);

    const close2 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 550000 });
    expect(close2.body.zReport.cashMovementsCents).toBe(100000);
    expect(close2.body.zReport.expectedCashCents).toBe(600000);
  });

  it('T14 sale Cash and cashflow cash both counted in same total', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0 });
    const shiftId = openRes.body.shiftId;

    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildSalePayload(1000, 'cash')); // +1000 (account 'Cash')
    await request(app)
      .post('/api/checkout')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send(buildCashflowPayload(500, 'in')); // +500 (account 'cash')

    const closeRes = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 0, actualCashCents: 150000 });

    expect(closeRes.body.zReport.expectedCashCents).toBe(150000);
  });
});
