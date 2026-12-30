#!/usr/bin/env node
/**
 * Bundled-Node helper executed by Electron main process during atomic Go-Live / Factory Reset.
 * Runs under the same Node ABI as better-sqlite3, creates the mandatory pre-reset backup,
 * builds & verifies the clean staging database, and emits a single JSON result to stdout.
 */
const fs = require('fs');
const {
  createPreGoLiveBackup,
  buildCleanGoLiveDatabase,
  cleanupUploadsForGoLive,
  pruneOldBackupsForFactoryWipe,
} = require('../services/goLiveResetService');

function readPayloadFromStdin() {
  const raw = fs.readFileSync(0, 'utf8');
  if (!raw || !raw.trim()) {
    throw new Error('Missing JSON payload on stdin');
  }
  return JSON.parse(raw);
}

try {
  const payload = readPayloadFromStdin();
  const action = payload.action || 'prepare';

  if (action === 'prepare') {
    const {
      sourceDbPath,
      stagingDbPath,
      backupsDir,
      uploadsDir,
      mode,
      options = {},
      actor = 'admin',
      actorId = null,
      allowOverrideLock = false,
    } = payload;

    // 1. Mandatory pre-reset backup (VACUUM INTO + SHA-256 manifest + companion uploads/attachments)
    const backupInfo = createPreGoLiveBackup({
      sourceDbPath,
      backupsDir,
      uploadsDir,
    });

    // 2. Build & verify brand-new staging SQLite DB with fresh migrations + Genesis audit_log row
    const buildInfo = buildCleanGoLiveDatabase({
      sourceDbPath,
      targetDbPath: stagingDbPath,
      mode,
      options,
      actor,
      actorId,
      preResetBackupFile: backupInfo.backupPath,
      auditChainKey: process.env.AUDIT_CHAIN_KEY,
      allowOverrideLock: Boolean(allowOverrideLock),
    });

    process.stdout.write(
      JSON.stringify({
        ok: true,
        backupPath: backupInfo.backupPath,
        backupFileName: backupInfo.backupFileName,
        stagingDbPath: buildInfo.targetDbPath,
        mode: buildInfo.mode,
        dbEpoch: buildInfo.dbEpoch,
        keptImageNames: buildInfo.keptImageNames,
        preservedCounts: buildInfo.preservedCounts,
      }) + '\n'
    );
    process.exit(0);
  } else if (action === 'post-swap-cleanup') {
    const {
      uploadsDir,
      backupsDir,
      keepBackupPath,
      mode,
      keepProducts = true,
      keptImageNames = [],
      deleteOldBackups = false,
    } = payload;

    const uploadsCleanup = cleanupUploadsForGoLive({
      uploadsDir,
      mode,
      keepProducts,
      keptImageNames,
    });

    const backupsCleanup =
      mode === 'factory_wipe' && deleteOldBackups
        ? pruneOldBackupsForFactoryWipe({ backupsDir, keepBackupPath })
        : { removedCount: 0, removed: [] };

    process.stdout.write(
      JSON.stringify({
        ok: true,
        uploadsCleanup,
        backupsCleanup,
      }) + '\n'
    );
    process.exit(0);
  } else {
    throw new Error(`Unknown action: ${action}`);
  }
} catch (err) {
  process.stderr.write(
    JSON.stringify({
      ok: false,
      code: err?.code || 'GOLIVE_RESET_FAILED',
      error: err?.message || String(err),
    }) + '\n'
  );
  process.exit(1);
}
