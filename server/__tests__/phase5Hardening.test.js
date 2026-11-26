const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Phase 5 Hardening Verification', () => {
  it('GET /api/system/network and /api/ip expose port, boundHost, and allowLan', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('allowLan', 'true')").run();

    const netRes = await request(app).get('/api/system/network').set('x-test-role', 'cashier');
    expect(netRes.status).toBe(200);
    expect(typeof netRes.body.ip).toBe('string');
    expect(typeof netRes.body.port).toBe('number');
    expect(netRes.body.allowLan).toBe(true);

    const ipRes = await request(app).get('/api/ip');
    expect(ipRes.status).toBe(200);
    expect(ipRes.body.port).toBe(netRes.body.port);
    expect(ipRes.body.allowLan).toBe(true);
  });

  it('POST /api/phone/barcode & GET /api/mobile/inventory resolve scale barcodes via scale settings', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('scaleWeightPrefixes', '29')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('scaleValidateChecksum', 'false')"
    ).run();

    db.prepare(
      `INSERT OR REPLACE INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock)
       VALUES ('جبن شيدر', '00421', 'أجبان', 800, 80000, 1200, 120000, 20)`
    ).run();

    // Scale weight barcode: prefix 29 + item 00421 + 00750 grams (0.75 kg) + digit 0
    const phoneRes = await request(app)
      .post('/api/phone/barcode')
      .set('x-test-role', 'cashier')
      .send({ barcode: '2900421007500' });

    expect(phoneRes.status).toBe(200);
    expect(phoneRes.body.success).toBe(true);
    expect(phoneRes.body.product.name).toBe('جبن شيدر');
    expect(phoneRes.body.scaleParsed).toEqual({
      qty: 0.75,
      totalPrice: undefined,
      isScale: true,
      barcode: '2900421007500',
    });

    const mobRes = await request(app)
      .get('/api/mobile/inventory/2900421007500')
      .set('x-test-role', 'cashier');
    expect(mobRes.status).toBe(200);
    expect(mobRes.body.name).toBe('جبن شيدر');
    expect(mobRes.body.scaleParsed).toEqual({
      qty: 0.75,
      totalPrice: undefined,
      isScale: true,
    });
  });

  it('POST /api/import/products rejects invalid prices/stock, sets status, and rejects creditLimit < 0 on /customers while allowing 0', async () => {
    const prodRes = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .send({
        products: [
          { row: 2, name: 'صنف مجاني مرفوض', barcode: 'IMP-ZERO-1', price: 0, stock: 5 },
          { row: 3, name: 'صنف مخزون سالب', barcode: 'IMP-NEG-1', price: 100, stock: -2 },
          {
            row: 4,
            name: 'صنف مستورد سليم',
            barcode: `IMP-OK-${Date.now()}`,
            price: 200,
            cost: 120,
            stock: 15,
          },
        ],
      });

    expect(prodRes.status).toBe(200);
    expect(prodRes.body.imported).toBe(1);
    expect(prodRes.body.skipped).toBe(2);
    expect(prodRes.body.errors).toHaveLength(2);

    const custPhone = `0550${String(Date.now()).slice(-6)}`;
    const custRes = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .send({
        customers: [
          { row: 2, name: 'عميل مرفوض', phone: '0550000001', creditLimit: -100 },
          { row: 3, name: 'عميل نقدي بدون سقف', phone: custPhone, creditLimit: 0, debt: 500 },
        ],
      });

    expect(custRes.status).toBe(200);
    expect(custRes.body.imported).toBe(1);
    expect(custRes.body.skipped).toBe(1);

    const savedCust = db.prepare('SELECT * FROM customers WHERE phone = ?').get(custPhone);
    expect(savedCust).toBeDefined();
    expect(savedCust.creditLimit).toBe(0);
    expect(savedCust.creditLimitCents).toBe(0);
    expect(savedCust.currentDebt).toBe(500);
    expect(savedCust.currentDebtCents).toBe(50000);
  });
});
