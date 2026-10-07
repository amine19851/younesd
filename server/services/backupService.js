const path = require('path');
const fs = require('fs');
const os = require('node:os');
const crypto = require('crypto');
const Database = require('better-sqlite3');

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
  if (process.env.NODE_ENV !== 'test') {
    console.error(`❌ [${context}] ${error.message}`);
  }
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
    const now = new Date();
    const timestamp = now.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0]; // YYYY-MM-DD-HHmmss
    const destPath = overrideDest || path.join(backupsDir, `superpos-${timestamp}.db`);
    const partialPath = destPath + '.partial';

    return new Promise((resolve, reject) => {
      try {
        if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);

        // Take a consistent snapshot using SQLite's VACUUM INTO. This reads safely through the WAL.
        const { db } = require('../db');
        db.prepare('VACUUM INTO ?').run(partialPath);

        const verifyResult = verifyBackupFile(partialPath, db, options.minBytes);

        fs.renameSync(partialPath, destPath);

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
        writeBackupStatus({ lastBackupAt: now.toISOString() });
        rotateBackups();
        queueOffsiteCopy(destPath);
        resolve(destPath);
      } catch (err) {
        if (fs.existsSync(partialPath)) {
          try {
            fs.unlinkSync(partialPath);
          } catch {
            /* ignore */
          }
        }
        reject(err);
      }
    }).catch(err => {
      logError('BackupTask', err);
      throw err;
    });
  } catch (err) {
    logError('BackupTaskInit', err);
    throw err;
  }
}

let offsiteCopyChain = Promise.resolve();

function waitForOffsiteIdle() {
  return offsiteCopyChain;
}

function queueOffsiteCopy(localDbPath) {
  offsiteCopyChain = offsiteCopyChain
    .then(() => executeOffsiteCopy(localDbPath))
    .catch(err => {
      logError('OffsiteBackupChain', err);
    });
}

function selectBackupsToKeep(
  fileNames,
  now,
  { daily = 7, weekly = 4, monthly = 6, minNewest = 8 } = {}
) {
  const result = { keep: [], remove: [] };
  if (!fileNames || fileNames.length === 0) return result;

  const parsed = [];
  const keepSet = new Set();

  for (const name of fileNames) {
    const match = name.match(/^superpos-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/);
    if (!match) {
      keepSet.add(name);
      continue;
    }
    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    const d = parseInt(match[3], 10);
    const H = parseInt(match[4], 10);
    const M = parseInt(match[5], 10);
    const S = parseInt(match[6], 10);
    const date = new Date(Date.UTC(y, m - 1, d, H, M, S));
    parsed.push({ name, date, ms: date.getTime() });
  }

  if (parsed.length === 0) {
    result.keep = Array.from(keepSet);
    return result;
  }

  parsed.sort((a, b) => b.ms - a.ms);

  for (let i = 0; i < Math.min(minNewest, parsed.length); i++) {
    keepSet.add(parsed[i].name);
  }

  const nowMs = now.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const dailyGroups = new Map();
  for (const p of parsed) {
    const ageDays = (nowMs - p.ms) / dayMs;
    if (ageDays <= daily) {
      const dayKey = p.date.toISOString().split('T')[0];
      if (!dailyGroups.has(dayKey)) dailyGroups.set(dayKey, p.name);
    }
  }
  for (const name of dailyGroups.values()) keepSet.add(name);

  const getIsoWeekNumber = d => {
    const day = (d.getUTCDay() + 6) % 7;
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - day);
    monday.setUTCHours(0, 0, 0, 0);
    return monday.getTime();
  };

  const weeklyGroups = new Map();
  for (const p of parsed) {
    const ageWeeks = (nowMs - p.ms) / (7 * dayMs);
    if (ageWeeks <= weekly) {
      const weekKey = getIsoWeekNumber(p.date);
      if (!weeklyGroups.has(weekKey)) weeklyGroups.set(weekKey, p.name);
    }
  }
  for (const name of weeklyGroups.values()) keepSet.add(name);

  const monthlyGroups = new Map();
  for (const p of parsed) {
    const yDiff = now.getUTCFullYear() - p.date.getUTCFullYear();
    const mDiff = yDiff * 12 + (now.getUTCMonth() - p.date.getUTCMonth());
    if (mDiff >= 0 && mDiff <= monthly) {
      const monthKey = `${p.date.getUTCFullYear()}-${p.date.getUTCMonth()}`;
      if (!monthlyGroups.has(monthKey)) monthlyGroups.set(monthKey, p.name);
    }
  }
  for (const name of monthlyGroups.values()) keepSet.add(name);

  keepSet.add(parsed[0].name);

  for (const name of fileNames) {
    if (keepSet.has(name)) result.keep.push(name);
    else result.remove.push(name);
  }

  return result;
}

