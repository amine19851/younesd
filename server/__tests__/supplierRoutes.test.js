import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-supplier-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server and db
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Supplier Routes', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Create a user and get a token for testing
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users WHERE id != 1').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users
      (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
      VALUES (?, ?, '!bcrypt-only!', ?, 3, 1, datetime('now'), 0)
    `
    ).run('Admin User', 'supplier_test_user', hash);

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'supplier_test_user',
        password: 'CorrectHorseBattery123!',
      }),
    });
    const body = await res.json();
    token = body.token;
  });

  afterAll(async () => {
    // Close the HTTP server
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    // Clean up temporary DB directory
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    // Clear suppliers, documents, and ledger before each test
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
  });

  it('GET /api/suppliers returns empty array in suppliers key if no suppliers', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.suppliers)).toBe(true);
    expect(body.suppliers.length).toBe(0);
  });

  it('POST /api/suppliers creates a supplier', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'supp_1',
        name: 'Test Supplier',
        phone: '123456789',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.supplier.id).toBe('supp_1');
  });

  it('PUT /api/suppliers/:id updates a supplier', async () => {
    // Create supplier first
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_2',
      'Supplier A',
      0
    );

    const res = await fetch(`${baseUrl}/api/suppliers/supp_2`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'Supplier A Updated',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.supplier.name).toBe('Supplier A Updated');
  });

  it('PATCH /api/suppliers/:id/archive archives a supplier', async () => {
    db.prepare(
      'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
    ).run('supp_3', 'Supplier B', 0, 0);
    const res = await fetch(`${baseUrl}/api/suppliers/supp_3/archive`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.id).toBe('supp_3');
  });

  it('POST /api/suppliers/:id/payment records a payment with correct accounting and balance decrement', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_4',
      'Supplier C',
      10000
    );
    const res = await fetch(`${baseUrl}/api/suppliers/supp_4/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amountCents: 5000,
        reference: 'PAY123',
        idempotencyKey: 'supp-pay-4',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('PAY123');
    expect(body.docId).toBeDefined();

    // Verify balance in DB
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_4');
    expect(supplier.balanceCents).toBe(5000);

    // Verify document
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(body.docId);
    expect(doc).toBeDefined();
    expect(doc.type).toBe('payment');
    expect(doc.amount).toBe(50);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: 'supp_4' });

    // Verify ledger entries
    const ledger = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(body.docId);
    expect(ledger.length).toBe(2);
    const apEntry = ledger.find(e => e.account === 'AccountsPayable');
    const cashEntry = ledger.find(e => e.account === 'Cash');
    expect(apEntry.debitCents).toBe(5000);
    expect(apEntry.creditCents).toBe(0);
    expect(cashEntry.debitCents).toBe(0);
    expect(cashEntry.creditCents).toBe(5000);
  });

  it('POST /api/suppliers/:id/payment respects idempotency', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_idem',
      'Supplier Idem',
      10000
    );
    const idemKey = 'idem-pay-123';
    const sendReq = () =>
      fetch(`${baseUrl}/api/suppliers/supp_idem/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amountCents: 4000,
          reference: 'IDEM_PAY',
        }),
      });

    const res1 = await sendReq();
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);

    const res2 = await sendReq();
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.duplicate).toBe(true);

    // Ensure balance was only deducted once
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_idem');
    expect(supplier.balanceCents).toBe(6000);
  });

  it('POST /api/suppliers/:id/payment rejects invalid amounts or missing supplier', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_val',
      'Supplier Val',
      5000
    );

    // Negative amount
    const resNegative = await fetch(`${baseUrl}/api/suppliers/supp_val/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ amountCents: -500, idempotencyKey: 'supp-pay-neg' }),
    });
    expect(resNegative.status).toBe(400);

    // Non-existent supplier
    const resNotFound = await fetch(`${baseUrl}/api/suppliers/non_existent_supplier/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ amountCents: 1000, idempotencyKey: 'supp-pay-404' }),
    });
    expect(resNotFound.status).toBe(404);
  });

  it('POST /api/suppliers/:id/return records a return with correct accounting and balance decrement', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_5',
      'Supplier D',
      8000
    );
    const res = await fetch(`${baseUrl}/api/suppliers/supp_5/return`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amountCents: 2000,
        reference: 'RET123',
        idempotencyKey: 'supp-ret-5',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('RET123');
    expect(body.docId).toBeDefined();

    // Verify balance in DB
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_5');
    expect(supplier.balanceCents).toBe(6000);

    // Verify document
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(body.docId);
    expect(doc).toBeDefined();
    expect(doc.type).toBe('return');
    expect(doc.amount).toBe(20);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: 'supp_5' });

    // Verify ledger entries (creditMemoOnly without stock items credits PurchaseDiscounts, not Inventory)
    const ledger = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(body.docId);
    expect(ledger.length).toBe(2);
    const apEntry = ledger.find(e => e.account === 'AccountsPayable');
    const discEntry = ledger.find(e => e.account === 'PurchaseDiscounts');
    expect(apEntry.debitCents).toBe(2000);
    expect(apEntry.creditCents).toBe(0);
    expect(discEntry.debitCents).toBe(0);
    expect(discEntry.creditCents).toBe(2000);
  });

  it('POST /api/suppliers returns 400 if name is missing', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        phone: '123456789',
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('Name is required');
  });

  it('POST /api/suppliers is idempotent with Idempotency-Key header', async () => {
    const idemKey = 'idem-supp-' + Date.now();
    const payload = {
      id: 'supp_idem_1',
      name: 'Idempotent Supplier',
      company: 'Test Corp',
      phone: '0555000000',
    };

    // First call: creates the supplier
    const res1 = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);
    expect(body1.supplier.id).toBe('supp_idem_1');
    expect(body1.duplicate).toBeUndefined();

    // Second call: duplicate request returns cached result with duplicate: true
    const res2 = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.duplicate).toBe(true);
    expect(body2.supplier.id).toBe('supp_idem_1');

    // DB has exactly 1 row
    const count = db
      .prepare('SELECT count(*) as count FROM suppliers WHERE id = ?')
      .get('supp_idem_1').count;
    expect(count).toBe(1);
  });

  it('POST /api/suppliers safely reuses existing supplier if same ID is re-submitted', async () => {
    const payload = {
      id: 'supp_retry_1',
      name: 'Retry Supplier',
      company: 'Retry Corp',
      phone: '0666000000',
    };

    const res1 = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);

    // Second call without idempotency key but same ID (e.g. offline queue retry)
    const res2 = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.supplier.id).toBe('supp_retry_1');

    const count = db
      .prepare('SELECT count(*) as count FROM suppliers WHERE id = ?')
      .get('supp_retry_1').count;
    expect(count).toBe(1);
  });
});
