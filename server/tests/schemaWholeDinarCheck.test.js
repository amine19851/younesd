const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

function runScript(code, envDir) {
  const scriptPath = path.join(envDir, 'test_script.js');
  fs.writeFileSync(scriptPath, code);
  try {
    execFileSync(process.execPath, [scriptPath], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_DIR: envDir },
      encoding: 'utf8',
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message, stderr: err.stderr };
  }
}

describe('schemaWholeDinarCheck', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-whole-dinar-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('T1: New DB: INSERT documents.amount = 33.3 => throws SQLITE_CONSTRAINT_CHECK, amount = 33 => succeeds', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      try {
        db.prepare("INSERT INTO documents (id, amount) VALUES ('doc1', 33.3)").run();
        process.exit(1);
      } catch (err) {
        if (err.code !== 'SQLITE_CONSTRAINT_CHECK' && !err.message.includes('CHECK constraint failed')) {
          console.error(err);
          process.exit(2);
        }
      }
      db.prepare("INSERT INTO documents (id, amount) VALUES ('doc2', 33)").run();
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T2: New DB: ledger.debit = 0.5 => throws, credit = 19.67 => throws, debit=1200 credit=1200 => succeeds', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l1', 0.5, 0)").run();
        process.exit(1);
      } catch (err) {
        if (err.code !== 'SQLITE_CONSTRAINT_CHECK' && !err.message.includes('CHECK constraint failed')) process.exit(2);
      }
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l2', 0, 19.67)").run();
        process.exit(1);
      } catch (err) {
        if (err.code !== 'SQLITE_CONSTRAINT_CHECK' && !err.message.includes('CHECK constraint failed')) process.exit(2);
      }
      db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l3', 1200, 1200)").run();
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T3: Clean old DB: run ensureWholeDinarConstraints() => succeeds', () => {
    const Database = require('better-sqlite3');
    const dbPath = path.join(tmpDir, 'database.sqlite');
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        type TEXT,
        date TEXT,
        amount REAL,
        status TEXT,
        details TEXT,
        metadata TEXT DEFAULT '{}'
      );
      CREATE TABLE ledger (
        id TEXT PRIMARY KEY,
        date TEXT,
        account TEXT,
        debit REAL DEFAULT 0,
        credit REAL DEFAULT 0,
        description TEXT,
        documentRef TEXT
      );
    `);
    db.prepare("INSERT INTO documents (id, amount) VALUES ('d1', 100)").run();
    db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l1', 50, 50)").run();
    db.close();

    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      
      const docSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'").get().sql;
      if (!docSql.includes('CAST(')) process.exit(1);
      
      const ledgerSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ledger'").get().sql;
      if (!ledgerSql.includes('CAST(')) process.exit(2);
      
      const docCount = db.prepare("SELECT COUNT(*) as c FROM documents").get().c;
      const docSum = db.prepare("SELECT SUM(amount) as s FROM documents").get().s;
      if (docCount !== 1 || docSum !== 100) process.exit(3);
      
      const ledgerCount = db.prepare("SELECT COUNT(*) as c FROM ledger").get().c;
      const ledgerSumD = db.prepare("SELECT SUM(debit) as s FROM ledger").get().s;
      const ledgerSumC = db.prepare("SELECT SUM(credit) as s FROM ledger").get().s;
      if (ledgerCount !== 1 || ledgerSumD !== 50 || ledgerSumC !== 50) process.exit(4);

      const idx1 = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_docs_date'").get();
      if (!idx1) process.exit(5);
      
      const idx2 = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_ledger_ref'").get();
      if (!idx2) process.exit(6);
      
      const trgDocs = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='documents'").all();
      if (trgDocs.length === 0) process.exit(7);
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T4: Dirty old DB: row amount = 66.66 => ensureWholeDinarConstraints() throws, table untouched', () => {
    const Database = require('better-sqlite3');
    const dbPath = path.join(tmpDir, 'database.sqlite');
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        type TEXT,
        date TEXT,
        amount REAL,
        status TEXT,
        details TEXT,
        metadata TEXT DEFAULT '{}'
      );
      CREATE TABLE ledger (
        id TEXT PRIMARY KEY,
        date TEXT,
        account TEXT,
        debit REAL DEFAULT 0,
        credit REAL DEFAULT 0,
        description TEXT,
        documentRef TEXT
      );
    `);
    db.prepare("INSERT INTO documents (id, amount) VALUES ('d1', 66.66)").run();
    db.prepare("INSERT INTO documents (id, amount) VALUES ('d2', 100)").run();
    db.close();

    const code = `
      try {
        require(require('path').join(process.cwd(), 'server', 'db.js'));
        process.exit(1);
      } catch (err) {
        if (!err.message.includes('WHOLE_DINAR_BLOCKED')) {
          console.error(err);
          process.exit(2);
        }
      }
    `;

    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);

    const db2 = new Database(dbPath);
    const docSql = db2
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'")
      .get().sql;
    expect(docSql).not.toContain('CAST(');

    const docCount = db2.prepare('SELECT COUNT(*) as c FROM documents').get().c;
    const docSum = db2.prepare('SELECT SUM(amount) as s FROM documents').get().s;
    expect(docCount).toBe(2);
    expect(Math.abs(docSum - 166.66)).toBeLessThan(0.001);
    db2.close();
  });
});
