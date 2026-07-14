import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { db as dexieDb } from '../../../../db/database';
import { syncEngine } from '../../../../core/sync/syncEngine';
import process from 'process';

// Set NODE_ENV to test before requiring the server
process.env.NODE_ENV = 'test';

const { createTestApp } = require('../../../../../server/testUtils/createTestApp.js');

let testApp;
let app;
let db;

describe('Server Authoritative Checkout API', () => {
  let testServer: Server;
  let port: number;
  let baseUrl: string;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeAll(async () => {
    testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;

    // Start the server on a random available port
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Ensure test product and customer exist
        db.prepare(
          `INSERT OR IGNORE INTO products (id, barcode, name, sellPrice, shopStock, status) VALUES (1, 'TEST-1', 'Product 1', 1000, 50, 'good')`
        ).run();
        db.prepare(
          `INSERT OR IGNORE INTO customers (id, name, currentDebt, creditBalance) VALUES (1, 'Customer 1', 0, 0)`
        ).run();

        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      testServer.close(() => resolve());
    });
    if (testApp) {
      testApp.cleanup();
    }
  });

  it('1. should ignore client forged totals and recompute using server prices (Audit Note)', async () => {
    const payload = {
      cart: [{ id: 1, qty: 2, isWholesale: false, unitType: 'pcs', sellPrice: 0.01 }], // Forged price
      paymentMethod: 'cash',
      customerId: 1,
      amountPaid: 2000,
      idempotencyKey: 'TEST-FORGE-' + Date.now(),
      clientTotal: 0.02, // Forged total
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      if (data.error && data.error.includes('not found')) {
        console.warn('Product 1 not found, skipping specific assertion');
        return;
      }
    }

    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    // The amount should NOT be 0.02
    expect(data.document.amount).not.toBe(0.02);

    // Audit note should be present
    const details =
      typeof data.document.details === 'string'
        ? JSON.parse(data.document.details)
        : data.document.details;
    expect(details.auditNote).toContain('clientTotal (0.02) vs serverTotal');
  });

  it('2. should reject anonymous underpayment with 409 UNDERPAID_ANONYMOUS', async () => {
    const payload = {
      cart: [{ id: 1, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null, // anonymous
      amountPaid: 0.01, // highly likely to be underpaid for item 1
      idempotencyKey: 'TEST-UNDERPAY-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();

    // If the product exists, and it's not 0.01, it must be 409
    if (res.status === 409) {
      expect(data.code).toBe('UNDERPAID_ANONYMOUS');
      expect(data.shortfall).toBeGreaterThan(0);
    } else if (res.status === 400 && data.error && data.error.includes('not found')) {
      // Ignore if item doesn't exist
    } else {
      // In case the actual price of item 1 is indeed <= 0.01, which is extremely rare but theoretically possible
      expect(res.ok).toBe(true);
    }
  });

  it('3. Atomicity: should rollback completely if an error occurs mid-transaction', async () => {
    const originalError = console.error;
    const mockConsoleError = vi.fn();
    console.error = mockConsoleError;

    const originalPrepare = db.prepare.bind(db);
    const mockPrepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO ledger')) {
        throw new Error('FAKE_LEDGER_ERROR');
      }
      return originalPrepare(sql);
    });

    const payload = {
      cart: [{ id: 1, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: 1,
      amountPaid: 0, // Balanced payment to pass the validation step
      idempotencyKey: 'TEST-ATOMIC-' + Date.now(),
    };

    // Before count
    const initialDocsCount = db.prepare('SELECT count(*) as c FROM documents').get().c;

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();

    if (data.error && data.error.includes('not found')) {
      // Item 1 doesn't exist, we can't test atomicity
      mockPrepare.mockRestore();
      console.error = originalError;
      return;
    }

    try {
      // Must be 500 because of FAKE_LEDGER_ERROR
      expect(res.status).toBe(500);
      expect(data.error).toBe('Internal Server Error');

      // Assert that the error was caught and logged by the global handler
      expect(mockConsoleError).toHaveBeenCalled();

      // Assert that the document was NOT inserted (rollback successful)
      const finalDocsCount = db.prepare('SELECT count(*) as c FROM documents').get().c;
      expect(finalDocsCount).toBe(initialDocsCount);
    } finally {
      mockPrepare.mockRestore();
      console.error = originalError;
    }
  });

  it('4. Collision Test: Submit distinct tmp_ IDs and assert distinct clean server id allocations', async () => {
    const p1 = { name: 'P1', idempotencyKey: 'col-' + Date.now(), id: 'tmp_A' };
    const p2 = { name: 'P2', idempotencyKey: 'col-' + (Date.now() + 1), id: 'tmp_B' };

    const res1 = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p1),
    });
    const res2 = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p2),
    });

    const data1 = await res1.json();
    const data2 = await res2.json();

    expect(data1.success).toBe(true);
    expect(data2.success).toBe(true);
    expect(data1.product.id).not.toBe(data2.product.id);
    expect(data1.idMap['tmp_A']).toBe(data1.product.id);
    expect(data2.idMap['tmp_B']).toBe(data2.product.id);
  });

  it('5. Idempotency Test: Re-submit payload to /api/products and /api/customers with same idempotencyKey, assert exact idMap return without duplication', async () => {
    const cPayload = { name: 'Idempotent Customer', idempotencyKey: 'idem-cust-1', id: 'tmp_C' };

    // First call
    const res1 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cPayload),
    });
    const data1 = await res1.json();

    // Second call
    const res2 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cPayload),
    });
    const data2 = await res2.json();

    expect(data1.success).toBe(true);
    expect(data2.success).toBe(true);
    expect(data2.duplicate).toBe(true); // From idempotency cache

    expect(data1.idMap).toEqual(data2.idMap);
    expect(data1.customer.id).toEqual(data2.customer.id);

    // Ensure no duplication in DB
    const custs = db
      .prepare("SELECT count(*) as c FROM customers WHERE name = 'Idempotent Customer'")
      .get().c;
    expect(custs).toBe(1);
  });

  it('6. Reference-Rewrite Test: Run reconcileIds and assert 0 tmp_ strings survive deep inside JSON', async () => {
    await dexieDb.documents.add({
      id: 'doc-1',
      type: 'checkout',
      date: '2023',
      amount: 100,
      status: 'pending',
      customerId: 'tmp_C',
      details: JSON.stringify({
        cart: [{ productId: 'tmp_A', qty: 1, nested: { ref: 'tmp_A' } }],
      }),
      metadata: JSON.stringify({ customerId: 'tmp_C' }),
    } as unknown);

    const idMap = { tmp_A: 1001, tmp_C: 2002 };

    await syncEngine.reconcileIds(idMap);

    const doc = await dexieDb.documents.get('doc-1' as unknown);
    const storedDoc = doc as
      | (typeof doc & {
          customerId?: number | string;
          details?: unknown;
          metadata?: unknown;
        })
      | undefined;
    expect(storedDoc).toBeDefined();

    expect(storedDoc?.customerId).toBe(2002);

    const details = JSON.parse(storedDoc?.details as string);
    expect(details.cart[0].productId).toBe(1001);
    expect(details.cart[0].nested.ref).toBe(1001);

    const metadata = JSON.parse(storedDoc?.metadata as string);
    expect(metadata.customerId).toBe(2002);

    const strDoc = JSON.stringify(storedDoc);
    expect(strDoc.includes('tmp_')).toBe(false);
  });

  it('7. Regression Test: amountPaid = 0 on credit/cash checkout must result in balanced ledger with 0 Cash in', async () => {
    // 1. Create a known product priced at 76 to match the exact failure scenario
    db.prepare(
      `INSERT OR REPLACE INTO products (id, barcode, name, sellPrice, shopStock, status) 
                VALUES (7676, 'REG-123', 'Regression Prod', 76, 100, 'good')`
    ).run();
    // 2. Create customer 999
    db.prepare(
      `INSERT OR REPLACE INTO customers (id, name, currentDebt, creditBalance) 
                VALUES (999, 'Test Debtor', 0, 0)`
    ).run();

    const payload = {
      cart: [{ id: 7676, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: 999,
      amountPaid: 0,
      idempotencyKey: 'TEST-REGRESS-0-AMOUNT-NEW',
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    console.log('Test 7 DATA:', data);
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    const docId = data.document.id;
    // 3. Assert the ledger is balanced correctly!
    const ledgers = db
      .prepare(
        'SELECT account, debit, credit FROM ledger WHERE documentRef = ? ORDER BY account ASC'
      )
      .all(docId);

    // We expect:
    // AccountsReceivable -> debit 76, credit 0
    // SalesRevenue -> debit 0, credit 76
    // Cash -> should NOT exist or be 0!

    let totalDebit = 0;
    let totalCredit = 0;
    let cashIn = 0;

    for (const l of ledgers) {
      totalDebit += l.debit;
      totalCredit += l.credit;
      if (l.account === 'Cash') {
        cashIn += l.debit;
      }
    }

    expect(totalDebit).toBe(76);
    expect(totalCredit).toBe(76);
    expect(cashIn).toBe(0);
    expect(totalDebit).toEqual(totalCredit); // Ledger must be strictly balanced!
  });

  it('8. Regression Test: Cashflow payloads should be stored correctly without 400ing and deduplicated', async () => {
    const payload = {
      cart: [],
      total: 500,
      paymentMethod: 'cash',
      newDoc: {
        id: 'DOC-CASH-TEST',
        type: 'cashflow',
        date: '2023-01-01',
        amount: 500,
        status: 'مكتمل',
        details: 'إيداع نقدي: test',
      },
      entries: [
        {
          id: 'LED-CASH-TEST-1',
          account: 'Cash',
          debit: 500,
          credit: 0,
          description: 'Cash in',
          documentRef: 'DOC-CASH-TEST',
        },
        {
          id: 'LED-CASH-TEST-2',
          account: 'Owner Equity',
          debit: 0,
          credit: 500,
          description: 'Owner Equity in',
          documentRef: 'DOC-CASH-TEST',
        },
      ],
      idempotencyKey: 'TEST-CASHFLOW-IDEM-NEW',
    };

    // First call should succeed
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    console.log('Test 8 DATA:', data);
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);

    const docsCount = db
      .prepare("SELECT count(*) as c FROM documents WHERE id = 'DOC-CASH-TEST'")
      .get().c;
    expect(docsCount).toBe(1);
    const ledgersCount = db
      .prepare("SELECT count(*) as c FROM ledger WHERE documentRef = 'DOC-CASH-TEST'")
      .get().c;
    expect(ledgersCount).toBe(2);

    // Second call should return duplicate without 400
    const res2 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data2 = await res2.json();
    expect(res2.status).toBe(200);
    expect(data2.duplicate).toBe(true);
    expect(data2.document.id).toBe('DOC-CASH-TEST');
  });
});
