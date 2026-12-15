const Database = require('better-sqlite3');
const request = require('supertest');
const { app } = require('../index');
const {
  assertSealedLedgerReady,
  hasSealedLedger,
  hasMoneySchema,
} = require('../services/auditLog.service');
const { applySealedLedgerSchema } = require('./helpers/sealedLedgerSchema');

function moneyDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      total_cents INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

const silentLogger = { warn: () => {} };

describe('P1-5 sealed ledger boot guard', () => {
  it('refuses to boot in production when money tables exist but audit_log does not', () => {
    const db = moneyDb();
    expect(hasMoneySchema(db)).toBe(true);
    expect(hasSealedLedger(db)).toBe(false);

    let caught = null;
    try {
      assertSealedLedgerReady(db, { env: 'production', logger: silentLogger });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught.code).toBe('SEALED_LEDGER_MISSING');
    expect(caught.message).toContain('0050_audit_log.sql');
    db.close();
  });

  it('boots in production when the sealed ledger table is present', () => {
    const db = moneyDb();
    applySealedLedgerSchema(db);

    const result = assertSealedLedgerReady(db, { env: 'production', logger: silentLogger });

    expect(result).toEqual({ ready: true, ledgerTable: true, moneySchema: true, skipped: null });
    db.close();
  });

  it('only warns outside production so existing dev databases keep working', () => {
    const db = moneyDb();
    const warnings = [];

    const result = assertSealedLedgerReady(db, {
      env: 'development',
      logger: { warn: message => warnings.push(message) },
    });

    expect(result).toEqual({ ready: false, ledgerTable: false, moneySchema: true, skipped: null });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('audit_log');
    db.close();
  });

  it('stays silent on a bare schema with no money tables (unit-test fixtures)', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT)');
    const warnings = [];

    const result = assertSealedLedgerReady(db, {
      env: 'production',
      logger: { warn: message => warnings.push(message) },
    });

    expect(result).toEqual({
      ready: true,
      ledgerTable: false,
      moneySchema: false,
      skipped: 'no money tables',
    });
    expect(warnings).toHaveLength(0);
    db.close();
  });

  it('reports the ledger flag the health endpoint exposes', () => {
    const db = moneyDb();
    expect(hasSealedLedger(db)).toBe(false);
    applySealedLedgerSchema(db);
    expect(hasSealedLedger(db)).toBe(true);
    db.close();
  });

  it('exposes the ledger state on the public health endpoint for monitoring', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ledger).toBe('ok');
  });
});
