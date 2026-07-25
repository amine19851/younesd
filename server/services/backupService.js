const path = require('path');
const fs = require('fs');
const os = require('node:os');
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

function runBackup(isManual = false, overrideDest = null) {
  try {
    // Before each backup: checkpoint WAL
    db.pragma('wal_checkpoint(TRUNCATE)');

    const now = new Date();
    const timestamp = now.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0]; // YYYY-MM-DD-HHmmss
    const destPath = overrideDest || path.join(backupsDir, `superpos-${timestamp}.db`);
    return db
      .backup(destPath)
      .then(() => {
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
  runBackup(false).catch(() => {});
  return setInterval(() => runBackup(false).catch(() => {}), intervalMs);
}

function restoreBackup(srcPath, targetDbPath) {
  fs.copyFileSync(srcPath, targetDbPath);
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
}

module.exports = { runBackup, startBackupSchedule, logError, restoreBackup };
