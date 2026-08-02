import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-roleguard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

const routePath = path.join(__dirname, '..', 'routes', 'inventoryRoutes.js');
const source = fs.readFileSync(routePath, 'utf8');

describe('PR-C1b inventory boundary dinar guard', () => {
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
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let product;
  let customer;

  // T13
  it('contains no Math.round(req.body occurrence (T13)', () => {
    expect(source).not.toContain('Math.round(req.body');
  });

  describe('1. POST /api/products (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Product A', buyPrice: 20 }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      product = data.product;
    });
    it('rejects fractional dinar', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Product B', buyPrice: 19.67 }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('buyPrice');
    });
  });

  describe('2. PUT /api/products/:id (T14)', () => {
    it('accepts whole dinar', async () => {
      const updatedProd = {
        ...product,
        buyPrice: 25,
        sellPrice: 30,
        creditPrice: 30,
        wholesalePrice: 30,
        semiWholesalePrice: 30,
      };
      const res = await fetch(`${baseUrl}/api/products/${product?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedProd),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar', async () => {
      const updatedProd = { ...product, buyPrice: 0.5 };
      const res = await fetch(`${baseUrl}/api/products/${product?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedProd),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('buyPrice');
    });
  });

  describe('3. POST /api/purchase (T14, T15)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          idempotencyKey: 'purchase-1',
          products: [{ buyPrice: 20, qtyAdded: 1, productId: product?.id || 1 }],
        }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar in array and names offending element (T15)', async () => {
      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          idempotencyKey: 'purchase-2',
          products: [
            { buyPrice: 20, qtyAdded: 1, productId: product?.id || 1 },
            { buyPrice: 19.67, qtyAdded: 1, productId: product?.id || 1 },
          ],
        }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('products[1].buyPrice');

      const verifyRes = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          idempotencyKey: 'purchase-2',
          products: [{ buyPrice: 20, qtyAdded: 1, productId: product?.id || 1 }],
        }),
      });
      expect(verifyRes.status).toBeGreaterThanOrEqual(200);
      expect(verifyRes.status).toBeLessThan(300);
      const verifyData = await verifyRes.json();
      expect(verifyData.duplicate).toBeFalsy();
    });
  });

  describe('4. POST /api/customers (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Test Customer', creditLimit: 5000, debt: 100 }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      customer = data.customer;
    });
    it('rejects fractional dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Test Customer 2', creditLimit: 19.67 }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('creditLimit');
    });
  });

  describe('5. PUT /api/customers/:id (T14)', () => {
    it('accepts whole dinar', async () => {
      const updatedCust = { ...customer, creditLimit: 6000 };
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedCust),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar', async () => {
      const updatedCust = { ...customer, creditLimit: 19.67 };
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedCust),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('creditLimit');
    });
  });

  describe('6. POST /api/customers/:id/payment (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}/payment`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 50, idempotencyKey: 'payment-1' }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}/payment`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 50.5, idempotencyKey: 'payment-2' }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('amount');
    });
  });

  describe('7. POST /api/inventory/reconcile (T16)', () => {
    it('behaves as before with fractional quantity (does not crash with NON_WHOLE_DINARS)', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/reconcile`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          reconciliationItems: [{ productId: product?.id || 1, shopStock: 1.5, warehouseStock: 0 }],
        }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      expect(data.success).toBe(true);
    });
  });
});
