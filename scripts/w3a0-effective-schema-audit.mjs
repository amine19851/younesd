#!/usr/bin/env node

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
    ? database.prepare('SELECT id, name, sha256, applied_at FROM _migrations ORDER BY id').all()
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

function deepEqualAndDiff(a, b, pathStr = 'root') {
  if (a === b) return null;
  if (typeof a !== typeof b) return { path: pathStr, valA: a, valB: b };
  if (a === null || b === null) return { path: pathStr, valA: a, valB: b };
  if (typeof a !== 'object') return { path: pathStr, valA: a, valB: b };

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return { path: pathStr + '.length', valA: a.length, valB: b.length };
    for (let i = 0; i < a.length; i++) {
      const diff = deepEqualAndDiff(a[i], b[i], `${pathStr}[${i}]`);
      if (diff) return diff;
    }
    return null;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return { path: pathStr, valA: a, valB: b };

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    const diffKeys = keysA.filter(k => !keysB.includes(k)).concat(keysB.filter(k => !keysA.includes(k)));
    return { path: `${pathStr}.keys`, valA: keysA, valB: keysB, diff: diffKeys };
  }

  for (const key of keysA) {
    const diff = deepEqualAndDiff(a[key], b[key], `${pathStr}.${key}`);
    if (diff) return diff;
  }
  return null;
}

function checkDiff(a, b, pathStr, ignoreFilter) {
  const filteredA = a.filter(ignoreFilter);
  const filteredB = b.filter(ignoreFilter);
  return deepEqualAndDiff(filteredA, filteredB, pathStr);
}

let result;
let failure;
let dbA;
let dbB;

