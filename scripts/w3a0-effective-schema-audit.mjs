#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(process.argv[2] || process.cwd());
const serverEntry = path.join(root, "server", "index.js");
const migratePath = path.join(root, "server", "migrate.js");
const migrationsDir = path.join(root, "server", "migrations");

const tempDirectoryA = fs.mkdtempSync(path.join(os.tmpdir(), "superpos-w3a0-audit-a-"));
const tempDirectoryB = fs.mkdtempSync(path.join(os.tmpdir(), "superpos-w3a0-audit-b-"));
const tempDirectoryB_migrations = path.join(tempDirectoryB, "migrations");
fs.mkdirSync(tempDirectoryB_migrations);
fs.copyFileSync(path.join(migrationsDir, "0001_baseline.sql"), path.join(tempDirectoryB_migrations, "0001_baseline.sql"));

const require = createRequire(import.meta.url);
const Database = require(path.join(root, "server", "node_modules", "better-sqlite3"));
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const bootMessages = [];

function formatMessage(values) {
  return values.map(v => (typeof v === "string" ? v : JSON.stringify(v))).join(" ");
}
function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function removeTemporaryDirectory(dir) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return !fs.existsSync(dir);
    } catch (error) { lastError = error; }
  }
  return false;
}

function normalizeSql(sql) {
  if (!sql) return sql;
  return sql.replace(/\s+/g, ' ').trim();
}

function auditDatabase(database) {
  const objects = database.prepare(`
    SELECT type, name, tbl_name AS tableName, sql
    FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%'
      AND type IN ('table', 'index', 'trigger', 'view')
    ORDER BY type, name
  `).all().map(row => ({
    type: row.type, name: row.name, tableName: row.tableName, sql: normalizeSql(row.sql)
  }));

  const tables = objects.filter(o => o.type === 'table').map(o => o.name).sort().map(tableName => {
    const quotedTable = quoteIdentifier(tableName);
    const columns = database.prepare(`PRAGMA table_xinfo(${quotedTable})`).all().map(c => ({
      position: c.cid, name: c.name, type: c.type, notNull: Boolean(c.notnull),
      defaultValue: c.dflt_value, primaryKeyPosition: c.pk, hidden: c.hidden
    }));
    const foreignKeys = database.prepare(`PRAGMA foreign_key_list(${quotedTable})`).all().map(fk => ({
      id: fk.id, sequence: fk.seq, referencedTable: fk.table, from: fk.from, to: fk.to,
      onUpdate: fk.on_update, onDelete: fk.on_delete, match: fk.match
    }));
    const indexes = database.prepare(`PRAGMA index_list(${quotedTable})`).all().map(idx => {
      const xinfo = database.prepare(`PRAGMA index_xinfo(${quoteIdentifier(idx.name)})`).all().map(x => ({
        seqno: x.seqno, cid: x.cid, name: x.name, desc: x.desc, coll: x.coll, key: x.key
      }));
      return { name: idx.name, unique: Boolean(idx.unique), origin: idx.origin, partial: Boolean(idx.partial), xinfo };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { name: tableName, columns, foreignKeys, indexes };
  });

  const migrations = tables.some(t => t.name === '_migrations')
    ? database.prepare('SELECT id, name FROM _migrations ORDER BY id').all()
    : [];

  const objectCounts = Object.fromEntries(['table', 'index', 'trigger', 'view'].map(type => [
    type, objects.filter(o => o.type === type).length
  ]));

  const moneyCentsColumns = tables.flatMap(t => t.columns.filter(c => c.name.endsWith('Cents')).map(c => ({ table: t.name, column: c.name, type: c.type }))).sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column));
  const realColumns = tables.flatMap(t => t.columns.filter(c => c.type.toUpperCase() === 'REAL').map(c => ({ table: t.name, column: c.name }))).sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column));
  const moneyTriggerNames = objects.filter(o => o.type === 'trigger' && o.name.startsWith('trg_money_cents_')).map(o => o.name).sort();

  const pragmas = {
    integrityCheck: database.pragma('integrity_check', { simple: true }),
    foreignKeyViolations: database.pragma('foreign_key_check').length,
    userVersion: database.pragma('user_version', { simple: true }),
  };

  return { objects, tables, migrations, objectCounts, moneyCentsColumns, realColumns, moneyTriggerNames, pragmas };
}

function getRowCounts(db) {
  const counts = {};
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).all();
  for (const t of tables) counts[t.name] = db.prepare(`SELECT COUNT(*) as c FROM ${quoteIdentifier(t.name)}`).get().c;
  return counts;
}

let result;
let failure;
let dbA;
let dbB;

