const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const Database = require('better-sqlite3');
const { verifyBackupFile, restoreBackup } = require('../services/backupService');

function parseArgs(argv) {
  const args = {
    list: false,
    from: null,
    target: path.join(process.env.DATABASE_DIR || path.join(__dirname, '..'), 'database.sqlite'),
    port: process.env.PORT || 3000,
    skipHealthProbe: false,
    yes: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') args.list = true;
    else if (arg === '--from') args.from = argv[++i];
    else if (arg === '--target') args.target = argv[++i];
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

async function runRestoreCli(argsObj = null) {
  const args = argsObj || parseArgs(process.argv);

  if (args.list) {
    const backupsDir = path.join(__dirname, '..', 'backups');
    if (!fs.existsSync(backupsDir)) {
      console.log('No backups directory found.');
      return;
    }
    const files = fs
      .readdirSync(backupsDir)
      .filter(f => f.startsWith('superpos-') && f.endsWith('.db'))
      .map(f => path.join(backupsDir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

    for (const f of files) {
      const stats = fs.statSync(f);
      let manifestStatus = 'missing';
      const manifestPath = f + '.manifest.json';
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          const fileBuffer = fs.readFileSync(f);
          const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
          if (manifest.sha256 === sha256) manifestStatus = 'ok';
          else manifestStatus = 'sha-mismatch';
        } catch {
          manifestStatus = 'invalid';
        }
      }
      console.log(
        `${path.basename(f)} - Size: ${stats.size} - MTime: ${stats.mtime.toISOString()} - Manifest: ${manifestStatus}`
      );
    }
    return;
  }

  if (!args.from) {
    console.error('Missing --from <backup.db>');
    process.exit(1);
  }

  const src = path.resolve(args.from);
  const target = path.resolve(args.target);

  if (!fs.existsSync(src)) {
    console.log(`BACKUP_NOT_FOUND: ${src}`);
    process.exit(1);
  }

  if (src === target) {
    console.log(`SAME_FILE: source and target are the same path`);
    process.exit(1);
  }

  let verifyResult;
  try {
    verifyResult = verifyBackupFile(src, null, 0);
  } catch (err) {
    console.log(err.message);
    process.exit(1);
  }

  let manifestData = null;
  const manifestPath = src + '.manifest.json';
  if (fs.existsSync(manifestPath)) {
    try {
      manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      console.log('WARNING: manifest file is invalid JSON');
    }
    if (manifestData && manifestData.sha256 && manifestData.sha256 !== verifyResult.sha256) {
      console.log(
        `BACKUP_MANIFEST_MISMATCH: file sha256 ${verifyResult.sha256} != manifest ${manifestData.sha256}`
      );
      process.exit(1);
    }
  } else {
    console.log('WARNING: manifest file is missing');
  }

  const codeVersion = getMigrationsVersion();
  if (verifyResult.user_version > codeVersion) {
    console.log(
      `BACKUP_NEWER_THAN_CODE: backup user_version ${verifyResult.user_version} > code max migration ${codeVersion}`
    );
    process.exit(1);
  }

  if (!args.skipHealthProbe) {
    const isRunning = await checkServerRunning(args.port);
    if (isRunning) {
      console.log(`SERVER_RUNNING: A server responded at http://127.0.0.1:${args.port}/api/health`);
      process.exit(1);
    }
  }

  if (!args.yes) {
    console.log(`DRY RUN: Check passed for restoring ${src} to ${target}`);
    process.exit(0);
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
    const res = restoreBackup(src, target, { minBytes: 0 });
    console.log('Restore success!');
    console.log('Rollback path:', res.rollbackPath);
    console.log('Integrity check:', verifyResult.integrity);
    console.log('User version:', verifyResult.user_version);

    // Check foreign keys
    const destDb = new Database(target, { readonly: true });
    let fkViolations = 0;
    try {
      const fkCheck = destDb.pragma('foreign_key_check');
      fkViolations = Array.isArray(fkCheck) ? fkCheck.length : 0;
    } finally {
      destDb.close();
    }
    console.log('Foreign key check violations:', fkViolations);

    // Row counts
    if (manifestData && manifestData.rowCounts) {
      const destDb2 = new Database(target, { readonly: true });
      try {
        for (const [table, expectedCount] of Object.entries(manifestData.rowCounts)) {
          try {
            const row = destDb2.prepare(`SELECT COUNT(*) as c FROM "${table}"`).get();
            if (row.c === expectedCount) {
              console.log(`Table ${table}: MATCH (${row.c})`);
            } else {
              console.log(`Table ${table}: DIFF (expected ${expectedCount}, got ${row.c})`);
            }
          } catch {
            console.log(`Table ${table}: DIFF (could not query)`);
          }
        }
      } finally {
        destDb2.close();
      }
    }
    process.exit(0);
  } catch (err) {
    if (err && err.message && err.message.startsWith('EXIT_')) throw err;
    if (err.code === 'TARGET_IN_USE') {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Stop the SuperPOS server (close its window/service) and run again');
        console.error(err.message);
      }
    } else {
      if (process.env.NODE_ENV !== 'test') console.error('Restore failed:', err);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  runRestoreCli().catch(err => {
    console.error('Unhandled error:', err);
    process.exit(1);
  });
}

module.exports = { parseArgs, runRestoreCli };
