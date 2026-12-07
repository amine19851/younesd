const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const {
  verifyBackupFile,
  restoreBackup,
  hashFileSha256Sync,
} = require('../services/backupService');
const { isEncryptedBackupFile, decryptBackupFile } = require('../services/backupCrypto');
const {
  resolveTargetUploadsRoot,
  restoreCompanionDirsAsync,
} = require('../services/backupCompanionHelper');
const { backupsDir: defaultBackupsDir } = require('../config/paths');

function parseArgs(argv) {
  const baseDir = process.env.DATABASE_DIR
    ? path.resolve(process.env.DATABASE_DIR)
    : path.join(__dirname, '..');
  const args = {
    list: false,
    from: null,
    target: path.join(baseDir, 'database.sqlite'),
    uploadsDir: process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : null,
    passphrase: null,
    port: process.env.PORT || 3000,
    skipHealthProbe: false,
    yes: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') args.list = true;
    else if (arg === '--from') args.from = argv[++i];
    else if (arg === '--target') args.target = argv[++i];
    else if (arg === '--uploads-dir') args.uploadsDir = argv[++i];
    else if (arg === '--passphrase') args.passphrase = argv[++i];
    else if (arg.startsWith('--passphrase=')) args.passphrase = arg.slice('--passphrase='.length);
    else if (arg === '--port') args.port = parseInt(argv[++i], 10);
    else if (arg === '--skip-health-probe') args.skipHealthProbe = true;
    else if (arg === '--yes') args.yes = true;
  }
  return args;
}

function checkServerRunning(port) {
  return new Promise(resolve => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, _res => {
      resolve(true); // Any response means it's running
    });
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => {
      resolve(false); // ECONNREFUSED or similar
    });
  });
}

function getMigrationsVersion() {
  const migrationsDir = path.join(__dirname, '..', 'migrations');
  if (!fs.existsSync(migrationsDir)) return 0;

  let highest = 0;
  const files = fs.readdirSync(migrationsDir);
  for (const f of files) {
    const match = f.match(/^(\d+)_/);
    if (match) {
      const v = parseInt(match[1], 10);
      if (v > highest) highest = v;
    }
  }
  return highest;
}

