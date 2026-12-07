const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function isTestEnvironment() {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

function prunePreMigrationSnapshots(targetBackupsDir, keepCount = 5) {
  if (!fs.existsSync(targetBackupsDir) || !Number.isInteger(keepCount) || keepCount < 1) {
    return 0;
  }
  const snapshots = fs
    .readdirSync(targetBackupsDir)
    .filter(f => /^pre-migration-v\d+-to-v\d+-.*\.db$/.test(f))
    .map(name => {
      const fullPath = path.join(targetBackupsDir, name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {
        mtimeMs = 0;
      }
      return { name, fullPath, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  let removed = 0;
  for (const stale of snapshots.slice(keepCount)) {
    try {
      fs.unlinkSync(stale.fullPath);
      removed += 1;
    } catch {
      /* non-fatal if another handle holds file temporarily */
    }
  }
  return removed;
}

function createPreMigrationSnapshot(
  db,
  fromVersion,
  toVersion,
  backupsDirOption,
  maxSnapshots = 5
) {
  const targetBackupsDir = backupsDirOption || require('./config/paths').backupsDir;
  if (!fs.existsSync(targetBackupsDir)) {
    fs.mkdirSync(targetBackupsDir, { recursive: true });
  }

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const destPath = path.join(
    targetBackupsDir,
    `pre-migration-v${fromVersion}-to-v${toVersion}-${ts}.db`
  );
  const partialPath = `${destPath}.partial`;

  const cleanupPartial = () => {
    for (const candidate of [partialPath, `${partialPath}-wal`, `${partialPath}-shm`]) {
      if (fs.existsSync(candidate)) {
        try {
          fs.unlinkSync(candidate);
        } catch {
          /* ignore */
        }
      }
    }
  };

  cleanupPartial();

  try {
    db.prepare('VACUUM INTO ?').run(partialPath);

    const Database = require('better-sqlite3');
    const checkDb = new Database(partialPath, { readonly: true });
    try {
      const res = checkDb.pragma('integrity_check', { simple: true });
      const integrity = res?.integrity_check ?? res;
      if (integrity !== 'ok') {
        throw new Error(`PRE_MIGRATION_BACKUP_CORRUPT: ${integrity}`);
      }
    } finally {
      checkDb.close();
    }

    fs.renameSync(partialPath, destPath);
  } catch (err) {
    cleanupPartial();
    throw err;
  }

  prunePreMigrationSnapshots(targetBackupsDir, maxSnapshots);
  return destPath;
}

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

  if (!fs.existsSync(migrationsDir)) {
    return { appliedCount: 0, maxAppliedVersion: 0, preMigrationBackupPath: null };
  }

  // 2. Read *.sql files from migrationsDir, sort lexicographically
  const files = fs
    .readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  let maxAppliedVersion = 0;
  const pendingMigrations = [];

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
      continue;
    }

    pendingMigrations.push({ file, version, content, sha });
  }

  // 3. Pre-Migration Snapshot before applying new migrations to an already-populated DB
  let preMigrationBackupPath = null;
  if (pendingMigrations.length > 0 && maxAppliedVersion > 0) {
    const shouldBackup =
      opts.preMigrationBackup === true ||
      (opts.preMigrationBackup !== false &&
        !isTestEnvironment() &&
        !opts.isRemote &&
        !process.env.TURSO_DATABASE_URL &&
        Boolean(db && db.name && db.name !== ':memory:'));

    if (shouldBackup) {
      const targetVersion = Math.max(...pendingMigrations.map(m => m.version));
      preMigrationBackupPath = createPreMigrationSnapshot(
        db,
        maxAppliedVersion,
        targetVersion,
        opts.backupsDir,
        opts.maxPreMigrationSnapshots
      );
      db._lastPreMigrationBackup = preMigrationBackupPath;
    }
  }

  // 4. Apply pending migrations
  for (const { file, version, content, sha } of pendingMigrations) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    try {
      db.exec(content);
      db.prepare('INSERT INTO _migrations (name, sha256) VALUES (?, ?)').run(file, sha);
      if (!opts.isRemote && !process.env.TURSO_DATABASE_URL) {
        db.pragma(`user_version = ${version}`);
      }
      const fkViolations = db.pragma('foreign_key_check');
      if (Array.isArray(fkViolations) && fkViolations.length > 0) {
        throw new Error(
          `Migration ${file} failed foreign_key_check with ${fkViolations.length} violations: ${JSON.stringify(fkViolations.slice(0, 5))}`
        );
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

  // 5. Verification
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

  return {
    appliedCount: pendingMigrations.length,
    maxAppliedVersion,
    preMigrationBackupPath,
  };
}

module.exports = { runMigrations, createPreMigrationSnapshot, prunePreMigrationSnapshots };
