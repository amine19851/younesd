const path = require('path');
const fs = require('fs');
const os = require('node:os');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { db } = require('../db');

const isTest = process.env.NODE_ENV === 'test';
const backupsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_backups')
  : path.join(__dirname, '..', 'backups');
const logsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_logs')
  : path.join(__dirname, '..', 'logs');

if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

function logError(context, error) {
  const timestamp = new Date().toISOString();
  const msg = `[${timestamp}] [${context}] ${error.message || error}\n${error.stack || ''}\n\n`;
  fs.appendFileSync(path.join(logsDir, 'error.log'), msg);
  console.error(`❌ [${context}] ${error.message}`);
}

function verifyBackupFile(destPath, sourceDb = null, minBytes = 10240) {
  const stats = fs.statSync(destPath);
  if (stats.size < minBytes) {
    throw new Error(
      `BACKUP_TOO_SMALL: Backup file size ${stats.size} is less than ${minBytes} bytes`
    );
  }

  const backupDb = new Database(destPath, { readonly: true });
  try {
    const integrityRes = backupDb.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    if (integrity !== 'ok') {
      throw new Error(`BACKUP_VERIFY_FAILED: integrity_check returned ${integrity}`);
    }

    const backupVersionRes = backupDb.pragma('user_version', { simple: true });
    const backupVersion = backupVersionRes?.user_version ?? backupVersionRes;
    let rowCounts = {};

    if (sourceDb) {
      const srcVersionRes = sourceDb.pragma('user_version', { simple: true });
      const srcVersion = srcVersionRes?.user_version ?? srcVersionRes;
      if (srcVersion !== backupVersion) {
        throw new Error(
          `BACKUP_VERIFY_FAILED: user_version mismatch ${srcVersion} vs ${backupVersion}`
        );
      }

      const tables = sourceDb
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all();
      for (const { name } of tables) {
        const srcCount = sourceDb.prepare(`SELECT COUNT(*) as c FROM "${name}"`).get().c;
        const backupCount = backupDb.prepare(`SELECT COUNT(*) as c FROM "${name}"`).get().c;
        if (srcCount !== backupCount) {
          throw new Error(
            `BACKUP_VERIFY_FAILED: row count mismatch for table ${name}: ${srcCount} vs ${backupCount}`
          );
        }
        rowCounts[name] = srcCount;
      }
    }

    const fileBuffer = fs.readFileSync(destPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    return {
      sizeBytes: stats.size,
      sha256,
      user_version: backupVersion,
      rowCounts,
      integrity,
    };
  } finally {
    backupDb.close();
  }
}

function runBackup(isManual = false, overrideDest = null, options = { minBytes: 10240 }) {
  try {
    // Before each backup: checkpoint WAL
    db.pragma('wal_checkpoint(TRUNCATE)');

    const now = new Date();
    const timestamp = now.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0]; // YYYY-MM-DD-HHmmss
    const destPath = overrideDest || path.join(backupsDir, `superpos-${timestamp}.db`);

    // libsql doesn't implement db.backup yet, so we use file copying for local DBs.
    // If it's remote, we don't need backups anyway.
    return new Promise((resolve, reject) => {
      try {
        fs.copyFileSync(
          path.join(process.env.DATABASE_DIR || path.join(__dirname, '..'), 'database.sqlite'),
          destPath
        );
        resolve();
      } catch (e) {
        reject(e);
      }
    })
      .then(() => {
        let verifyResult;
        try {
          verifyResult = verifyBackupFile(destPath, db, options.minBytes);
        } catch (verifyErr) {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath); // Clean up failed backup file
          throw verifyErr;
        }

        const manifest = {
          createdAt: now.toISOString(),
          destPath,
          sizeBytes: verifyResult.sizeBytes,
          sha256: verifyResult.sha256,
          user_version: verifyResult.user_version,
          rowCounts: verifyResult.rowCounts,
          integrity: verifyResult.integrity,
        };
        fs.writeFileSync(destPath + '.manifest.json', JSON.stringify(manifest, null, 2));

        console.log(`✅ ${isManual ? 'Manual' : 'Automated'} Backup created: ${destPath}`);
        rotateBackups(30); // Keep last 30 backups
        return destPath;
      })
      .catch(err => {
        logError('BackupTask', err);
        throw err;
      });
  } catch (err) {
    logError('BackupTaskInit', err);
    throw err;
  }
}