function getBackupStatus() {
  const statusPath = path.join(backupsDir, 'offsite-status.json');
  let status = {
    lastBackupAt: null,
    lastOffsiteCopyAt: null,
    lastOffsiteError: null,
    lastOffsiteErrorAt: null,
  };
  try {
    if (fs.existsSync(statusPath)) {
      status = { ...status, ...JSON.parse(fs.readFileSync(statusPath, 'utf8')) };
    }
  } catch {
    /* ignore */
  }

  status.offsiteConfigured = !!process.env.BACKUP_COPY_DIR;

  const nowMs = Date.now();
  const getAge = isoStr => (isoStr ? (nowMs - new Date(isoStr).getTime()) / 3600000 : null);

  const localAgeHours = getAge(status.lastBackupAt);
  const offsiteAgeHours = getAge(status.lastOffsiteCopyAt);

  status.localAgeHours = localAgeHours;
  status.offsiteAgeHours = offsiteAgeHours;

  status.localStale = localAgeHours !== null ? localAgeHours > 24 : true;
  status.offsiteStale = status.offsiteConfigured
    ? offsiteAgeHours !== null
      ? offsiteAgeHours > 24 * 7
      : true
    : false;
  status.offsiteMissing = !status.offsiteConfigured;

  return status;
}

function writeBackupStatus(updates) {
  try {
    const statusPath = path.join(backupsDir, 'offsite-status.json');
    let current = {};
    if (fs.existsSync(statusPath)) {
      current = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    }
    const merged = { ...current, ...updates };

    // Status files NEVER contain offsiteConfigured, they just store timestamps.
    delete merged.offsiteConfigured;

    const tempPath =
      statusPath + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tempPath, JSON.stringify(merged, null, 2));
    try {
      fs.renameSync(tempPath, statusPath);
    } catch (renameErr) {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      throw renameErr;
    }
    return true;
  } catch (err) {
    logError('WriteBackupStatus', err);
    return false;
  }
}

async function executeOffsiteCopy(localDbPath) {
  const destDir = process.env.BACKUP_COPY_DIR;
  if (!destDir || String(destDir).trim() === '') return;

  let partialPath = null;
  try {
    if (!fs.existsSync(destDir)) {
      throw new Error(`OFFSITE_DIR_NOT_FOUND: ${destDir}`);
    }
    const stats = fs.statSync(destDir);
    if (!stats.isDirectory()) {
      throw new Error(`OFFSITE_DIR_INVALID: Not a directory ${destDir}`);
    }
    const resolvedDest = fs.realpathSync(path.resolve(destDir));
    const resolvedLocal = fs.realpathSync(path.resolve(backupsDir));

    if (process.platform === 'win32') {
      if (resolvedDest.toLowerCase() === resolvedLocal.toLowerCase()) {
        throw new Error(`OFFSITE_DIR_INVALID: Cannot be inside local backups dir`);
      }
    } else {
      if (resolvedDest === resolvedLocal) {
        throw new Error(`OFFSITE_DIR_INVALID: Cannot be inside local backups dir`);
      }
    }

    const rel = path.relative(resolvedLocal, resolvedDest);
    // If it doesn't start with '..' and is not absolute, it's inside
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      throw new Error(`OFFSITE_DIR_INVALID: Cannot be inside local backups dir`);
    }

    const relContains = path.relative(resolvedDest, resolvedLocal);
    if (relContains && !relContains.startsWith('..') && !path.isAbsolute(relContains)) {
      throw new Error(`OFFSITE_DIR_INVALID: Cannot contain local backups dir`);
    }

    const dbFileName = path.basename(localDbPath);
    const manifestFileName = dbFileName + '.manifest.json';
    const localManifestPath = localDbPath + '.manifest.json';

    const offsiteDbPath = path.join(resolvedDest, dbFileName);
    partialPath = offsiteDbPath + '.partial';

    if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);

    const manifest = JSON.parse(fs.readFileSync(localManifestPath, 'utf8'));

    await new Promise((resolve, reject) => {
      const readStream = fs.createReadStream(localDbPath);
      const writeStream = fs.createWriteStream(partialPath);
      const hash = crypto.createHash('sha256');

      readStream.on('data', chunk => hash.update(chunk));
      readStream.on('error', reject);
      writeStream.on('error', reject);

      writeStream.on('finish', () => {
        const computedSha = hash.digest('hex');
        if (computedSha !== manifest.sha256) {
          reject(
            new Error(
              `OFFSITE_CORRUPTED: SHA256 mismatch. Expected ${manifest.sha256}, got ${computedSha}`
            )
          );
        } else {
          resolve();
        }
      });

      readStream.pipe(writeStream);
    });

    const fd = fs.openSync(partialPath, 'r+');
    fs.fsyncSync(fd);
    fs.closeSync(fd);

    fs.renameSync(partialPath, offsiteDbPath);
    fs.copyFileSync(localManifestPath, path.join(resolvedDest, manifestFileName));

    rotateBackups(resolvedDest, undefined);

    writeBackupStatus({
      lastOffsiteCopyAt: new Date().toISOString(),
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
    });
  } catch (err) {
    writeBackupStatus({
      lastOffsiteError: err.message,
      lastOffsiteErrorAt: new Date().toISOString(),
    });
    logError('OffsiteBackup', err);

    if (partialPath) {
      try {
        if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);
      } catch {
        /* ignore */
      }
    }
  }
}

