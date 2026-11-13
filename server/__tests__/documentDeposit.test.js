const request = require('supertest');
const { app, db } = require('../index');
const jwt = require('jsonwebtoken');

describe('Documents Deposit Endpoint', () => {
  let adminToken;

  beforeAll(() => {
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
  });

  beforeEach(() => {
    db.prepare("DELETE FROM documents WHERE id LIKE 'DEP-TEST%'").run();
    db.prepare("DELETE FROM ledger WHERE documentRef LIKE 'DEP-TEST%'").run();
  });

  test('POST /api/documents/deposit accepts valid balanced deposit and records document + ledger', async () => {
    const docId = 'DEP-TEST-1';
    const payload = {
      idempotencyKey: docId,
      newDoc: {
        id: docId,
        type: 'cash_deposit',
        date: new Date().toISOString(),
        amount: 5000,
        amountCents: 500000,
        status: 'مكتملة',
        details: 'إيداع نقدي للبنك',
      },
      entries: [
        {
          id: `TX-${docId}-1`,
          date: new Date().toISOString(),
          account: 'bank',
          debit: 5000,
          debitCents: 500000,
          credit: 0,
          creditCents: 0,
          description: 'إيداع نقدي للبنك',
        },
        {
          id: `TX-${docId}-2`,
          date: new Date().toISOString(),
          account: 'cash',
          debit: 0,
          debitCents: 0,
          credit: 5000,
          creditCents: 500000,
          description: 'إيداع نقدي للبنك',
        },
      ],
    };

    const res = await request(app)
      .post('/api/documents/deposit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.documentId).toBe(docId);

    // Verify document in DB
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
    expect(doc).toBeDefined();
    expect(doc.type).toBe('cash_deposit');
    expect(doc.amountCents).toBe(500000);

    // Verify ledger entries in DB
    const entries = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docId);
    expect(entries).toHaveLength(2);
  });

  test('POST /api/documents/deposit rejects unbalanced ledger entries with 400', async () => {
    const docId = 'DEP-TEST-UNBALANCED';
    const payload = {
      idempotencyKey: docId,
      newDoc: {
        id: docId,
        type: 'cash_deposit',
        amount: 5000,
      },
      entries: [
        { id: '1', debit: 5000, credit: 0 },
        { id: '2', debit: 0, credit: 4000 }, // unbalanced!
      ],
    };

    const res = await request(app)
      .post('/api/documents/deposit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('Unbalanced');
  });

  test('POST /api/documents/deposit is idempotent', async () => {
    const docId = 'DEP-TEST-IDEM';
    const payload = {
      idempotencyKey: docId,
      newDoc: {
        id: docId,
        type: 'check_deposit',
        amount: 2000,
        amountCents: 200000,
      },
      entries: [
        { id: `TX-${docId}-1`, account: 'bank', debit: 2000, credit: 0 },
        { id: `TX-${docId}-2`, account: 'cash', debit: 0, credit: 2000 },
      ],
    };

    const res1 = await request(app)
      .post('/api/documents/deposit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    expect(res1.statusCode).toBe(200);

    const res2 = await request(app)
      .post('/api/documents/deposit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    expect(res2.statusCode).toBe(200);
    expect(res2.body.duplicate).toBe(true);
  });
});
