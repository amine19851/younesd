import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

import { createTestApp } from '../testUtils/createTestApp.js';

describe('Role Guard Behavioral Tests', () => {
  let app, db, cleanup;
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;
    cleanup = testApp.cleanup;
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (cleanup) cleanup();
    await new Promise(resolve => {
      if (typeof testServer !== 'undefined' && testServer) testServer.close(() => resolve());
      else resolve();
    });
  });
  describe('GET /api/products (Requires admin/manager/cashier)', () => {
    it('rejects unauthenticated request', async () => {
      const prodApp = createTestApp({ NODE_ENV: 'production' });
      let prodServer, prodBaseUrl;
      await new Promise(resolve => {
        prodServer = prodApp.app.listen(0, '127.0.0.1', () => {
          prodBaseUrl = `http://127.0.0.1:${prodServer.address().port}`;
          resolve();
        });
      });
      const res = await fetch(`${prodBaseUrl}/api/products`);
      expect(res.status).toBe(401);

      prodServer.close();
      prodApp.cleanup();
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

  describe('POST /api/customers (Requires admin/manager)', () => {
    let app, db, cleanup;
    it('rejects cashier (insufficient role)', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier',
        },
        body: JSON.stringify({ name: 'Test Customer' }),
      });
      expect(res.status).toBe(403);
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
    let app, db, cleanup;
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
