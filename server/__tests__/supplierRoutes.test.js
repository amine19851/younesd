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

  it('GET /api/suppliers returns empty array if no suppliers', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(0);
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

    expect(res.status).toBe(200); // Route returns 200 with JSON on success
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.id).toBe('supp_1');
  });

  it('POST /api/suppliers/invoices creates a purchase invoice and links it', async () => {
    // Create supplier first
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_2',
      'Supplier A',
      0
    );

    const res = await fetch(`${baseUrl}/api/suppliers/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'inv_1',
        supplierId: 'supp_2',
        date: '2026-08-01',
        totalAmountCents: 1000,
        paidAmountCents: 1000,
        dueAmountCents: 0,
        status: 'paid',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.id).toBe('inv_1');
  });

  it('GET /api/suppliers/orders returns empty array initially', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers/orders`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(0);
  });

  it('POST /api/suppliers/orders creates a purchase order', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_3',
      'Supplier B',
      0
    );
    const res = await fetch(`${baseUrl}/api/suppliers/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'ord_1',
        supplierId: 'supp_3',
        date: '2026-08-02',
        totalAmountCents: 5000,
        status: 'pending',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('GET /api/suppliers/invoices returns invoices', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers/invoices`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it('POST /api/suppliers/invoices returns 400 if required fields are missing', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'inv_invalid',
      }),
    });
    expect(res.status).toBe(400);
  });
});
