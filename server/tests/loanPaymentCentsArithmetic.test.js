const path = require('path');
const Database = require('better-sqlite3');
const { runMigrations } = require('../migrate');
const { toCents } = require('../money');

/**
 * MONEY-FLOAT-EQ-01 regression: loan payment arithmetic must use integer cents
 * as the source of truth. The legacy float column is derived from cents.
 * Status comparison (paid vs. active) must use cents, never floats.
 */
describe('Loan payment cents-first arithmetic (MONEY-FLOAT-EQ-01)', () => {
  let db;

  beforeAll(() => {
    const dbDir = process.env.DATABASE_DIR || path.join(__dirname, '..');
    require('fs').mkdirSync(dbDir, { recursive: true });
    db = new Database(':memory:');
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });
  });

  afterAll(() => {
    db.close();
  });

  // Seed a loan once
  beforeAll(() => {
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-cents-01', 'Test Employee', '2026-08-12', 10000, 1000000, 0, 0, 'active', '');
  });

  it('accumulates paidAmountCents correctly after a single payment', () => {
    const paymentCents = toCents(3000);
    db.prepare(
      `UPDATE loans SET
        paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
        paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
       WHERE id = ?`
    ).run(paymentCents, paymentCents, 'loan-cents-01');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-cents-01');
    expect(loan.paidAmountCents).toBe(300000);
    expect(loan.paidAmount).toBe(3000);
    expect(loan.status).toBe('active');
  });

  it('marks loan as paid when paidAmountCents >= totalAmountCents', () => {
    // Pay the remaining 7000
    const paymentCents = toCents(7000);
    db.prepare(
      `UPDATE loans SET
        paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
        paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
       WHERE id = ?`
    ).run(paymentCents, paymentCents, 'loan-cents-01');

    // Status check must use cents
    db.prepare(
      `UPDATE loans SET status = 'paid'
       WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)`
    ).run('loan-cents-01');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-cents-01');
    expect(loan.paidAmountCents).toBe(1000000);
    expect(loan.paidAmount).toBe(10000);
    expect(loan.status).toBe('paid');
  });

  it('does NOT mark loan as paid when comparing floats would erroneously match', () => {
    // Create a loan where many small float additions would cause drift
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-float-drift', 'Drift Test', '2026-08-12', 300, 30000, 0, 0, 'active', '');

    // Simulate 3 payments of 99 each (total 297, NOT enough for 300)
    for (let i = 0; i < 3; i++) {
      const paymentCents = toCents(99);
      db.prepare(
        `UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
         WHERE id = ?`
      ).run(paymentCents, paymentCents, 'loan-float-drift');
    }

    // This should NOT mark as paid (297 < 300)
    db.prepare(
      `UPDATE loans SET status = 'paid'
       WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)`
    ).run('loan-float-drift');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-float-drift');
    expect(loan.paidAmountCents).toBe(29700);
    expect(loan.status).toBe('active'); // NOT paid
  });

  it('idempotency: INSERT OR IGNORE prevents double-counting payments', () => {
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-idem-01', 'Idem Test', '2026-08-12', 500, 50000, 0, 0, 'active', '');

    const paymentId = 'pay-idem-01';
    const paymentCents = toCents(500);

    // First insert — should succeed
    const r1 = db
      .prepare(
        `INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, amountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(paymentId, 'loan-idem-01', '2026-08-12', 500, paymentCents, '');
    expect(r1.changes).toBe(1);

    if (r1.changes > 0) {
      db.prepare(
        `UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
         WHERE id = ?`
      ).run(paymentCents, paymentCents, 'loan-idem-01');
    }

    // Second insert with SAME id — should be ignored
    const r2 = db
      .prepare(
        `INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, amountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(paymentId, 'loan-idem-01', '2026-08-12', 500, paymentCents, '');
    expect(r2.changes).toBe(0);

    // Balance should be 500, not 1000
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-idem-01');
    expect(loan.paidAmountCents).toBe(50000);
  });
});
