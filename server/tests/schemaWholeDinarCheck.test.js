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
      const { db } = require(require('path').join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      try {
        db.prepare("INSERT INTO documents (id, amount) VALUES ('doc1', 33.3)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) {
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
      const { db } = require(require('path').join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l1', 0.5, 0)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) process.exit(2);
      }
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l2', 0, 19.67)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) process.exit(2);
      }
      db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l3', 1200, 1200)").run();
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T3: schema migrations correctly apply CHECK constraints', () => {
    const code = `
      const { db } = require(require('path').join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      
      const docSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'").get().sql;
      if (!docSql.includes('CAST(')) process.exit(1);
      
      const ledgerSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ledger'").get().sql;
      if (!ledgerSql.includes('CAST(')) process.exit(2);
      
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

  it('T4: CHECK constraints prevent updating amount to a decimal', () => {
    const code = `
      const { db } = require(require('path').join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      db.prepare("INSERT INTO documents (id, amount) VALUES ('d1', 100)").run();
      try {
        db.prepare("UPDATE documents SET amount = 66.66 WHERE id = 'd1'").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) {
          console.error(err);
          process.exit(2);
        }
      }
    `;

    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });
});
