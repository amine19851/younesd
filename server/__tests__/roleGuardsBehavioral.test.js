import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-roleguard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('Role Guard Behavioral Tests', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      /* ignored */
    }
  });

  describe('GET /api/products (Requires admin/manager/cashier)', () => {
    it('rejects unauthenticated request', async () => {
      process.env.NODE_ENV = 'production'; // bypass test stub
      const res = await fetch(`${baseUrl}/api/products`);
      expect(res.status).toBe(401);
      process.env.NODE_ENV = 'test'; // restore
    });

    it('rejects authenticated user without required role', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        headers: { 'x-test-role': 'guest' },
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe('Insufficient permission for this action');
    });

    it('allows authorized role (cashier)', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        headers: { 'x-test-role': 'cashier' },
      });
      // It should return 200, but depending on data it might return something else, wait, GET /products usually returns 200
      expect(res.status).toBe(200);
    });
  });

  describe('POST /api/customers (Cashier allowed with zero opening balance; opening debt requires admin/manager)', () => {
    it('allows cashier with zero opening balance', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier',
        },
        body: JSON.stringify({ name: 'Cashier Zero-Debt Customer', debt: 0 }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });

    it('rejects cashier when opening debt is non-zero (403 OPENING_BALANCE_FORBIDDEN_FOR_CASHIER)', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier',
        },
        body: JSON.stringify({ name: 'Cashier Opening-Debt Customer', debt: 500 }),
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe('OPENING_BALANCE_FORBIDDEN_FOR_CASHIER');
    });

    it('allows manager', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'manager',
        },
        body: JSON.stringify({ name: 'Test Customer' }),
      });
      // Should be 200 or 201
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
  });

  describe('POST /api/system/data-doctor/log (Requires admin)', () => {
    it('rejects manager (insufficient role)', async () => {
      const res = await fetch(`${baseUrl}/api/system/data-doctor/log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'manager',
        },
        body: JSON.stringify({ log: 'test' }),
      });
      expect(res.status).toBe(403);
    });

    it('allows admin', async () => {
      const res = await fetch(`${baseUrl}/api/system/data-doctor/log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'admin',
        },
        body: JSON.stringify({ log: 'test' }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
  });
});
