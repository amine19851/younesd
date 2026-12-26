const fs = require('fs');
const path = require('path');

const MAX_MOBILE_APK_BYTES = 250 * 1024 * 1024; // 250 MB
const MIN_MOBILE_APK_BYTES = 64;
const ZIP_APK_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04

function resolveDownloadableApkPath(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const candidates = [];

  if (typeof safeEnv.SUPERPOS_APK_PATH === 'string' && safeEnv.SUPERPOS_APK_PATH.trim()) {
    candidates.push(safeEnv.SUPERPOS_APK_PATH.trim());
  }

  if (typeof safeEnv.SUPERPOS_USER_DATA_DIR === 'string' && safeEnv.SUPERPOS_USER_DATA_DIR.trim()) {
    candidates.push(path.join(safeEnv.SUPERPOS_USER_DATA_DIR.trim(), 'mobile', 'YounesPOS.apk'));
  }

  if (typeof safeEnv.DATABASE_DIR === 'string' && safeEnv.DATABASE_DIR.trim()) {
    candidates.push(path.join(safeEnv.DATABASE_DIR.trim(), 'mobile', 'YounesPOS.apk'));
  }

  candidates.push(
    path.join(__dirname, '..', '..', 'public', 'app.apk'),
    path.join(__dirname, '..', '..', 'release', 'YounesPOS.apk')
  );

  const rawResourcesPath =
    typeof safeEnv.SUPERPOS_RESOURCES_PATH === 'string' && safeEnv.SUPERPOS_RESOURCES_PATH.trim()
      ? safeEnv.SUPERPOS_RESOURCES_PATH.trim()
      : typeof process.resourcesPath === 'string' && process.resourcesPath.trim()
        ? process.resourcesPath.trim()
        : '';

  if (rawResourcesPath) {
    candidates.push(
      path.join(rawResourcesPath, 'YounesPOS.apk'),
      path.join(rawResourcesPath, 'app.apk')
    );
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore unreadable path
    }
  }
  return null;
}

function getDownloadableApkMeta(env = process.env) {
  const apkPath = resolveDownloadableApkPath(env);
  if (!apkPath) {
    return { available: false, sizeBytes: null, updatedAt: null };
  }
  try {
    const stat = fs.statSync(apkPath);
    if (!stat.isFile()) {
      return { available: false, sizeBytes: null, updatedAt: null };
    }
    return {
      available: true,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    };
  } catch {
    return { available: false, sizeBytes: null, updatedAt: null };
  }
}

/**
 * Validates and atomically installs a user-selected Android APK file into
 * `<userDataDir>/mobile/YounesPOS.apk`. Creates the temporary file inside
 * the destination directory to avoid cross-volume EXDEV rename failures on Windows.
 */
function installUserMobileApkFile(sourcePath, userDataDir, opts = {}) {
  const maxBytes =
    typeof opts.maxBytes === 'number' && opts.maxBytes > 0 ? opts.maxBytes : MAX_MOBILE_APK_BYTES;

  if (!sourcePath || typeof sourcePath !== 'string') {
    const err = new Error('INVALID_APK_FILE: مسار ملف التطبيق غير صالح');
    err.code = 'INVALID_APK_FILE';
    throw err;
  }
  if (!userDataDir || typeof userDataDir !== 'string' || !userDataDir.trim()) {
    const err = new Error('INVALID_USER_DATA_DIR: مجلد بيانات التطبيق غير صالح');
    err.code = 'INVALID_USER_DATA_DIR';
    throw err;
  }

  let stat;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    const err = new Error('INVALID_APK_FILE: الملف المحدد غير موجود أو لا يمكن قراءته');
    err.code = 'INVALID_APK_FILE';
    throw err;
  }

  if (!stat.isFile() || stat.size < MIN_MOBILE_APK_BYTES) {
    const err = new Error('INVALID_APK_FILE: الملف المحدد فارغ أو ليس ملف APK صالحاً');
    err.code = 'INVALID_APK_FILE';
    throw err;
  }

  if (stat.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    const err = new Error(
      `APK_TOO_LARGE: حجم الملف يتجاوز الحد الأقصى المسموح (${maxMb} ميجابايت)`
    );
    err.code = 'APK_TOO_LARGE';
    throw err;
  }

  // Verify ZIP/APK signature (PK\x03\x04)
  const header = Buffer.alloc(4);
  let fd;
  try {
    fd = fs.openSync(sourcePath, 'r');
    const bytesRead = fs.readSync(fd, header, 0, 4, 0);
    if (bytesRead < 4 || !header.subarray(0, 4).equals(ZIP_APK_MAGIC)) {
      const err = new Error(
        'INVALID_APK_SIGNATURE: الملف المحدد ليس حزمة أندرويد (APK) صالحة (ترويسة ZIP مفقودة)'
      );
      err.code = 'INVALID_APK_SIGNATURE';
      throw err;
    }
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }

  const mobileDir = path.join(userDataDir.trim(), 'mobile');
  fs.mkdirSync(mobileDir, { recursive: true });

  const finalPath = path.join(mobileDir, 'YounesPOS.apk');
  const tmpPath = path.join(
    mobileDir,
    `YounesPOS.apk.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  );

  try {
    fs.copyFileSync(sourcePath, tmpPath);
    const copiedStat = fs.statSync(tmpPath);
    if (copiedStat.size !== stat.size) {
      const err = new Error('APK_COPY_INCOMPLETE: تعذر نسخ ملف التطبيق بالكامل');
      err.code = 'APK_COPY_INCOMPLETE';
      throw err;
    }
    fs.renameSync(tmpPath, finalPath);
    const finalStat = fs.statSync(finalPath);
    return {
      success: true,
      sizeBytes: finalStat.size,
      updatedAt: finalStat.mtime.toISOString(),
    };
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

module.exports = {
  MAX_MOBILE_APK_BYTES,
  resolveDownloadableApkPath,
  getDownloadableApkMeta,
  installUserMobileApkFile,
};
