import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.join(__dirname, '..', 'db.js');

describe('Whole Dinar DB Checks', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = path.join(
      __dirname,
      'temp_db_' + Date.now() + '_' + Math.floor(Math.random() * 10000)
    );
    fs.mkdirSync(tempDir, { recursive: true });
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('A) ensureWholeDinarChecks creates correct table structure for new databases', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      const docSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'").get().sql;
      const ledgerSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ledger'").get().sql;
      console.log('---JSON_START---' + JSON.stringify({ docSql, ledgerSql }) + '---JSON_END---');
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(res.stderr || res.stdout);

    const match = res.stdout.match(/---JSON_START---(.*?)---JSON_END---/);
    if (!match) throw new Error('Could not parse JSON output: ' + res.stdout);
    const out = JSON.parse(match[1]);

    expect(out.docSql).toMatch(
      /amount REAL CHECK \(amount IS NULL OR amount = CAST\(amount AS INTEGER\)\)/i
    );
    expect(out.ledgerSql).toMatch(
      /debit REAL DEFAULT 0 CHECK \(debit IS NULL OR debit = CAST\(debit AS INTEGER\)\)/i
    );
    expect(out.ledgerSql).toMatch(
      /credit REAL DEFAULT 0 CHECK \(credit IS NULL OR credit = CAST\(credit AS INTEGER\)\)/i
    );
  });

  it('B) INSERT documents amount=33.3 -> throws (SQLITE_CONSTRAINT / CHECK)', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      try {
        db.prepare("INSERT INTO documents (id, amount) VALUES ('doc1', 33.3)").run();
        console.log('SUCCESS');
      } catch (e) {
        console.error(e.code + ': ' + e.message);
        process.exit(1);
      }
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('CHECK');
    expect(res.stderr).toContain('SQLITE_CONSTRAINT');
  });

  it('C) INSERT documents amount=34 -> succeeds', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      db.prepare("INSERT INTO documents (id, amount) VALUES ('doc2', 34)").run();
      console.log('SUCCESS');
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('SUCCESS');
  });

  it('D) INSERT ledger debit=33.3 credit=0 -> throws', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('led1', 33.3, 0)").run();
        console.log('SUCCESS');
      } catch (e) {
        console.error(e.code + ': ' + e.message);
        process.exit(1);
      }
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('CHECK');
  });

  it('E) INSERT ledger debit=34 credit=34 -> succeeds', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('led2', 34, 34)").run();
      console.log('SUCCESS');
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('SUCCESS');
  });

  it('F) INSERT documents amount=NULL -> allowed', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db } = require(${JSON.stringify(DB_PATH)});
      db.prepare("INSERT INTO documents (id, amount) VALUES ('doc3', NULL)").run();
      console.log('SUCCESS');
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('SUCCESS');
  });

  it('G) ensure is idempotent (load/ensure twice, no throw)', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const { db, ensureWholeDinarChecks } = require(${JSON.stringify(DB_PATH)});
      // Second run should be a no-op
      ensureWholeDinarChecks();
      console.log('SUCCESS');
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('SUCCESS');
  });

  it('Rebuilds legacy table missing CHECK constraints', () => {
    const code = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      const path = require('path');
      const bs3Path = require.resolve('better-sqlite3', { paths: [path.dirname(${JSON.stringify(DB_PATH)})] });
      const Database = require(bs3Path);
      const db = new Database(path.join(process.env.DATABASE_DIR, 'database.sqlite'));
      
      db.exec(\`
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL,
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}'
        );
        INSERT INTO documents (id, amount) VALUES ('doc1', 33.3);
      \`);
      db.close();

      // Now load db.js which should trigger a rebuild
      try {
        require(${JSON.stringify(DB_PATH)});
        console.log('SUCCESS');
      } catch (e) {
        console.error(e.message);
        process.exit(1);
      }
    `;
    const res = spawnSync('node', ['-e', code], { encoding: 'utf-8', cwd: process.cwd() });

    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('CHECK constraint failed');
  });
});
