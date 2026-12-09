const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const { backupsDir, logsDir } = require('../config/paths');
const { encryptBackupFile } = require('./backupCrypto');
const { uploadFileToS3Compatible } = require('./s3UploadService');
const { restoreCompanionDirsSync } = require('./backupCompanionHelper');

function hashFileSha256Sync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function logError(context, error) {
  const timestamp = new Date().toISOString();
  const msg = `[${timestamp}] [${context}] ${error.message || error}\n${error.stack || ''}\n\n`;
  try {
    const errorLogPath = path.join(logsDir, 'error.log');
    if (fs.existsSync(errorLogPath) && fs.statSync(errorLogPath).size >= 5 * 1024 * 1024) {
      const rotatedLogPath = `${errorLogPath}.1`;
      if (fs.existsSync(rotatedLogPath)) fs.unlinkSync(rotatedLogPath);
      fs.renameSync(errorLogPath, rotatedLogPath);
    }
    fs.appendFileSync(errorLogPath, msg);
  } catch (logErr) {
    console.error(`[logError-fail] Could not write to error.log: ${logErr.message}`);
  }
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

    const fkViolations = backupDb.pragma('foreign_key_check');
    if (Array.isArray(fkViolations) && fkViolations.length > 0) {
      throw new Error(
        `BACKUP_VERIFY_FAILED: foreign_key_check found ${fkViolations.length} violations`
      );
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

    const sha256 = hashFileSha256Sync(destPath);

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

let activeBackupPromise = null;

async function copyDirRecursiveAsync(srcDir, targetDir, excludeNames = new Set()) {
  let hasDir = false;
  try {
    const st = await fs.promises.stat(srcDir);
    hasDir = st.isDirectory();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (!hasDir) return 0;
  const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
  let copiedCount = 0;
  for (const entry of entries) {
    if (excludeNames && excludeNames.has(entry.name)) continue;
    const srcEntry = path.join(srcDir, entry.name);
    const destEntry = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      copiedCount += await copyDirRecursiveAsync(srcEntry, destEntry);
    } else if (entry.isFile()) {
      await fs.promises.mkdir(targetDir, { recursive: true });
      await fs.promises.copyFile(srcEntry, destEntry);
      copiedCount++;
    }
  }
  return copiedCount;
}

async function backupCompanionDirsAsync(destPath) {
  let attachmentsMeta = null;
  let uploadsMeta = null;
  try {
    const { uploadsDir } = require('../config/paths');
    const attachmentsSource = path.join(uploadsDir, 'attachments');
    const attTargetDir = destPath + '.attachments';
    const uploadsTargetDir = destPath + '.uploads';
    const [attCopied, uploadsCopied] = await Promise.all([
      copyDirRecursiveAsync(attachmentsSource, attTargetDir),
      copyDirRecursiveAsync(uploadsDir, uploadsTargetDir, new Set(['attachments'])),
    ]);
    if (attCopied > 0) {
      attachmentsMeta = { path: attTargetDir, fileCount: attCopied };
    }
    if (uploadsCopied > 0) {
      uploadsMeta = { path: uploadsTargetDir, fileCount: uploadsCopied };
    }
  } catch (attErr) {
    logError('BackupAttachments', attErr);
  }
  return { attachmentsMeta, uploadsMeta };
}

function resolveUniqueBackupDest(baseTimestamp) {
  let candidate = path.join(backupsDir, `superpos-${baseTimestamp}.db`);
  let suffix = 2;
  while (fs.existsSync(candidate) || fs.existsSync(candidate + '.partial')) {
    candidate = path.join(backupsDir, `superpos-${baseTimestamp}-${suffix}.db`);
    suffix += 1;
  }
  return candidate;
}

function executeBackupOnce(isManual, overrideDest, options) {
  try {
    const now = new Date();
    const timestamp = now.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0]; // YYYY-MM-DD-HHmmss
    const destPath = overrideDest || resolveUniqueBackupDest(timestamp);
    const partialPath = destPath + '.partial';

    return new Promise((resolve, reject) => {
      try {
        if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);

        // Take a consistent snapshot using SQLite's VACUUM INTO. This reads safely through the WAL.
        const { db } = require('../db');
        db.prepare('VACUUM INTO ?').run(partialPath);

        const verifyResult = verifyBackupFile(partialPath, db, options.minBytes);

        fs.renameSync(partialPath, destPath);

        let attachmentsMeta = null;
        let uploadsMeta = null;
        backupCompanionDirsAsync(destPath)
          .then(result => {
            attachmentsMeta = result.attachmentsMeta;
            uploadsMeta = result.uploadsMeta;

            const manifest = {
              createdAt: now.toISOString(),
              destPath,
              sizeBytes: verifyResult.sizeBytes,
              sha256: verifyResult.sha256,
              user_version: verifyResult.user_version,
              rowCounts: verifyResult.rowCounts,
              integrity: verifyResult.integrity,
              attachments: attachmentsMeta,
              uploads: uploadsMeta,
            };
            fs.writeFileSync(destPath + '.manifest.json', JSON.stringify(manifest, null, 2));

            console.log(`✅ ${isManual ? 'Manual' : 'Automated'} Backup created: ${destPath}`);
            writeBackupStatus({ lastBackupAt: now.toISOString() });
            rotateBackups();
            queueOffsiteCopy(destPath);
            resolve(destPath);
          })
          .catch(err => {
            if (fs.existsSync(partialPath)) {
              try {
                fs.unlinkSync(partialPath);
              } catch {
                /* ignore */
              }
            }
            reject(err);
          });
        return;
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

function runBackup(isManual = false, overrideDest = null, options = { minBytes: 10240 }) {
  const start = activeBackupPromise
    ? activeBackupPromise
        .catch(() => {})
        .then(() => executeBackupOnce(isManual, overrideDest, options))
    : executeBackupOnce(isManual, overrideDest, options);
  const tracked = Promise.resolve(start).finally(() => {
    if (activeBackupPromise === tracked) {
      activeBackupPromise = null;
    }
  });
  activeBackupPromise = tracked;
  return tracked;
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
  files,
  now,
  { minNewest = 8, daily = 7, weekly = 4, monthly = 6 } = {}
) {
  const parsed = [];
  const keep = new Set();
  const remove = [];

  for (const f of files) {
    const match = f.match(/^superpos-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?\.db$/);
    if (!match) {
      keep.add(f);
      continue;
    }
    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10) - 1;
    const d = parseInt(match[3], 10);
    const H = parseInt(match[4], 10);
    const M = parseInt(match[5], 10);
    const S = parseInt(match[6], 10);
    parsed.push({ file: f, time: Date.UTC(y, m, d, H, M, S) });
  }

  parsed.sort((a, b) => b.time - a.time);

  for (let i = 0; i < Math.min(minNewest, parsed.length); i++) {
    keep.add(parsed[i].file);
  }

  const dailyGroups = new Map();
  const weeklyGroups = new Map();
  const monthlyGroups = new Map();

  function getISOWeekKey(d) {
    const date = new Date(d.getTime());
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
    return `${date.getUTCFullYear()}-W${weekNo.toString().padStart(2, '0')}`;
  }

  function getDailyKey(d) {
    return d.toISOString().split('T')[0];
  }

  for (const p of parsed) {
    const d = new Date(p.time);

    const dKey = getDailyKey(d);
    if (!dailyGroups.has(dKey)) dailyGroups.set(dKey, p.file);

    const wKey = getISOWeekKey(d);
    if (!weeklyGroups.has(wKey)) weeklyGroups.set(wKey, p.file);

    const mKey = d.toISOString().slice(0, 7);
    if (!monthlyGroups.has(mKey)) monthlyGroups.set(mKey, p.file);
  }

  const targetDays = new Set();
  for (let i = 0; i < daily; i++) {
    const d = new Date(now.getTime());
    d.setUTCDate(d.getUTCDate() - i);
    targetDays.add(getDailyKey(d));
  }

  const targetWeeks = new Set();
  for (let i = 0; i < weekly; i++) {
    const d = new Date(now.getTime());
    d.setUTCDate(d.getUTCDate() - i * 7);
    targetWeeks.add(getISOWeekKey(d));
  }

  const targetMonths = new Set();
  let currentY = now.getUTCFullYear();
  let currentM = now.getUTCMonth();
  for (let i = 0; i < monthly; i++) {
    targetMonths.add(`${currentY}-${(currentM + 1).toString().padStart(2, '0')}`);
    currentM--;
    if (currentM < 0) {
      currentM = 11;
      currentY--;
    }
  }

  for (const [key, file] of dailyGroups.entries()) {
    if (targetDays.has(key)) keep.add(file);
  }
  for (const [key, file] of weeklyGroups.entries()) {
    if (targetWeeks.has(key)) keep.add(file);
  }
  for (const [key, file] of monthlyGroups.entries()) {
    if (targetMonths.has(key)) keep.add(file);
  }

  const finalKeep = [];
  for (const f of files) {
    if (keep.has(f)) {
      finalKeep.push(f);
    } else {
      remove.push(f);
    }
  }

  return { keep: finalKeep, remove };
}
function readOffsiteSettingsFromDb() {
  try {
    const { db } = require('../db');
    const keys = [
      'offsiteBackupDir',
      'offsiteEncryptionEnabled',
      'offsiteEncryptionPassword',
      'cloudBackupProvider',
      'cloudBackupEndpoint',
      'cloudBackupBucket',
      'cloudBackupRegion',
      'cloudBackupAccessKey',
      'cloudBackupSecretKey',
    ];
    const placeholders = keys.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
      .all(...keys);
    const map = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    const dir = typeof map.offsiteBackupDir === 'string' ? map.offsiteBackupDir.trim() : '';
    const encEnabled =
      map.offsiteEncryptionEnabled === 'true' || map.offsiteEncryptionEnabled === '1';
    const encPass =
      typeof map.offsiteEncryptionPassword === 'string' ? map.offsiteEncryptionPassword : '';
    const provider =
      typeof map.cloudBackupProvider === 'string' ? map.cloudBackupProvider.trim() : 'none';
    const cloudConfigured =
      provider === 's3' &&
      Boolean(
        String(map.cloudBackupEndpoint || '').trim() &&
        String(map.cloudBackupBucket || '').trim() &&
        String(map.cloudBackupAccessKey || '').trim() &&
        String(map.cloudBackupSecretKey || '').trim()
      );
    return {
      dir,
      encEnabled,
      encPass,
      cloudConfig: cloudConfigured
        ? {
            provider,
            endpoint: String(map.cloudBackupEndpoint).trim(),
            bucket: String(map.cloudBackupBucket).trim(),
            region: String(map.cloudBackupRegion || 'auto').trim() || 'auto',
            accessKeyId: String(map.cloudBackupAccessKey).trim(),
            secretAccessKey: String(map.cloudBackupSecretKey).trim(),
          }
        : null,
    };
  } catch {
    return { dir: '', encEnabled: false, encPass: '', cloudConfig: null };
  }
}

function getBackupStatus() {
  const statusPath = path.join(backupsDir, 'offsite-status.json');
  let status = {
    lastBackupAt: null,
    lastOffsiteCopyAt: null,
    lastOffsiteError: null,
    lastOffsiteErrorAt: null,
    lastCloudSyncAt: null,
    lastCloudError: null,
    lastCloudErrorAt: null,
  };
  try {
    if (fs.existsSync(statusPath)) {
      status = { ...status, ...JSON.parse(fs.readFileSync(statusPath, 'utf8')) };
    }
  } catch {
    /* ignore */
  }

  const envDir = (process.env.BACKUP_COPY_DIR || '').trim();
  const dbSettings = readOffsiteSettingsFromDb();
  const offsiteDirConfigured = Boolean(envDir || dbSettings.dir);
  const cloudConfigured = Boolean(dbSettings.cloudConfig);

  status.offsiteConfigured = offsiteDirConfigured || cloudConfigured;
  status.offsiteDirConfigured = offsiteDirConfigured;
  status.offsiteEncryptionActive = Boolean(dbSettings.encEnabled && dbSettings.encPass);
  status.cloudConfigured = cloudConfigured;

  const nowMs = Date.now();
  const getAge = isoStr => (isoStr ? (nowMs - new Date(isoStr).getTime()) / 3600000 : null);

  const localAgeHours = getAge(status.lastBackupAt);
  const offsiteAgeHours = getAge(status.lastOffsiteCopyAt);
  const cloudAgeHours = getAge(status.lastCloudSyncAt);

  status.localAgeHours = localAgeHours;
  status.offsiteAgeHours = offsiteAgeHours;
  status.cloudAgeHours = cloudAgeHours;

  const localOffsiteStale = offsiteDirConfigured
    ? offsiteAgeHours !== null
      ? offsiteAgeHours > 24 * 7
      : true
    : false;
  const cloudStale = cloudConfigured
    ? cloudAgeHours !== null
      ? cloudAgeHours > 24 * 7
      : true
    : false;

  status.localStale = localAgeHours !== null ? localAgeHours > 24 : true;
  status.cloudStale = cloudStale;
  status.offsiteStale = localOffsiteStale || cloudStale;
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
    delete merged.offsiteDirConfigured;
    delete merged.offsiteEncryptionActive;
    delete merged.cloudConfigured;

    const tempPath =
      statusPath + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tempPath, JSON.stringify(merged, null, 2));
    try {
      fs.renameSync(tempPath, statusPath);
    } catch (renameErr) {
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          /* ignore */
        }
      }
      throw renameErr;
    }
    return true;
  } catch (err) {
    logError('WriteBackupStatus', err);
    return false;
  }
}

