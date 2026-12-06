const fs = require('fs');
const path = require('path');

/**
 * Resolves companion `.attachments` and `.uploads` directories next to a backup file
 * (supporting both plain `.db` backups and `.spbak`/`.enc` encrypted copies).
 */
function resolveCompanionSourceDirs(backupFilePath) {
  const companionBase = String(backupFilePath)
    .replace(/\.spbak$/i, '')
    .replace(/\.enc$/i, '');
  const attDir = fs.existsSync(`${companionBase}.attachments`)
    ? `${companionBase}.attachments`
    : `${backupFilePath}.attachments`;
  const uploadsDir = fs.existsSync(`${companionBase}.uploads`)
    ? `${companionBase}.uploads`
    : `${backupFilePath}.uploads`;

  return {
    attDir: fs.existsSync(attDir) ? attDir : null,
    uploadsDir: fs.existsSync(uploadsDir) ? uploadsDir : null,
  };
}

/**
 * Resolves the target uploads root directory corresponding to a target SQLite database path.
 */
function resolveTargetUploadsRoot(targetDbPath, explicitUploadsDir = null) {
  if (explicitUploadsDir && String(explicitUploadsDir).trim()) {
    return path.resolve(String(explicitUploadsDir).trim());
  }
  if (process.env.UPLOADS_DIR && String(process.env.UPLOADS_DIR).trim()) {
    return path.resolve(String(process.env.UPLOADS_DIR).trim());
  }
  const serverRoot = path.resolve(__dirname, '..');
  const targetDir = path.dirname(path.resolve(targetDbPath));
  if (targetDir === serverRoot) {
    return path.resolve(serverRoot, '..', 'public', 'uploads');
  }
  return path.join(targetDir, 'uploads');
}

function copyDirRecursiveSync(srcDir, targetDir, excludeNames = new Set()) {
  if (!fs.existsSync(srcDir)) return 0;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  let copiedCount = 0;
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const srcEntry = path.join(srcDir, entry.name);
    const destEntry = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      const subCount = copyDirRecursiveSync(srcEntry, destEntry);
      copiedCount += subCount;
    } else if (entry.isFile()) {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      fs.copyFileSync(srcEntry, destEntry);
      copiedCount++;
    }
  }
  return copiedCount;
}

function rollbackAttachmentsSync(targetAttDir, attBackupDir) {
  try {
    if (fs.existsSync(targetAttDir)) {
      fs.rmSync(targetAttDir, { recursive: true, force: true });
    }
    if (attBackupDir && fs.existsSync(attBackupDir)) {
      fs.renameSync(attBackupDir, targetAttDir);
    }
  } catch {
    /* ignore attachments rollback failure */
  }
}

function rollbackUploadsSync(targetUploadsRoot, nonAttBackupDir, movedEntries) {
  try {
    if (fs.existsSync(targetUploadsRoot)) {
      for (const entry of fs.readdirSync(targetUploadsRoot)) {
        if (entry === 'attachments' || entry.startsWith('attachments-pre-restore-')) continue;
        fs.rmSync(path.join(targetUploadsRoot, entry), { recursive: true, force: true });
      }
    }
    for (const name of movedEntries) {
      const bk = path.join(nonAttBackupDir, name);
      if (fs.existsSync(bk)) {
        fs.renameSync(bk, path.join(targetUploadsRoot, name));
      }
    }
    if (nonAttBackupDir && fs.existsSync(nonAttBackupDir)) {
      fs.rmSync(nonAttBackupDir, { recursive: true, force: true });
    }
  } catch {
    /* ignore uploads rollback failure */
  }
}

/**
 * Atomically restores unencrypted companion `.attachments` and `.uploads` directories
 * with full rollback on error. Used synchronously by CLI & backupService.
 */
function restoreCompanionDirsSync({ srcBackupPath, targetDbPath, uploadsDir = null }) {
  const { attDir, uploadsDir: uploadsBackupSrc } = resolveCompanionSourceDirs(srcBackupPath);
  const targetUploadsRoot = resolveTargetUploadsRoot(targetDbPath, uploadsDir);
  if (!attDir && !uploadsBackupSrc) {
    return { attachmentsRestored: false, uploadsRestored: false, targetUploadsRoot };
  }

  const ts = Date.now();
  const targetAttDir = path.join(targetUploadsRoot, 'attachments');
  let attBackupDir = null;
  let attStaged = false;
  let attachmentsRestored = false;

  const nonAttBackupDir = path.join(path.dirname(targetUploadsRoot), `uploads-pre-restore-${ts}`);
  const movedEntries = [];
  let uploadsRestored = false;

  try {
    if (attDir) {
      fs.mkdirSync(targetUploadsRoot, { recursive: true });
      if (fs.existsSync(targetAttDir)) {
        attBackupDir = path.join(targetUploadsRoot, `attachments-pre-restore-${ts}`);
        fs.renameSync(targetAttDir, attBackupDir);
      }
      attStaged = true;
      copyDirRecursiveSync(attDir, targetAttDir);
      attachmentsRestored = true;
    }

    if (uploadsBackupSrc) {
      fs.mkdirSync(targetUploadsRoot, { recursive: true });
      const existingEntries = fs.readdirSync(targetUploadsRoot);
      for (const name of existingEntries) {
        if (name === 'attachments' || name.startsWith('attachments-pre-restore-')) continue;
        fs.mkdirSync(nonAttBackupDir, { recursive: true });
        fs.renameSync(path.join(targetUploadsRoot, name), path.join(nonAttBackupDir, name));
        movedEntries.push(name);
      }

      const incomingEntries = fs.readdirSync(uploadsBackupSrc, { withFileTypes: true });
      for (const entry of incomingEntries) {
        if (entry.name === 'attachments') continue;
        const srcEntry = path.join(uploadsBackupSrc, entry.name);
        if (entry.isDirectory()) {
          copyDirRecursiveSync(srcEntry, path.join(targetUploadsRoot, entry.name));
        } else if (entry.isFile()) {
          fs.copyFileSync(srcEntry, path.join(targetUploadsRoot, entry.name));
        }
      }
      uploadsRestored = true;
    }

    if (attBackupDir && fs.existsSync(attBackupDir)) {
      fs.rmSync(attBackupDir, { recursive: true, force: true });
    }
    if (fs.existsSync(nonAttBackupDir)) {
      fs.rmSync(nonAttBackupDir, { recursive: true, force: true });
    }

    return { attachmentsRestored, uploadsRestored, targetUploadsRoot };
  } catch (err) {
    if (uploadsBackupSrc) {
      rollbackUploadsSync(targetUploadsRoot, nonAttBackupDir, movedEntries);
    }
    if (attStaged) {
      rollbackAttachmentsSync(targetAttDir, attBackupDir);
    }
    throw err;
  }
}

