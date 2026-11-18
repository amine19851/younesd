const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function runMigrations(db, opts = {}) {
  const migrationsDir = opts.migrationsDir || path.join(__dirname, 'migrations');

  // 1. Ensure table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!fs.existsSync(migrationsDir)) return;

  // 2. Read *.sql files from migrationsDir, sort lexicographically
  const files = fs
    .readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  let maxAppliedVersion = 0;

  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    let content = fs.readFileSync(filePath, 'utf8');
    if (content.charCodeAt(0) === 0xfeff) {
      content = content.slice(1);
    }
    const sha = crypto.createHash('sha256').update(content).digest('hex');

    const prefixMatch = file.match(/^(\d+)_/);
    if (!prefixMatch) continue;
    const version = parseInt(prefixMatch[1], 10);

    const row = db.prepare('SELECT sha256 FROM _migrations WHERE name = ?').get(file);
    if (row) {
      if (row.sha256 !== sha) {
        const err = new Error(
          `MIGRATION_TAMPERED: Migration ${file} has been modified since it was applied.`
        );
        err.code = 'MIGRATION_TAMPERED';
        throw err;
      }
      maxAppliedVersion = Math.max(maxAppliedVersion, version);
      continue; // skip if already applied
    }

    // Apply migration
    db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    try {
      db.exec(content);
      db.prepare('INSERT INTO _migrations (name, sha256) VALUES (?, ?)').run(file, sha);
      if (!opts.isRemote && !process.env.TURSO_DATABASE_URL) {
        db.pragma(`user_version = ${version}`);
      }
      db.exec('COMMIT; PRAGMA foreign_keys = ON;');
      maxAppliedVersion = Math.max(maxAppliedVersion, version);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }
      throw err;
    }
  }

  // 4. Verification
  if (!opts.isRemote && !process.env.TURSO_DATABASE_URL) {
    let dbVersionRes = db.pragma('user_version', { simple: true });
    let dbVersion = dbVersionRes?.user_version ?? dbVersionRes;

    if (dbVersion !== maxAppliedVersion) {
      db.pragma(`user_version = ${maxAppliedVersion}`);
      let checkVersionRes = db.pragma('user_version', { simple: true });
      let checkVersion = checkVersionRes?.user_version ?? checkVersionRes;
      if (checkVersion !== maxAppliedVersion) {
        throw new Error(
          `Migration verification failed: user_version ${checkVersion} does not match max applied ${maxAppliedVersion}`
        );
      }
    }
  }
}

module.exports = { runMigrations };