async function runRestoreCli(argsObj = null, io = { log: console.log, error: console.error }) {
  const args = argsObj || parseArgs(process.argv);

  if (args.list) {
    const resolvedBackupsDir = process.env.DATABASE_DIR
      ? path.join(path.resolve(process.env.DATABASE_DIR), 'backups')
      : defaultBackupsDir;
    if (!fs.existsSync(resolvedBackupsDir)) {
      io.log('No backups directory found.');
      return { exitCode: 0, code: 'OK' };
    }
    const files = fs
      .readdirSync(resolvedBackupsDir)
      .filter(f => f.startsWith('superpos-') && (/\.db$/.test(f) || /\.db\.spbak$/i.test(f)))
      .map(f => path.join(resolvedBackupsDir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

    for (const f of files) {
      const stats = fs.statSync(f);
      const isSpbak = /\.spbak$/i.test(f);
      let manifestStatus = 'missing';
      const manifestPath = fs.existsSync(f + '.manifest.json')
        ? f + '.manifest.json'
        : isSpbak
          ? f.replace(/\.spbak$/i, '') + '.manifest.json'
          : f + '.manifest.json';
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (isSpbak || manifest.encrypted) {
            manifestStatus = manifest.sha256 ? 'encrypted-ok' : 'encrypted';
          } else {
            const sha256 = hashFileSha256Sync(f);
            if (manifest.sha256 === sha256) manifestStatus = 'ok';
            else manifestStatus = 'sha-mismatch';
          }
        } catch {
          manifestStatus = 'invalid';
        }
      }
      io.log(
        `${path.basename(f)} - Size: ${stats.size} - MTime: ${stats.mtime.toISOString()} - Manifest: ${manifestStatus}`
      );
    }
    return { exitCode: 0, code: 'OK' };
  }

  if (!args.from) {
    io.error('USAGE: Missing --from <backup.db|.spbak> [--passphrase <password>]');
    return { exitCode: 1, code: 'USAGE' };
  }

  const src = path.resolve(args.from);
  const target = path.resolve(args.target);

  if (!fs.existsSync(src)) {
    io.error(`BACKUP_NOT_FOUND: ${src}`);
    return { exitCode: 1, code: 'BACKUP_NOT_FOUND' };
  }

  if (src === target) {
    io.error(`SAME_FILE: source and target are the same path`);
    return { exitCode: 1, code: 'SAME_FILE' };
  }

  const passphrase = typeof args.passphrase === 'string' ? args.passphrase : '';
  const isEncrypted = await isEncryptedBackupFile(src);
  let decryptedTempPath = null;
  let effectiveBackupPath = src;

  if (isEncrypted) {
    if (!passphrase) {
      io.error(
        'ENCRYPTED_BACKUP_PASSWORD_REQUIRED: Encrypted backup (.spbak) requires --passphrase <password>'
      );
      return { exitCode: 1, code: 'ENCRYPTED_BACKUP_PASSWORD_REQUIRED' };
    }
    decryptedTempPath = path.join(
      os.tmpdir(),
      `superpos-cli-restore-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.sqlite`
    );
    try {
      await decryptBackupFile(src, decryptedTempPath, passphrase);
      effectiveBackupPath = decryptedTempPath;
    } catch (err) {
      const code = err?.code || 'BACKUP_DECRYPT_FAILED';
      io.error(`${code}: ${err.message}`);
      return { exitCode: 1, code };
    }
  }

  try {
    let verifyResult;
    try {
      verifyResult = verifyBackupFile(effectiveBackupPath, null, 0);
    } catch (err) {
      io.error(`BACKUP_INVALID: ${err.message}`);
      return { exitCode: 1, code: 'BACKUP_INVALID' };
    }

    let manifestData = null;
    const directManifestPath = src + '.manifest.json';
    const strippedManifestPath = src.replace(/\.(spbak|enc)$/i, '') + '.manifest.json';
    const manifestPath = fs.existsSync(directManifestPath)
      ? directManifestPath
      : fs.existsSync(strippedManifestPath)
        ? strippedManifestPath
        : directManifestPath;
    if (fs.existsSync(manifestPath)) {
      try {
        manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch {
        io.log('WARNING: manifest file is invalid JSON');
      }
      if (manifestData && manifestData.sha256 && manifestData.sha256 !== verifyResult.sha256) {
        io.error(
          `BACKUP_MANIFEST_MISMATCH: file sha256 ${verifyResult.sha256} != manifest ${manifestData.sha256}`
        );
        return { exitCode: 1, code: 'BACKUP_MANIFEST_MISMATCH' };
      }
    } else {
      io.log('WARNING: manifest file is missing');
    }

    const codeVersion = getMigrationsVersion();
    if (verifyResult.user_version > codeVersion) {
      io.error(
        `BACKUP_NEWER_THAN_CODE: backup user_version ${verifyResult.user_version} > code max migration ${codeVersion}`
      );
      return { exitCode: 1, code: 'BACKUP_NEWER_THAN_CODE' };
    }

    if (!args.skipHealthProbe) {
      const isRunning = await checkServerRunning(args.port);
      if (isRunning) {
        io.error(`SERVER_RUNNING: A server responded at http://127.0.0.1:${args.port}/api/health`);
        return { exitCode: 1, code: 'SERVER_RUNNING' };
      }
    }

    if (!args.yes) {
      io.log(`DRY_RUN_OK: Check passed for restoring ${src} to ${target}`);
      return { exitCode: 0, code: 'DRY_RUN_OK' };
    }

    const timestamp = Date.now();
    if (fs.existsSync(target)) {
      try {
        const tgtDb = new Database(target);
        tgtDb.pragma('wal_checkpoint(TRUNCATE)');
        tgtDb.close();
      } catch {
        // Best effort copy WAL
        const walPath = `${target}-wal`;
        if (fs.existsSync(walPath)) {
          try {
            fs.copyFileSync(walPath, `${target}.rollback-wal-${timestamp}`);
          } catch {
            /* ignored */
          }
        }
      }
    }

    try {
      const resolvedUploadsDir = args.uploadsDir ? path.resolve(args.uploadsDir) : null;
      const res = restoreBackup(effectiveBackupPath, target, {
        minBytes: 0,
        uploadsDir: resolvedUploadsDir,
        skipCompanionDirs: isEncrypted,
      });

      if (isEncrypted) {
        try {
          const compRes = await restoreCompanionDirsAsync({
            srcBackupPath: src,
            targetUploadsRoot: resolveTargetUploadsRoot(target, resolvedUploadsDir),
            isEncrypted: true,
            passphrase,
            decryptFileFn: decryptBackupFile,
          });
          res.attachmentsRestored = compRes.attachmentsRestored;
          res.uploadsRestored = compRes.uploadsRestored;
        } catch (compErr) {
          if (res.rollbackPath && fs.existsSync(res.rollbackPath)) {
            try {
              for (const suffix of ['-wal', '-shm']) {
                if (fs.existsSync(target + suffix)) fs.unlinkSync(target + suffix);
              }
              fs.renameSync(res.rollbackPath, target);
            } catch {
              /* ignore DB rollback error */
            }
          }
          throw compErr;
        }
      }

      io.log('Restore success!');
      io.log('Rollback path:', res.rollbackPath);
      if (res.attachmentsRestored) io.log('Companion attachments restored.');
      if (res.uploadsRestored) io.log('Companion uploads restored.');
      io.log('Integrity check:', verifyResult.integrity);
      io.log('User version:', verifyResult.user_version);

      // Check foreign keys
      const destDb = new Database(target, { readonly: true });
      let fkViolations = 0;
      try {
        const fkCheck = destDb.pragma('foreign_key_check');
        fkViolations = Array.isArray(fkCheck) ? fkCheck.length : 0;
      } finally {
        destDb.close();
      }
      io.log('Foreign key check violations:', fkViolations);

      // Row counts
      if (manifestData && manifestData.rowCounts) {
        const destDb2 = new Database(target, { readonly: true });
        try {
          for (const [table, expectedCount] of Object.entries(manifestData.rowCounts)) {
            try {
              const row = destDb2.prepare(`SELECT COUNT(*) as c FROM "${table}"`).get();
              if (row.c === expectedCount) {
                io.log(`Table ${table}: MATCH (${row.c})`);
              } else {
                io.log(`Table ${table}: DIFF (expected ${expectedCount}, got ${row.c})`);
              }
            } catch {
              io.log(`Table ${table}: DIFF (could not query)`);
            }
          }
        } finally {
          destDb2.close();
        }
      }
      return { exitCode: 0, code: 'OK' };
    } catch (err) {
      if (err.code === 'TARGET_IN_USE') {
        io.error(
          'TARGET_IN_USE: Stop the SuperPOS server (close its window/service) and run again. ' +
            err.message
        );
        return { exitCode: 1, code: 'TARGET_IN_USE' };
      } else {
        io.error(`RESTORE_FAILED: ${err.message}`);
        return { exitCode: 1, code: 'RESTORE_FAILED' };
      }
    }
  } finally {
    if (decryptedTempPath && fs.existsSync(decryptedTempPath)) {
      try {
        fs.unlinkSync(decryptedTempPath);
      } catch {
        /* ignore */
      }
    }
  }
}

if (require.main === module) {
  runRestoreCli()
    .then(result => {
      process.exit(result.exitCode);
    })
    .catch(err => {
      console.error('RESTORE_FAILED: Unhandled error:', err);
      process.exit(1);
    });
}

module.exports = { parseArgs, runRestoreCli };
