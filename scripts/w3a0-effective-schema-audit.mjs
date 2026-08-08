#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(process.argv[2] || process.cwd());
const serverEntry = path.join(root, "server", "index.js");
const migratePath = path.join(root, "server", "migrate.js");

const tempDirectoryA = fs.mkdtempSync(path.join(os.tmpdir(), "superpos-w3a0-audit-a-"));
const tempDirectoryB = fs.mkdtempSync(path.join(os.tmpdir(), "superpos-w3a0-audit-b-"));
const require = createRequire(import.meta.url);
const Database = require(path.join(root, "server", "node_modules", "better-sqlite3"));
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const bootMessages = [];

function formatMessage(values) {
  return values
    .map((value) => {
      if (typeof value === "string") return value;
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    })
    .join(" ");
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function removeTemporaryDirectory(dir) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return !fs.existsSync(dir);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function normalizeSql(sql) {
  if (!sql) return sql;
  return sql.replace(/\s+/g, ' ').trim();
}

function auditDatabase(database) {
  const objects = database
    .prepare(
      `
        SELECT type, name, tbl_name AS tableName, sql
        FROM sqlite_master
        WHERE name NOT LIKE 'sqlite_%'
          AND type IN ('table', 'index', 'trigger', 'view')
        ORDER BY type, name
      `,
    )
    .all()
    .map((row) => ({
      type: row.type,
      name: row.name,
      tableName: row.tableName,
      sql: normalizeSql(row.sql),
    }));

  const tableNames = objects
    .filter((object) => object.type === "table")
    .map((object) => object.name)
    .sort();

  const tables = tableNames.map((tableName) => {
    const quotedTable = quoteIdentifier(tableName);
    const columns = database
      .prepare(`PRAGMA table_xinfo(${quotedTable})`)
      .all()
      .map((column) => ({
        position: column.cid,
        name: column.name,
        type: column.type,
        notNull: Boolean(column.notnull),
        defaultValue: column.dflt_value,
        primaryKeyPosition: column.pk,
        hidden: column.hidden,
      }));
    const foreignKeys = database
      .prepare(`PRAGMA foreign_key_list(${quotedTable})`)
      .all()
      .map((foreignKey) => ({
        sequence: foreignKey.seq,
        referencedTable: foreignKey.table,
        from: foreignKey.from,
        to: foreignKey.to,
        onUpdate: foreignKey.on_update,
        onDelete: foreignKey.on_delete,
        match: foreignKey.match,
      }));
    const indexes = database
      .prepare(`PRAGMA index_list(${quotedTable})`)
      .all()
      .map((index) => ({
        name: index.name,
        unique: Boolean(index.unique),
        origin: index.origin,
        partial: Boolean(index.partial),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { name: tableName, columns, foreignKeys, indexes };
  });

  const migrations = tableNames.includes("_migrations")
    ? database
        .prepare("SELECT name FROM _migrations ORDER BY id")
        .all()
    : [];

  const objectCounts = Object.fromEntries(
    ["table", "index", "trigger", "view"].map((type) => [
      type,
      objects.filter((object) => object.type === type).length,
    ]),
  );

  const moneyCentsColumns = tables
    .flatMap((table) =>
      table.columns
        .filter((column) => column.name.endsWith("Cents"))
        .map((column) => ({
          table: table.name,
          column: column.name,
          type: column.type,
        })),
    )
    .sort(
      (a, b) =>
        a.table.localeCompare(b.table) || a.column.localeCompare(b.column),
    );

  const realColumns = tables
    .flatMap((table) =>
      table.columns
        .filter((column) => column.type.toUpperCase() === "REAL")
        .map((column) => ({ table: table.name, column: column.name })),
    )
    .sort(
      (a, b) =>
        a.table.localeCompare(b.table) || a.column.localeCompare(b.column),
    );

  const moneyTriggerNames = objects
    .filter(
      (object) =>
        object.type === "trigger" && object.name.startsWith("trg_money_cents_"),
    )
    .map((object) => object.name)
    .sort();

  const pragmas = {
    integrityCheck: database.pragma("integrity_check", { simple: true }),
    foreignKeyViolations: database.pragma("foreign_key_check"),
    userVersion: database.pragma("user_version", { simple: true }),
  };

  return {
    objects,
    tables,
    migrations,
    objectCounts,
    moneyCentsColumns,
    realColumns,
    moneyTriggerNames,
    pragmas
  };
}

let result;
let failure;
let dbA;
let dbB;

try {
  if (!fs.existsSync(serverEntry) || !fs.existsSync(migratePath)) {
    throw new Error(`Required path is missing`);
  }

  // --- Database A: migration-only ---
  const { runMigrations } = require(migratePath);
  dbA = new Database(path.join(tempDirectoryA, "database.sqlite"));
  runMigrations(dbA);
  const auditA = auditDatabase(dbA);

  // --- Database B: normal-boot ---
  process.env.DATABASE_DIR = tempDirectoryB;
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "w3a0-effective-schema-audit-secret";

  console.log = (...values) => {
    bootMessages.push({ level: "log", text: formatMessage(values) });
  };
  console.error = (...values) => {
    bootMessages.push({ level: "error", text: formatMessage(values) });
  };

  const { db: loadedDb } = require(serverEntry);
  dbB = loadedDb;
  const auditB = auditDatabase(dbB);

  // Compare structural parity
  const ignoreMigrationsFilter = o => o.tableName !== '_migrations' && o.tableName !== '_schema_baseline_marker';
  const objectsA = auditA.objects.filter(ignoreMigrationsFilter);
  const objectsB = auditB.objects.filter(ignoreMigrationsFilter);
  
  const tablesA = auditA.tables.filter(t => t.name !== '_migrations' && t.name !== '_schema_baseline_marker');
  const tablesB = auditB.tables.filter(t => t.name !== '_migrations' && t.name !== '_schema_baseline_marker');

  const shaA = sha256(JSON.stringify({ objects: objectsA, tables: tablesA }));
  const shaB = sha256(JSON.stringify({ objects: objectsB, tables: tablesB }));

  const structuralParity = shaA === shaB;

  result = {
    schemaVersion: 1,
    mode: "structural_parity_audit",
    baselineKind: "full_schema_migration",
    structuralParity,
    userVersion: auditA.pragmas.userVersion,
    userVersionB: auditB.pragmas.userVersion,
    migrations: auditB.migrations,
    objectCounts: auditB.objectCounts,
    objects: auditB.objects,
    tables: auditB.tables,
    money: {
      centsColumns: auditB.moneyCentsColumns,
      moneyTriggerNames: auditB.moneyTriggerNames,
      realColumns: auditB.realColumns,
    },
    pragmas: auditB.pragmas,
    pragmasA: auditA.pragmas,
    bootMessageCount: bootMessages.length,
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
    if (result) result.cleanup = { temporaryDatabaseRemoved: removedA && removedB };
  } catch (cleanupError) {
    failure ||= cleanupError;
  }
}

if (failure) {
  process.stderr.write(
    `W3A0_EFFECTIVE_SCHEMA_AUDIT_FAILED: ${failure.message}\n${failure.stack}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
