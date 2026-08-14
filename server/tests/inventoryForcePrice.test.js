const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-forceprice-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;

let app;
let testServer;
let db;

beforeAll(async () => {
  const serverModule = await import('../index.js');
  app = serverModule.default.app;
  db = require('../db.js');

  await new Promise(resolve => {
    testServer = app.listen(0, '127.0.0.1', () => resolve());
  });
});

afterAll(async () => {
  await new Promise(resolve => {
    if (testServer) testServer.close(resolve);
    else resolve();
  });
  if (db && db.close) db.close();
});

describe('Inventory Pricing Override (forcePrice)', () => {
  it('should reject a product with sellPrice < buyPrice without forcePrice', async () => {
    const res = await request(app).post('/api/products').send({
      name: 'Test Item',
      buyPrice: 100,
      sellPrice: 90,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRICE_BELOW_COST');
  });

  it('should accept a product with sellPrice < buyPrice WITH forcePrice', async () => {
    const res = await request(app).post('/api/products').send({
      name: 'Test Item Discounted',
      buyPrice: 100,
      sellPrice: 90,
      forcePrice: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.product.name).toBe('Test Item Discounted');
  });

  it('should accept product update with forcePrice', async () => {
    // 1. Create valid product
    const createRes = await request(app).post('/api/products').send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 120,
    });
    expect(createRes.status).toBe(200);
    const prodId = createRes.body.product.id;

    // 2. Try update without forcePrice (should fail)
    const updateFail = await request(app).put(`/api/products/${prodId}`).send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 80,
    });
    expect(updateFail.status).toBe(400);

    // 3. Try update with forcePrice (should succeed)
    const updateSuccess = await request(app).put(`/api/products/${prodId}`).send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 80,
      forcePrice: true,
    });
    expect(updateSuccess.status).toBe(200);
  });
});