function rotateBackups(dirOrKeepLast, optionalKeepLastN) {
  try {
    let targetDir = backupsDir;
    let keepLastN = 30;

    if (typeof dirOrKeepLast === 'number') {
      keepLastN = dirOrKeepLast;
    } else if (typeof dirOrKeepLast === 'string') {
      targetDir = dirOrKeepLast;
      if (typeof optionalKeepLastN === 'number') keepLastN = optionalKeepLastN;
      else keepLastN = undefined;
    } else if (dirOrKeepLast === undefined) {
      keepLastN = undefined;
    }

    if (!fs.existsSync(targetDir)) return;

    const allFiles = fs.readdirSync(targetDir);

    const nowMs = Date.now();
    for (const f of allFiles) {
      if (f.endsWith('.partial')) {
        const pPath = path.join(targetDir, f);
        if (nowMs - fs.statSync(pPath).mtimeMs > 3600000) {
          try {
            fs.unlinkSync(pPath);
          } catch {
            /* ignore */
          }
        }
      }
    }

    const dbFiles = allFiles.filter(f => f.startsWith('superpos-') && f.endsWith('.db'));

    let toDelete = [];
    if (keepLastN !== undefined) {
      const sorted = dbFiles
        .map(f => ({ name: f, time: fs.statSync(path.join(targetDir, f)).mtimeMs }))
        .sort((a, b) => b.time - a.time);
      if (sorted.length > keepLastN) {
        toDelete = sorted.slice(keepLastN).map(x => x.name);
      }
    } else {
      const { remove } = selectBackupsToKeep(dbFiles, new Date());
      toDelete = remove;
    }

    toDelete.forEach(f => {
      try {
        fs.unlinkSync(path.join(targetDir, f));
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(path.join(targetDir, f + '.manifest.json'));
      } catch {
        /* ignore */
      }
    });

    const currentFiles = fs.readdirSync(targetDir);
    const remainingDbs = new Set(currentFiles.filter(f => f.endsWith('.db')));
    currentFiles.forEach(f => {
      if (f.endsWith('.manifest.json')) {
        const dbName = f.replace('.manifest.json', '');
        if (!remainingDbs.has(dbName)) {
          try {
            fs.unlinkSync(path.join(targetDir, f));
          } catch {
            /* ignore */
          }
        }
      }
    });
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
  let swapped = false;

  try {
    // 3. Copy verified source backup to temporary staging file
    fs.copyFileSync(srcPath, tempPath);

    const fd = fs.openSync(tempPath, 'r+');
    fs.fsyncSync(fd);
    fs.closeSync(fd);

    // 4. Clean up existing WAL and SHM files of target DB before swap
    // If they cannot be deleted, they are locked, and renameSync will fail or corrupt later.
    if (fs.existsSync(`${targetDbPath}-wal`)) fs.unlinkSync(`${targetDbPath}-wal`);
    if (fs.existsSync(`${targetDbPath}-shm`)) fs.unlinkSync(`${targetDbPath}-shm`);

    // 5. Atomic swap (temp -> targetDbPath)
    // On Windows, renameSync over an existing file works if the file is NOT in use.
    // We don't do unlinkSync(targetDbPath) first, because it breaks atomicity.
    fs.renameSync(tempPath, targetDbPath);
    swapped = true;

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
    let finalErr = err;
    if (err.code === 'EBUSY' || err.code === 'EPERM') {
      const lockErr = new Error('Database file is in use. Stop the SuperPOS server and retry.');
      lockErr.code = 'TARGET_IN_USE';
      finalErr = lockErr;
    }

    // Clean up temp staging file if it remains
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        /* ignored */
      }
    }

    if (!swapped) {
      if (rollbackPath && fs.existsSync(rollbackPath)) {
        try {
          fs.unlinkSync(rollbackPath);
        } catch {
          /* ignored */
        }
      }
    }

    // Rollback target database from snapshot if needed
    if (swapped && rollbackPath && fs.existsSync(rollbackPath)) {
      try {
        fs.renameSync(rollbackPath, targetDbPath);
      } catch (rollbackErr) {
        logError('RestoreRollbackFailed', rollbackErr);
      }
    }
    logError('RestoreBackupFailed', finalErr);
    throw finalErr;
  }
}

module.exports = {
  runBackup,
  createBackup: runBackup,
  startBackupSchedule,
  logError,
  restoreBackup,
  verifyBackupFile,
  selectBackupsToKeep,
  getBackupStatus,
  waitForOffsiteIdle,
};