try {
  // A. MIGRATION DATABASE
  const migrateModule = require(migratePath);
  const originalRunMigrations = migrateModule.runMigrations;
  
  dbA = new Database(path.join(tempDirectoryA, 'database.sqlite'));
  originalRunMigrations(dbA, { migrationsDir });
  const auditA = auditDatabase(dbA);
  if (auditA.pragmas.userVersion !== 2) throw new Error('A.userVersion !== 2');

  // B. LEGACY DATABASE (Phase 1)
  process.env.DATABASE_DIR = tempDirectoryB;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'w3a0-effective-schema-audit-secret';
  
  // Wrap runMigrations to force it to use tempDirectoryB_migrations
  let wasTestInjectionUsed = false;
  migrateModule.runMigrations = (db, opts) => {
    // Note: The mutation proof disables this injection to verify failure.
    // If we're instructed to skip injection (by an env var for example), we bypass this wrapper.
    if (process.env.W3A0_SKIP_RUNNER_INJECTION === 'true') {
      return originalRunMigrations(db, opts);
    }
    wasTestInjectionUsed = true;
    return originalRunMigrations(db, { migrationsDir: tempDirectoryB_migrations });
  };

  console.log = (...values) => bootMessages.push({ level: 'log', text: formatMessage(values) });
  console.error = (...values) => bootMessages.push({ level: 'error', text: formatMessage(values) });

  let loadedDb;
  try {
    const serverIndex = require(serverEntry);
    loadedDb = serverIndex.db;
  } finally {
    // Restore runMigrations immediately after boot
    migrateModule.runMigrations = originalRunMigrations;
  }
  
  dbB = loadedDb;

  // 12. Audit B before applying 0002.
  const auditB_pre = auditDatabase(dbB);
  
  // 13. Fail closed before applying 0002 unless B-pre proves independent legacy baseline
  if (
    auditB_pre.pragmas.userVersion !== 1 ||
    auditB_pre.migrations.length !== 1 ||
    auditB_pre.migrations[0].name !== '0001_baseline.sql' ||
    auditB_pre.migrations.some(m => m.name === '0002_full_schema.sql') ||
    !auditB_pre.tables.some(t => t.name === '_schema_baseline_marker') ||
    !wasTestInjectionUsed
  ) {
    throw new Error(`W3A0_LEGACY_BASELINE_NOT_INDEPENDENT: B-pre state is incorrect (userVersion=${auditB_pre.pragmas.userVersion}, migrations=${auditB_pre.migrations.length}, injected=${wasTestInjectionUsed})`);
  }

  // 14. Compare migration database A against B-pre
  const ignoreFilter = (o) => o.name !== '_migrations' && o.name !== '_schema_baseline_marker' && o.tableName !== '_migrations' && o.tableName !== '_schema_baseline_marker';
  const diffPreObjects = checkDiff(auditA.objects, auditB_pre.objects, 'objects', ignoreFilter);
  const diffPreTables = checkDiff(auditA.tables, auditB_pre.tables, 'tables', ignoreFilter);
  
  if (diffPreObjects || diffPreTables) {
    const diff = diffPreObjects || diffPreTables;
    console.error(`Schema parity mismatch at: ${diff.path}`);
    console.error(`A: ${JSON.stringify(diff.valA)}`);
    console.error(`B: ${JSON.stringify(diff.valB)}`);
    throw new Error('W3A0_SCHEMA_PARITY_FAILED');
  }

  // 15. Insert sentinel & record row counts
  dbB.exec(`INSERT INTO settings (key, value) VALUES ('w3a0_audit_sentinel', '{"proof": "immutable"}')`);
  const rowCounts_pre = getRowCounts(dbB);

  // 16. Apply REAL migrations directory to B
  originalRunMigrations(dbB, { migrationsDir });

  const auditB_post = auditDatabase(dbB);
  const rowCounts_post = getRowCounts(dbB);

  const sentinel = dbB.prepare(`SELECT value FROM settings WHERE key='w3a0_audit_sentinel'`).get();

  // Prove B-post:
  if (
    auditB_post.pragmas.userVersion !== 2 ||
    auditB_post.migrations.length !== 2 ||
    auditB_post.migrations[0].name !== '0001_baseline.sql' ||
    auditB_post.migrations[1].name !== '0002_full_schema.sql' ||
    !sentinel || sentinel.value !== '{"proof": "immutable"}' ||
    auditB_post.pragmas.integrityCheck !== 'ok' ||
    auditB_post.pragmas.foreignKeyViolations !== 0
  ) {
    throw new Error('B-post state is incorrect');
  }

  const filteredRowCounts_pre = Object.fromEntries(
    Object.entries(rowCounts_pre).filter(([t]) => t !== '_migrations' && t !== '_schema_baseline_marker')
  );
  const filteredRowCounts_post = Object.fromEntries(
    Object.entries(rowCounts_post).filter(([t]) => t !== '_migrations' && t !== '_schema_baseline_marker')
  );
  const diffRowCounts = deepEqualAndDiff(filteredRowCounts_pre, filteredRowCounts_post, 'rowCounts');
  if (diffRowCounts) {
    console.error(`Row count mismatch at: ${diffRowCounts.path}`);
    console.error(`Pre: ${JSON.stringify(diffRowCounts.valA)}`);
    console.error(`Post: ${JSON.stringify(diffRowCounts.valB)}`);
    throw new Error('W3A0_ROW_COUNT_MUTATED');
  }

  const diffPostObjects = checkDiff(auditB_pre.objects, auditB_post.objects, 'objects', ignoreFilter);
  const diffPostTables = checkDiff(auditB_pre.tables, auditB_post.tables, 'tables', ignoreFilter);
  if (diffPostObjects || diffPostTables) {
    const diff = diffPostObjects || diffPostTables;
    console.error(`Schema post-mutation mismatch at: ${diff.path}`);
    console.error(`Pre: ${JSON.stringify(diff.valA)}`);
    console.error(`Post: ${JSON.stringify(diff.valB)}`);
    throw new Error('W3A0_SCHEMA_PROJECTION_MUTATED');
  }

  // 17. Run migrations on B a second time
  const snapshotBeforeSecondRun = {
    userVersion: dbB.pragma('user_version', { simple: true }),
    migrations: dbB.prepare('SELECT id, name, sha256, applied_at FROM _migrations ORDER BY id').all(),
    sentinel: dbB.prepare(`SELECT value FROM settings WHERE key='w3a0_audit_sentinel'`).get(),
    schemaProjection: auditDatabase(dbB),
    rowCounts: getRowCounts(dbB)
  };

  originalRunMigrations(dbB, { migrationsDir });
  
  const snapshotAfterSecondRun = {
    userVersion: dbB.pragma('user_version', { simple: true }),
    migrations: dbB.prepare('SELECT id, name, sha256, applied_at FROM _migrations ORDER BY id').all(),
    sentinel: dbB.prepare(`SELECT value FROM settings WHERE key='w3a0_audit_sentinel'`).get(),
    schemaProjection: auditDatabase(dbB),
    rowCounts: getRowCounts(dbB)
  };

  const diffSecondRun = deepEqualAndDiff(snapshotBeforeSecondRun, snapshotAfterSecondRun, 'secondRun');
  if (diffSecondRun) {
    throw new Error(`Second run no-op failed at ${diffSecondRun.path}`);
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
    structuralParity: true,
    bPre: {
      userVersion: auditB_pre.pragmas.userVersion,
      migrations: auditB_pre.migrations.map(m => m.name)
    },
    legacyUpgrade: {
      injectionUsed: wasTestInjectionUsed,
      schemaUnchanged: true,
      rowCountsUnchanged: true,
      dataPreserved: true,
      sentinelPreserved: true,
      secondRunNoOp: true
    },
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