try {
  // A. MIGRATION DATABASE
  const { runMigrations } = require(migratePath);
  dbA = new Database(path.join(tempDirectoryA, 'database.sqlite'));
  runMigrations(dbA, migrationsDir);
  const auditA = auditDatabase(dbA);
  if (auditA.pragmas.userVersion !== 2) throw new Error('A.userVersion !== 2');

  // B. LEGACY DATABASE (Phase 1)
  process.env.DATABASE_DIR = tempDirectoryB;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'w3a0-effective-schema-audit-secret';
  const originalMigrationsDir = process.env.MIGRATIONS_DIR;
  process.env.MIGRATIONS_DIR = tempDirectoryB_migrations; // Only 0001

  console.log = (...values) => bootMessages.push({ level: 'log', text: formatMessage(values) });
  console.error = (...values) => bootMessages.push({ level: 'error', text: formatMessage(values) });

  const { db: loadedDb } = require(serverEntry);
  dbB = loadedDb;

  // 12. Audit B before applying 0002.
  const auditB_pre = auditDatabase(dbB);

  // 13. Insert sentinel & record row counts
  dbB.exec(`INSERT INTO settings (key, value) VALUES ('w3a0_audit_sentinel', '{"proof": "immutable"}')`);
  const rowCounts_pre = getRowCounts(dbB);

  // 14. Apply REAL migrations directory to B
  process.env.MIGRATIONS_DIR = migrationsDir;
  runMigrations(dbB, migrationsDir);

  const auditB_post = auditDatabase(dbB);
  const rowCounts_post = getRowCounts(dbB);

  const sentinel = dbB.prepare(`SELECT value FROM settings WHERE key='w3a0_audit_sentinel'`).get();

  const legacyUpgrade = {
    dataPreserved: true,
    sentinelPreserved: sentinel && sentinel.value === '{"proof": "immutable"}',
    secondRunNoOp: false
  };

  for (const t of Object.keys(rowCounts_pre)) {
    if (t === '_migrations') continue;
    if (rowCounts_pre[t] !== rowCounts_post[t]) {
      legacyUpgrade.dataPreserved = false;
      break;
    }
  }

  if (auditB_post.pragmas.integrityCheck !== 'ok') legacyUpgrade.dataPreserved = false;
  if (auditB_post.pragmas.foreignKeyViolations !== 0) legacyUpgrade.dataPreserved = false;

  // 15. Run migrations on B a second time
  const preSecondRunVersion = dbB.pragma('user_version', { simple: true });
  runMigrations(dbB, migrationsDir);
  const postSecondRunVersion = dbB.pragma('user_version', { simple: true });
  legacyUpgrade.secondRunNoOp = preSecondRunVersion === postSecondRunVersion;

  // 16. Compare A against independently built legacy schema B
  const ignoreFilter = (o) => o.name !== '_migrations' && o.name !== '_schema_baseline_marker' && o.tableName !== '_migrations' && o.tableName !== '_schema_baseline_marker';
  const aObjects = auditA.objects.filter(ignoreFilter);
  const bObjects = auditB_post.objects.filter(ignoreFilter);
  const aTables = auditA.tables.filter(ignoreFilter);
  const bTables = auditB_post.tables.filter(ignoreFilter);

  const filterForComparison = (obj) => JSON.parse(JSON.stringify(obj, (k, v) => (k === 'migrations' || k === 'applied_at') ? undefined : v));

  const strA = JSON.stringify(filterForComparison({ objects: aObjects, tables: aTables }));
  const strB = JSON.stringify(filterForComparison({ objects: bObjects, tables: bTables }));

  if (strA !== strB) {
    const jsonA = JSON.parse(strA);
    const jsonB = JSON.parse(strB);
    let firstDiff = null;

    // Find first diff objects
    for(let i=0; i<jsonA.objects.length; i++) {
        if(JSON.stringify(jsonA.objects[i]) !== JSON.stringify(jsonB.objects[i])) {
            firstDiff = { path: `objects[${i}] (${jsonA.objects[i].name})`, valA: jsonA.objects[i], valB: jsonB.objects[i] };
            break;
        }
    }
    if(!firstDiff) {
      for(let i=0; i<jsonA.tables.length; i++) {
          if(JSON.stringify(jsonA.tables[i]) !== JSON.stringify(jsonB.tables[i])) {
              firstDiff = { path: `tables[${i}] (${jsonA.tables[i].name})`, valA: jsonA.tables[i], valB: jsonB.tables[i] };
              break;
          }
      }
    }

    console.error(`Schema parity mismatch at: ${firstDiff ? firstDiff.path : 'unknown'}`);
    if(firstDiff) {
       console.error(`A: ${JSON.stringify(firstDiff.valA)}`);
       console.error(`B: ${JSON.stringify(firstDiff.valB)}`);
    }
    throw new Error('W3A0_SCHEMA_PARITY_FAILED');
  }

  // 18. Derive baselineKind
  let baselineKind = 'unknown';
  const hasMarker = auditB_post.tables.some(t => t.name === '_schema_baseline_marker');
  const has0002 = auditB_post.migrations.some(m => m.name === '0002_full_schema.sql');
  if (has0002) {
    baselineKind = 'full_schema_migration';
  } else if (hasMarker) {
    baselineKind = 'marker_plus_legacy_bootstrap';
  }

  result = {
    schemaVersion: 1,
    mode: 'structural_parity_audit',
    baselineKind,
    structuralParity: strA === strB,
    legacyUpgrade,
    userVersion: auditA.pragmas.userVersion,
    userVersionB: auditB_post.pragmas.userVersion,
    migrations: auditB_post.migrations,
    migrationsA: auditA.migrations,
    objectCounts: auditB_post.objectCounts,
    objects: auditB_post.objects,
    tables: auditB_post.tables,
    money: {
      centsColumns: auditB_post.moneyCentsColumns,
      moneyTriggerNames: auditB_post.moneyTriggerNames,
      realColumns: auditB_post.realColumns,
    },
    pragmas: auditB_post.pragmas,
    pragmasA: auditA.pragmas,
    bootMessageCount: bootMessages.length,
    cleanup: { temporaryDatabaseRemoved: false }
  };
} catch (error) {
  failure = error;
} finally {
  console.log = originalConsoleLog;
  console.error = originalConsoleError;
  try {
    if (dbA) dbA.close();
    if (dbB) dbB.close();
    const removedA = removeTemporaryDirectory(tempDirectoryA);
    const removedB = removeTemporaryDirectory(tempDirectoryB);
    if (result && result.cleanup) result.cleanup.temporaryDatabaseRemoved = removedA && removedB;
  } catch (cleanupError) {
    failure ||= cleanupError;
  }
}

if (failure) {
  process.stderr.write(`W3A0_EFFECTIVE_SCHEMA_AUDIT_FAILED: ${failure.message}\n${failure.stack}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
