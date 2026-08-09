const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');

describe('Treasury and Report Branches Coverage', () => {
  let tmpDir;
  let testServer;
  let port;
  let baseUrl;
  let token;
  let db;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-branches-'));
    process.env.DATABASE_DIR = tmpDir;
    process.env.PORT = '0';
    process.env.JWT_SECRET = 'test-secret-must-be-very-long-to-pass-validation-24-chars-min';

    const testServerModule = require(path.join(process.cwd(), 'server', 'index.js'));
    testServer = testServerModule.server;
    const dbModule = require(path.join(process.cwd(), 'server', 'db.js'));
    db = dbModule.db;

    testServer.listen(0, '127.0.0.1');

    await new Promise(resolve => {
      if (testServer.listening) {
        port = testServer.address().port;
        baseUrl = `http://localhost:${port}`;
        resolve();
      } else {
        testServer.on('listening', () => {
          port = testServer.address().port;
          baseUrl = `http://localhost:${port}`;
          resolve();
        });
      }
    });

    const admin = db.prepare("SELECT * FROM app_users WHERE role = 'admin' LIMIT 1").get();
    token = jwt.sign(
      { id: admin.id, username: admin.username, role: admin.role },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-sale-1', 'sale', datetime('now'), 100, '{corrupt')"
    ).run();
    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-return-1', 'return', datetime('now'), 100, '{corrupt')"
    ).run();
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      // db.close() if possible
      if (db) db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore EPERM on Windows due to file locks
    }
  });

  it('covers corrupt JSON in reportRoutes', async () => {
    const originalError = console.error;
    console.error = () => {}; // Suppress to prevent the test harness from throwing on console.error
    try {
      const resSummary = await fetch(`${baseUrl}/api/reports/summary?period=today`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const summary = await resSummary.json();
      expect(resSummary.status).toBe(200);
      expect(summary.corruptedDataCount).toBeGreaterThan(0);

      const resTop = await fetch(`${baseUrl}/api/reports/top-products?period=today`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const top = await resTop.json();
      expect(resTop.status).toBe(200);
      expect(top.corruptedDataCount).toBeGreaterThan(0);
    } finally {
      console.error = originalError;
    }
  });

  it('covers undefined amounts in treasuryRoutes', async () => {
    const basePayload = { idempotencyKey: 'test-idem' };

    const resAsset = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-asset-1',
        name: 'Asset',
        category: 'cat',
        status: 'active',
        purchaseDate: '2026-08-01',
        purchaseValue: 0,
        salvageValue: 0,
        usefulLifeMonths: 12,
        accumulatedDepreciation: 0,
        lastDepreciationDate: '2026-08-01',
      }),
    });
    expect(resAsset.status).toBe(200);

    const resLoan = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-loan-1',
        employeeName: 'Emp',
        status: 'active',
        issueDate: '2026-08-01',
        totalAmount: 0,
        paidAmount: 0,
      }),
    });
    expect(resLoan.status).toBe(200);

    const resExp = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-exp-1',
        date: '2026-08-01',
        category: 'cat',
        amount: 0,
      }),
    });
    expect(resExp.status).toBe(200);

    const resExpTpl = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-tpl-1',
        name: 'template',
        isFixed: false,
        amount: 0,
      }),
    });
    expect(resExpTpl.status).toBe(200);
  });
});
