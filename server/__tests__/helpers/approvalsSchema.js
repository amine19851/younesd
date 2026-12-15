const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

/** Columns migration 0051 adds, in the shape a bare test schema needs them. */
const APPROVAL_COLUMNS = [
  ['documents', 'approver_id', 'INTEGER REFERENCES users(id)'],
  ['invoice_cancellations', 'approver_id', 'INTEGER REFERENCES users(id)'],
];

function hasColumn(db, table, column) {
  try {
    return db
      .prepare(`PRAGMA table_info("${table}")`)
      .all()
      .some(c => c.name === column);
  } catch {
    return false;
  }
}

/**
 * P1-6: the money reversal paths stamp `documents.approver_id` and
 * `invoice_cancellations.approver_id`. A test that builds its own bare in-memory schema
 * needs those columns too, otherwise the reversal write fails. Calling this twice on the
 * same database is a no-op, so it is safe next to the real migration runner.
 */
function applyApprovalsSchema(db) {
  const added = [];
  for (const [table, column, decl] of APPROVAL_COLUMNS) {
    if (hasColumn(db, table, column)) continue;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
      added.push(`${table}.${column}`);
    } catch (err) {
      if (!/duplicate column name/i.test(String((err && err.message) || ''))) throw err;
    }
  }
  return added;
}

/** Apply migration 0051 exactly as the runner does (columns + indexes). */
function applyApprovalsMigration(db) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0051_approvals.sql'), 'utf8'));
  return db;
}

module.exports = { applyApprovalsSchema, applyApprovalsMigration, hasColumn, APPROVAL_COLUMNS };
