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

    const testServerModule = require(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'index.js'
      )
    );
    testServer = testServerModule.server;
    const dbModule = require(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'db.js'
      )
    );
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

    const admin = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.token_version, r.name AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'admin' LIMIT 1`
      )
      .get();
    token = jwt.sign(
      {
        id: admin.id,
        uid: admin.id,
        username: admin.username || admin.full_name,
        role: admin.role,
        tokenVersion: admin.token_version,
      },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-sale-1', 'sale', '2026-05-15 12:00:00', 100, '{corrupt')"
    ).run();
    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-return-1', 'return', '2026-05-15 12:00:00', 100, '{corrupt')"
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
      const resSummary = await fetch(
        `${baseUrl}/api/reports/summary?from=2026-05-15&to=2026-05-15`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const summary = await resSummary.json();
      expect(resSummary.status).toBe(200);
      expect(summary.corruptedDataCount).toBeGreaterThan(0);

      const resTop = await fetch(
        `${baseUrl}/api/reports/top-products?from=2026-05-15&to=2026-05-15`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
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
  it('covers missing or duplicate idempotency keys in treasuryRoutes', async () => {
    // Missing idempotency key
    const resNoIdem = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        id: 'test-asset-idem-missing',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resNoIdem.status).toBe(400);

    // Duplicate idempotency key
    const resFirst = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-dup',
        id: 'test-asset-idem-dup',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resFirst.status).toBe(200);

    const resSecond = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-dup',
        id: 'test-asset-idem-dup',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resSecond.status).toBe(200);
    const dupBody = await resSecond.json();
    expect(dupBody.duplicate).toBe(true);
  });

  it('covers validation failures in treasuryRoutes', async () => {
    // Non-whole dinars
    const resNonWhole = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-nw',
        id: 'test-exp-nw',
        category: 'cat',
        amount: 100.5,
      }),
    });
    expect(resNonWhole.status).toBe(400);

    // Unbalanced ledger entries
    const resUnbalanced = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-unbal',
        id: 'test-exp-unbal',
        category: 'cat',
        amount: 100,
        entries: [
          { debit: 100, credit: 0 },
          { debit: 0, credit: 50 }, // unbalanced, sum is not 0
        ],
      }),
    });
    expect(resUnbalanced.status).toBe(400);

    // Ledger sum mismatch with doc
    const resMismatch = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-mismatch',
        id: 'test-exp-mismatch',
        category: 'cat',
        amount: 100, // domain amount
        entries: [
          { debit: 50, credit: 0 },
          { debit: 0, credit: 50 },
        ], // balanced but sum (50) !== domain amount (100)
      }),
    });
    expect(resMismatch.status).toBe(400);

    // Document amount mismatch with domain amount
    const resDocMismatch = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-doc-mismatch',
        id: 'test-exp-doc-mismatch',
        category: 'cat',
        amount: 100, // domain amount
        newDoc: { amount: 80 }, // doc amount != domain amount
      }),
    });
    expect(resDocMismatch.status).toBe(400);
  });

  it('covers GET and DELETE for treasury endpoints', async () => {
    // Assets
    const resAssets = await fetch(`${baseUrl}/api/assets`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resAssets.status).toBe(200);

    const resDelAsset = await fetch(`${baseUrl}/api/assets/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelAsset.status).toBe(404);

    // Expenses
    const resExpenses = await fetch(`${baseUrl}/api/expenses`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resExpenses.status).toBe(200);

    const resDelExp = await fetch(`${baseUrl}/api/expenses/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelExp.status).toBe(404);

    // Expense Templates
    const resTpl = await fetch(`${baseUrl}/api/expense-templates`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resTpl.status).toBe(200);

    const resDelTpl = await fetch(`${baseUrl}/api/expense-templates/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelTpl.status).toBe(404);

    // Loans
    const resLoans = await fetch(`${baseUrl}/api/loans`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resLoans.status).toBe(200);

    const resDelLoan = await fetch(`${baseUrl}/api/loans/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelLoan.status).toBe(404);

    // PUT Assets
    const resPutAsset = await fetch(`${baseUrl}/api/assets/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Updated' }),
    });
    expect(resPutAsset.status).toBe(404);

    // PUT Expenses
    const resPutExp = await fetch(`${baseUrl}/api/expenses/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount: 100 }),
    });
    expect(resPutExp.status).toBe(404);

    // PUT Expense Templates
    const resPutTpl = await fetch(`${baseUrl}/api/expense-templates/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Updated' }),
    });
    expect(resPutTpl.status).toBe(404);

    // PUT Loans
    const resPutLoan = await fetch(`${baseUrl}/api/loans/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount: 100 }),
    });
    expect(resPutLoan.status).toBe(404);
  });

  it('covers full lifecycle for assets, expenses, templates, and loans', async () => {
    // 1. Assets
    const assetId = `asset-lifecycle-${Date.now()}`;
    const assetPost = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-asset-${Date.now()}`,
        id: assetId,
        name: 'Lifecycle Asset',
        category: 'Equipment',
        purchaseValue: 1000,
        salvageValue: 100,
        accumulatedDepreciation: 0,
        usefulLifeMonths: 12,
        status: 'active',
      }),
    });
    expect(assetPost.status).toBe(200);

    const assetPut = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-asset-upd-${Date.now()}`,
        id: assetId,
        name: 'Updated Asset',
        category: 'Equipment',
        purchaseValue: 1000,
        salvageValue: 200,
        accumulatedDepreciation: 0,
        usefulLifeMonths: 12,
        status: 'disposed',
      }),
    });
    expect(assetPut.status).toBe(200);

    // 2. Expenses
    const expId = `exp-lifecycle-${Date.now()}`;
    const expPost = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-exp-${Date.now()}`,
        id: expId,
        category: 'Office',
        amount: 50,
      }),
    });
    expect(expPost.status).toBe(200);

    const expPut = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-exp-upd-${Date.now()}`,
        id: expId,
        category: 'Office',
        amount: 75,
      }),
    });
    expect(expPut.status).toBe(200);

    // 3. Loans
    const loanId = `loan-lifecycle-${Date.now()}`;
    const loanPost = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-${Date.now()}`,
        id: loanId,
        type: 'given',
        employeeName: 'John Doe',
        amount: 500,
        totalAmount: 500,
        interestRate: 0,
        paidAmount: 0,
        status: 'active',
        issueDate: new Date().toISOString(),
      }),
    });
    expect(loanPost.status).toBe(200);

    const loanPut = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-upd-${Date.now()}`,
        id: loanId,
        type: 'given',
        employeeName: 'John Doe',
        totalAmount: 500,
        paidAmount: 100,
        status: 'settled',
        issueDate: new Date().toISOString(),
      }),
    });
    expect(loanPut.status).toBe(200);

    const loanPay = await fetch(`${baseUrl}/api/loans/${loanId}/payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-pay-${Date.now()}`,
        payment: { id: `pay-${Date.now()}`, amount: 50, date: new Date().toISOString() },
      }),
    });
    expect(loanPay.status).toBe(200);

    // 4. Expense Templates
    const tplId = `tpl-lifecycle-${Date.now()}`;
    const tplPost = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-tpl-${Date.now()}`,
        id: tplId,
        name: 'Monthly Rent',
        category: 'Rent',
        amount: 1000,
        frequency: 'monthly',
      }),
    });
    expect(tplPost.status).toBe(200);

    const tplPut = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-tpl-upd-${Date.now()}`,
        id: tplId,
        name: 'Monthly Rent',
        category: 'Rent',
        amount: 1200,
        frequency: 'monthly',
      }),
    });
    expect(tplPut.status).toBe(200);
  });
});
