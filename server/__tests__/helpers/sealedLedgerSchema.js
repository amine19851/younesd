const fs = require('node:fs');
const path = require('node:path');

/**
 * P1-5: money-writing services seal their events in the `audit_log` ledger.
 * A test that builds its own bare in-memory schema must create that table too,
 * otherwise a sealed write fails closed. This helper applies migration 0050.
 */
function applySealedLedgerSchema(db) {
  const migration = path.join(__dirname, '..', '..', 'migrations', '0050_audit_log.sql');
  db.exec(fs.readFileSync(migration, 'utf8'));
  return db;
}

module.exports = { applySealedLedgerSchema };