function rotateBackups(keepLastN = 30) {
  try {
    const files = fs
      .readdirSync(backupsDir)
      .filter(f => f.startsWith('superpos-') && f.endsWith('.db'))
      .map(f => path.join(backupsDir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs); // newest first

    if (files.length > keepLastN) {
      const toDelete = files.slice(keepLastN);
      toDelete.forEach(f => fs.unlinkSync(f));
    }
  } catch (err) {
    logError('BackupRotation', err);
  }
}

function startBackupSchedule(intervalMs = 21600000) {
  // 6 hours
  // Run one immediately on boot
  runBackup(false).catch(err => logError('BackupSchedule', err));
  return setInterval(
    () => runBackup(false).catch(err => logError('BackupSchedule', err)),
    intervalMs
  );
}

function restoreBackup(srcPath, targetDbPath, options = {}) {
  const minBytes = options.minBytes !== undefined ? options.minBytes : 0;
  // 1. Pre-verify the source backup file (read-only integrity check) BEFORE touching live DB
  verifyBackupFile(srcPath, null, minBytes);

  // 2. Create rollback snapshot of current target if it exists
  const targetExists = fs.existsSync(targetDbPath);
  let rollbackPath = null;
  if (targetExists) {
    const timestamp = Date.now();
    rollbackPath = `${targetDbPath}.rollback-${timestamp}`;
    fs.copyFileSync(targetDbPath, rollbackPath);
  }

  const tempPath = `${targetDbPath}.tmp-${Date.now()}`;
  try {
    // 3. Copy verified source backup to temporary staging file
    fs.copyFileSync(srcPath, tempPath);

    // 4. Clean up existing WAL and SHM files of target DB before swap
    try {
      if (fs.existsSync(`${targetDbPath}-wal`)) fs.unlinkSync(`${targetDbPath}-wal`);
    } catch {
      /* ignored */
    }
    try {
      if (fs.existsSync(`${targetDbPath}-shm`)) fs.unlinkSync(`${targetDbPath}-shm`);
    } catch {
      /* ignored */
    }

    // 5. Atomic swap (temp -> targetDbPath)
    if (fs.existsSync(targetDbPath)) {
      fs.unlinkSync(targetDbPath);
    }
    fs.renameSync(tempPath, targetDbPath);

    // 7. Post-restore integrity verification on target
    const destDb = new Database(targetDbPath, { readonly: true });
    try {
      const integrityRes = destDb.pragma('integrity_check', { simple: true });
      const integrity = integrityRes?.integrity_check ?? integrityRes;
      if (integrity !== 'ok') {
        throw new Error(`RESTORE_VERIFY_FAILED: integrity_check returned ${integrity}`);
      }
    } finally {
      destDb.close();
    }

    return { success: true, rollbackPath };
  } catch (err) {
    // Clean up temp staging file if it remains
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        /* ignored */
      }
    }
    // Rollback target database from snapshot if needed
    if (rollbackPath && fs.existsSync(rollbackPath)) {
      try {
        fs.copyFileSync(rollbackPath, targetDbPath);
      } catch (rollbackErr) {
        logError('RestoreRollbackFailed', rollbackErr);
      }
    }
    logError('RestoreBackupFailed', err);
    throw err;
  }
}

module.exports = {
  runBackup,
  createBackup: runBackup,
  startBackupSchedule,
  logError,
  restoreBackup,
  verifyBackupFile,
};
