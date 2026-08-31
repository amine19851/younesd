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
    db.prepare('DELETE FROM app_users').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO app_users 
      (username, password_hash, role, display_name, status, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run('supplier_test_user', hash, 'admin', 'Admin User', 'active', 0);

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
    // Clear suppliers before each test
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers').run();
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

  it('POST /api/suppliers/:id/payment records a payment', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_4',
      'Supplier C',
      0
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
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('PAY123');
  });

  it('POST /api/suppliers/:id/return records a return', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_5',
      'Supplier D',
      0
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
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('RET123');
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
});