const { pipeline } = require('stream/promises');

async function copyDirEncryptedAsync(srcDir, targetDir, passphrase) {
  let hasDir = false;
  try {
    const st = await fs.promises.stat(srcDir);
    hasDir = st.isDirectory();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (!hasDir) return;
  await fs.promises.mkdir(targetDir, { recursive: true });
  const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcEntry = path.join(srcDir, entry.name);
    const destEntry = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirEncryptedAsync(srcEntry, destEntry, passphrase);
    } else if (entry.isFile()) {
      await encryptBackupFile(srcEntry, `${destEntry}.spbak`, passphrase);
    }
  }
}

async function executeOffsiteCopy(localDbPath) {
  let partialPath = null;
  let cloudTempPath = null;
  try {
    const envDir = (process.env.BACKUP_COPY_DIR || '').trim();
    const dbSettings = readOffsiteSettingsFromDb();
    const destDir = envDir || dbSettings.dir;
    const cloudConfig = dbSettings.cloudConfig;

    if (!destDir && !cloudConfig) return;

    if (dbSettings.encEnabled && (!dbSettings.encPass || dbSettings.encPass.length < 8)) {
      throw new Error('OFFSITE_ENCRYPTION_PASSWORD_REQUIRED');
    }

    const dbFileName = path.basename(localDbPath);
    const manifestFileName = dbFileName + '.manifest.json';
    const localManifestPath = localDbPath + '.manifest.json';
    const manifestStr = await fs.promises.readFile(localManifestPath, 'utf8');
    const manifest = JSON.parse(manifestStr);

    let uploadedPayloadPath = localDbPath;
    let uploadedObjectName = dbFileName;
    let cloudManifestObj = manifest;

    if (destDir) {
      let stats;
      try {
        stats = await fs.promises.stat(destDir);
      } catch (e) {
        if (e.code === 'ENOENT') throw new Error(`OFFSITE_DIR_NOT_FOUND: ${destDir}`);
        throw e;
      }
      if (!stats.isDirectory()) {
        throw new Error(`OFFSITE_DIR_INVALID: Not a directory ${destDir}`);
      }
      const resolvedDest = await fs.promises.realpath(path.resolve(destDir));
      const resolvedLocal = await fs.promises.realpath(path.resolve(backupsDir));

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
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        throw new Error(`OFFSITE_DIR_INVALID: Cannot be inside local backups dir`);
      }

      const relContains = path.relative(resolvedDest, resolvedLocal);
      if (relContains && !relContains.startsWith('..') && !path.isAbsolute(relContains)) {
        throw new Error(`OFFSITE_DIR_INVALID: Cannot contain local backups dir`);
      }

      const targetFileName = dbSettings.encEnabled ? `${dbFileName}.spbak` : dbFileName;
      const offsiteDbPath = path.join(resolvedDest, targetFileName);
      partialPath = path.join(resolvedDest, `${dbFileName}.partial`);

      try {
        await fs.promises.unlink(partialPath);
      } catch {
        /* ignore */
      }

      if (dbSettings.encEnabled) {
        await encryptBackupFile(localDbPath, partialPath, dbSettings.encPass);
        await fs.promises.rename(partialPath, offsiteDbPath);
        const encManifest = {
          ...manifest,
          encrypted: true,
          cipher: 'aes-256-gcm',
          encryptedFile: targetFileName,
        };
        cloudManifestObj = encManifest;
        uploadedPayloadPath = offsiteDbPath;
        uploadedObjectName = targetFileName;
        await fs.promises.writeFile(
          path.join(resolvedDest, manifestFileName),
          JSON.stringify(encManifest, null, 2)
        );

        await copyDirEncryptedAsync(
          localDbPath + '.attachments',
          path.join(resolvedDest, dbFileName + '.attachments'),
          dbSettings.encPass
        );
        await copyDirEncryptedAsync(
          localDbPath + '.uploads',
          path.join(resolvedDest, dbFileName + '.uploads'),
          dbSettings.encPass
        );
      } else {
        const readStream = fs.createReadStream(localDbPath);
        const writeStream = fs.createWriteStream(partialPath);
        await pipeline(readStream, writeStream);

        const fh = await fs.promises.open(partialPath, 'r+');
        try {
          await fh.sync();
        } finally {
          await fh.close();
        }

        const verifyHash = crypto.createHash('sha256');
        const verifyStream = fs.createReadStream(partialPath);
        for await (const chunk of verifyStream) {
          verifyHash.update(chunk);
        }
        const digest = verifyHash.digest('hex');

        if (digest !== manifest.sha256) {
          throw new Error(
            `OFFSITE_CORRUPTED: SHA256 mismatch on copy. Expected ${manifest.sha256}, got ${digest}`
          );
        }

        await fs.promises.rename(partialPath, offsiteDbPath);
        await fs.promises.copyFile(localManifestPath, path.join(resolvedDest, manifestFileName));

        await copyDirRecursiveAsync(
          localDbPath + '.attachments',
          path.join(resolvedDest, dbFileName + '.attachments')
        );
        await copyDirRecursiveAsync(
          localDbPath + '.uploads',
          path.join(resolvedDest, dbFileName + '.uploads')
        );
      }

      rotateBackups(resolvedDest, undefined);

      writeBackupStatus({
        lastOffsiteCopyAt: new Date().toISOString(),
        lastOffsiteError: null,
        lastOffsiteErrorAt: null,
      });
    }

    if (cloudConfig) {
      try {
        if (dbSettings.encEnabled && uploadedPayloadPath === localDbPath) {
          cloudTempPath = path.join(
            os.tmpdir(),
            `superpos-cloud-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.spbak`
          );
          await encryptBackupFile(localDbPath, cloudTempPath, dbSettings.encPass);
          uploadedPayloadPath = cloudTempPath;
          uploadedObjectName = `${dbFileName}.spbak`;
          cloudManifestObj = {
            ...manifest,
            encrypted: true,
            cipher: 'aes-256-gcm',
            encryptedFile: uploadedObjectName,
          };
        }

        const manifestTempPath = path.join(
          os.tmpdir(),
          `superpos-manifest-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`
        );
        try {
          await fs.promises.writeFile(manifestTempPath, JSON.stringify(cloudManifestObj, null, 2));
          await uploadFileToS3Compatible(
            uploadedPayloadPath,
            `superpos-backups/${uploadedObjectName}`,
            cloudConfig
          );
          await uploadFileToS3Compatible(
            manifestTempPath,
            `superpos-backups/${manifestFileName}`,
            cloudConfig
          );
        } finally {
          await fs.promises.unlink(manifestTempPath).catch(() => {});
        }

        const uploadSubdirToCloud = async (srcDir, prefix) => {
          try {
            await fs.promises.access(srcDir);
          } catch {
            return;
          }
          const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
          for (const entry of entries) {
            const full = path.join(srcDir, entry.name);
            const objKey = `${prefix}/${entry.name}`;
            if (entry.isDirectory()) {
              await uploadSubdirToCloud(full, objKey);
            } else if (entry.isFile()) {
              if (dbSettings.encEnabled) {
                const tmpAssetEnc = path.join(
                  os.tmpdir(),
                  `superpos-asset-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.spbak`
                );
                try {
                  await encryptBackupFile(full, tmpAssetEnc, dbSettings.encPass);
                  await uploadFileToS3Compatible(tmpAssetEnc, `${objKey}.spbak`, cloudConfig);
                } finally {
                  await fs.promises.unlink(tmpAssetEnc).catch(() => {});
                }
              } else {
                await uploadFileToS3Compatible(full, objKey, cloudConfig);
              }
            }
          }
        };

        await uploadSubdirToCloud(
          localDbPath + '.attachments',
          `superpos-backups/${dbFileName}.attachments`
        );
        await uploadSubdirToCloud(
          localDbPath + '.uploads',
          `superpos-backups/${dbFileName}.uploads`
        );

        const syncedAt = new Date().toISOString();
        writeBackupStatus({
          lastCloudSyncAt: syncedAt,
          lastCloudError: null,
          lastCloudErrorAt: null,
        });
      } catch (cloudErr) {
        writeBackupStatus({
          lastCloudError: cloudErr.message,
          lastCloudErrorAt: new Date().toISOString(),
        });
        logError('CloudBackup', cloudErr);
      }
    }
  } catch (err) {
    writeBackupStatus({
      lastOffsiteError: err.message,
      lastOffsiteErrorAt: new Date().toISOString(),
    });
    logError('OffsiteBackup', err);

    if (partialPath) {
      try {
        await fs.promises.unlink(partialPath);
      } catch {
        /* ignore */
      }
    }
  } finally {
    if (cloudTempPath) {
      try {
        await fs.promises.unlink(cloudTempPath);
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
      if (/^superpos-.+\.db\.partial$/.test(f)) {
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

    const dbFiles = Array.from(
      new Set(
        allFiles
          .filter(f => /^superpos-.+\.db(?:\.spbak)?$/.test(f))
          .map(f => f.replace(/\.spbak$/, ''))
      )
    );

    let toDelete = [];
    if (keepLastN !== undefined) {
      const sorted = dbFiles
        .map(f => {
          const candPath = fs.existsSync(path.join(targetDir, f))
            ? path.join(targetDir, f)
            : path.join(targetDir, `${f}.spbak`);
          return { name: f, time: fs.statSync(candPath).mtimeMs };
        })
        .sort((a, b) => b.time - a.time);
      if (sorted.length > keepLastN) {
        toDelete = sorted.slice(keepLastN).map(x => x.name);
      }
    } else {
      const { remove } = selectBackupsToKeep(dbFiles, new Date());
      toDelete = remove;
    }

    toDelete.forEach(f => {
      if (!/^superpos-.+\.db$/.test(f)) return;
      try {
        fs.unlinkSync(path.join(targetDir, f));
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(path.join(targetDir, `${f}.spbak`));
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(path.join(targetDir, f + '.manifest.json'));
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(path.join(targetDir, f + '-wal'));
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(path.join(targetDir, f + '-shm'));
      } catch {
        /* ignore */
      }
      for (const companionSuffix of ['.attachments', '.uploads']) {
        try {
          const compDir = path.join(targetDir, f + companionSuffix);
          if (fs.existsSync(compDir)) {
            fs.rmSync(compDir, { recursive: true, force: true });
          }
        } catch {
          /* ignore */
        }
      }
    });

    const currentFiles = fs.readdirSync(targetDir);
    const remainingDbs = new Set(
      currentFiles
        .filter(f => /^superpos-.+\.db(?:\.spbak)?$/.test(f))
        .map(f => f.replace(/\.spbak$/, ''))
    );
    currentFiles.forEach(f => {
      if (/^superpos-.+\.db\.manifest\.json$/.test(f)) {
        const dbName = f.replace('.manifest.json', '');
        if (!remainingDbs.has(dbName)) {
          try {
            fs.unlinkSync(path.join(targetDir, f));
          } catch {
            /* ignore */
          }
        }
      } else if (/^superpos-.+\.db-(wal|shm)$/.test(f)) {
        const dbName = f.replace(/-(wal|shm)$/, '');
        if (!remainingDbs.has(dbName)) {
          try {
            fs.unlinkSync(path.join(targetDir, f));
          } catch {
            /* ignore */
          }
        }
      } else if (/^superpos-.+\.db\.(attachments|uploads)$/.test(f)) {
        const dbName = f.replace(/\.(attachments|uploads)$/, '');
        if (!remainingDbs.has(dbName)) {
          try {
            fs.rmSync(path.join(targetDir, f), { recursive: true, force: true });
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

let activeBackupScheduleTimer = null;
let activeInitialBackupTimer = null;

function stopBackupSchedule() {
  if (activeInitialBackupTimer) {
    clearTimeout(activeInitialBackupTimer);
    activeInitialBackupTimer = null;
  }
  if (activeBackupScheduleTimer) {
    clearInterval(activeBackupScheduleTimer);
    activeBackupScheduleTimer = null;
  }
}

function startBackupSchedule(intervalMs = 21600000, initialDelayMs = 15000) {
  stopBackupSchedule();
  // Defer initial backup slightly after boot so server.listen & /api/health stay responsive
  if (initialDelayMs > 0) {
    activeInitialBackupTimer = setTimeout(() => {
      activeInitialBackupTimer = null;
      runBackup(false).catch(err => logError('BackupSchedule', err));
    }, initialDelayMs);
  } else {
    runBackup(false).catch(err => logError('BackupSchedule', err));
  }
  activeBackupScheduleTimer = setInterval(
    () => runBackup(false).catch(err => logError('BackupSchedule', err)),
    intervalMs
  );
  return activeBackupScheduleTimer;
}

function syncBackupSchedule(enabled, intervalMs = 21600000, initialDelayMs = 15000) {
  if (!enabled) {
    stopBackupSchedule();
    return null;
  }
  if (!activeBackupScheduleTimer) {
    return startBackupSchedule(intervalMs, initialDelayMs);
  }
  return activeBackupScheduleTimer;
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

    // 8. Restore companion .attachments and .uploads atomically (with rollback on error)
    let companionRes = {
      attachmentsRestored: false,
      uploadsRestored: false,
      targetUploadsRoot: null,
    };
    if (!options.skipCompanionDirs) {
      companionRes = restoreCompanionDirsSync({
        srcBackupPath: srcPath,
        targetDbPath,
        uploadsDir: options.uploadsDir || null,
      });
    }

    return {
      success: true,
      rollbackPath,
      attachmentsRestored: companionRes.attachmentsRestored,
      uploadsRestored: companionRes.uploadsRestored,
    };
  } catch (err) {
    let finalErr = err;
    if (!swapped && (err.code === 'EBUSY' || err.code === 'EPERM')) {
      const lockErr = new Error('Database file is in use. Stop the SuperPOS server and retry.');
      lockErr.code = 'TARGET_IN_USE';
      finalErr = lockErr;
    } else if (swapped && (err.code === 'EBUSY' || err.code === 'EPERM')) {
      const lockErr = new Error(
        'Uploads/attachments directory is in use. Close any open file previews and retry.'
      );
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
        for (const suffix of ['-wal', '-shm']) {
          if (fs.existsSync(targetDbPath + suffix)) {
            fs.unlinkSync(targetDbPath + suffix);
          }
        }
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
  stopBackupSchedule,
  syncBackupSchedule,
  logError,
  restoreBackup,
  verifyBackupFile,
  hashFileSha256Sync,
  selectBackupsToKeep,
  getBackupStatus,
  waitForOffsiteIdle,
  rotateBackups,
  copyDirRecursiveAsync,
  get backupsDir() {
    return backupsDir;
  },
};