/**
 * Async companion restore supporting optional encrypted `.spbak` entries (used by Electron GUI).
 */
async function restoreCompanionDirsAsync({
  srcBackupPath,
  targetUploadsRoot,
  isEncrypted = false,
  passphrase = '',
  decryptFileFn = null,
}) {
  const { attDir, uploadsDir: uploadsBackupSrc } = resolveCompanionSourceDirs(srcBackupPath);
  if (!attDir && !uploadsBackupSrc) {
    return { attachmentsRestored: false, uploadsRestored: false, targetUploadsRoot };
  }

  const copyDirRecursive = async (srcDir, destDir) => {
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcEntry = path.join(srcDir, entry.name);
      if (entry.isDirectory()) {
        await copyDirRecursive(srcEntry, path.join(destDir, entry.name));
      } else if (entry.isFile()) {
        if (isEncrypted && entry.name.endsWith('.spbak') && passphrase && decryptFileFn) {
          const outName = entry.name.replace(/\.spbak$/i, '');
          await decryptFileFn(srcEntry, path.join(destDir, outName), passphrase);
        } else {
          fs.copyFileSync(srcEntry, path.join(destDir, entry.name));
        }
      }
    }
  };

  const ts = Date.now();
  const targetAttDir = path.join(targetUploadsRoot, 'attachments');
  let attBackupDir = null;
  let attStaged = false;
  let attachmentsRestored = false;

  const nonAttBackupDir = path.join(path.dirname(targetUploadsRoot), `uploads-pre-restore-${ts}`);
  const movedEntries = [];
  let uploadsRestored = false;

  try {
    if (attDir) {
      fs.mkdirSync(targetUploadsRoot, { recursive: true });
      if (fs.existsSync(targetAttDir)) {
        attBackupDir = path.join(targetUploadsRoot, `attachments-pre-restore-${ts}`);
        fs.renameSync(targetAttDir, attBackupDir);
      }
      attStaged = true;
      await copyDirRecursive(attDir, targetAttDir);
      attachmentsRestored = true;
    }

    if (uploadsBackupSrc) {
      fs.mkdirSync(targetUploadsRoot, { recursive: true });
      const existingEntries = fs.readdirSync(targetUploadsRoot);
      for (const name of existingEntries) {
        if (name === 'attachments' || name.startsWith('attachments-pre-restore-')) continue;
        fs.mkdirSync(nonAttBackupDir, { recursive: true });
        fs.renameSync(path.join(targetUploadsRoot, name), path.join(nonAttBackupDir, name));
        movedEntries.push(name);
      }
      const incomingEntries = fs.readdirSync(uploadsBackupSrc, { withFileTypes: true });
      for (const entry of incomingEntries) {
        if (entry.name === 'attachments') continue;
        const srcEntry = path.join(uploadsBackupSrc, entry.name);
        if (entry.isDirectory()) {
          await copyDirRecursive(srcEntry, path.join(targetUploadsRoot, entry.name));
        } else if (entry.isFile()) {
          if (isEncrypted && entry.name.endsWith('.spbak') && passphrase && decryptFileFn) {
            const outName = entry.name.replace(/\.spbak$/i, '');
            await decryptFileFn(srcEntry, path.join(targetUploadsRoot, outName), passphrase);
          } else {
            fs.copyFileSync(srcEntry, path.join(targetUploadsRoot, entry.name));
          }
        }
      }
      uploadsRestored = true;
    }

    if (attBackupDir && fs.existsSync(attBackupDir)) {
      fs.rmSync(attBackupDir, { recursive: true, force: true });
    }
    if (fs.existsSync(nonAttBackupDir)) {
      fs.rmSync(nonAttBackupDir, { recursive: true, force: true });
    }

    return { attachmentsRestored, uploadsRestored, targetUploadsRoot };
  } catch (err) {
    if (uploadsBackupSrc) {
      rollbackUploadsSync(targetUploadsRoot, nonAttBackupDir, movedEntries);
    }
    if (attStaged) {
      rollbackAttachmentsSync(targetAttDir, attBackupDir);
    }
    throw err;
  }
}

module.exports = {
  resolveCompanionSourceDirs,
  resolveTargetUploadsRoot,
  copyDirRecursiveSync,
  restoreCompanionDirsSync,
  restoreCompanionDirsAsync,
};
