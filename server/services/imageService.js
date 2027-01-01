const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sharp = require('sharp');

const MAX_DATA_URL_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

function detectImageMagicMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer.length >= 6) {
    const gifHeader = buffer.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') return 'image/gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function processImage(inputPath) {
  const parsedPath = path.parse(inputPath);
  const finalOutputPath = path.join(parsedPath.dir, parsedPath.name + '.webp');
  const tempOutputPath =
    inputPath === finalOutputPath
      ? path.join(parsedPath.dir, parsedPath.name + '.tmp.webp')
      : finalOutputPath;

  try {
    // Read into Buffer before calling sharp so libvips never retains an open Windows NTFS file handle (EBUSY)
    const inputBuffer = fs.readFileSync(inputPath);
    const detectedMime = detectImageMagicMime(inputBuffer);
    if (!detectedMime) {
      const sigErr = new Error('Invalid image file signature');
      sigErr.statusCode = 400;
      sigErr.code = 'INVALID_IMAGE_SIGNATURE';
      throw sigErr;
    }

    await sharp(inputBuffer)
      .resize({
        width: 400,
        height: 400,
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .webp({ quality: 90 })
      .toFile(tempOutputPath);

    if (tempOutputPath !== finalOutputPath) {
      fs.renameSync(tempOutputPath, finalOutputPath);
    } else if (inputPath !== finalOutputPath && fs.existsSync(inputPath)) {
      fs.unlinkSync(inputPath);
    }
    return finalOutputPath;
  } catch (err) {
    if (tempOutputPath !== finalOutputPath && fs.existsSync(tempOutputPath)) {
      try {
        fs.unlinkSync(tempOutputPath);
      } catch {
        /* ignore cleanup error */
      }
    }
    if (inputPath !== finalOutputPath && fs.existsSync(inputPath)) {
      try {
        fs.unlinkSync(inputPath);
      } catch {
        /* ignore cleanup error */
      }
    }
    if (process.env.NODE_ENV !== 'test') console.error('Image Processing Error:', err);
    throw err;
  }
}

/**
 * Validates and persists a `data:image/...;base64,...` string as a deduplicated
 * 400x400 WebP file inside `targetUploadsDir`, returning its `/uploads/<name>.webp` URL.
 */
async function persistDataUrlAsWebp(dataUrl, targetUploadsDir, prefix = 'prod') {
  const raw = String(dataUrl || '').trim();
  const match = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    const err = new Error('Invalid image data URL format');
    err.statusCode = 400;
    err.code = 'INVALID_IMAGE_DATA_URL';
    throw err;
  }

  const base64Clean = match[2].replace(/\s+/g, '');
  if (!base64Clean || base64Clean.length % 4 === 1) {
    const err = new Error('Invalid base64 image payload');
    err.statusCode = 400;
    err.code = 'INVALID_IMAGE_BASE64';
    throw err;
  }

  const buffer = Buffer.from(base64Clean, 'base64');
  if (buffer.length === 0) {
    const err = new Error('Empty image payload');
    err.statusCode = 400;
    err.code = 'EMPTY_IMAGE_PAYLOAD';
    throw err;
  }
  if (buffer.length > MAX_DATA_URL_IMAGE_BYTES) {
    const err = new Error('Image exceeds maximum allowed size (5MB)');
    err.statusCode = 400;
    err.code = 'IMAGE_TOO_LARGE';
    throw err;
  }

  const detectedMime = detectImageMagicMime(buffer);
  if (!detectedMime) {
    const err = new Error('Invalid image file signature');
    err.statusCode = 400;
    err.code = 'INVALID_IMAGE_SIGNATURE';
    throw err;
  }

  const safePrefix = String(prefix || 'prod').replace(/[^a-zA-Z0-9_-]/g, '') || 'prod';
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const fileName = `${safePrefix}-${hash}.webp`;

  if (!fs.existsSync(targetUploadsDir)) {
    fs.mkdirSync(targetUploadsDir, { recursive: true });
  }

  const finalPath = path.join(targetUploadsDir, fileName);
  if (fs.existsSync(finalPath)) {
    return `/uploads/${fileName}`;
  }

  const tempPath = path.join(
    targetUploadsDir,
    `${safePrefix}-${hash}-${process.pid}-${Date.now()}.tmp.webp`
  );
  try {
    await sharp(buffer)
      .resize({
        width: 400,
        height: 400,
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .webp({ quality: 84 })
      .toFile(tempPath);

    fs.renameSync(tempPath, finalPath);
    return `/uploads/${fileName}`;
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        /* ignore cleanup error */
      }
    }
    if (!err.statusCode) {
      err.statusCode = 400;
      err.code = 'IMAGE_DECODE_FAILED';
    }
    throw err;
  }
}

/**
 * Migrates any legacy inline `data:image/...` strings stored in `products.imageUrl`
 * into deduplicated WebP files inside `targetUploadsDir`.
 */
async function migrateInlineBase64ProductImages(dbInstance, targetUploadsDir) {
  let migratedCount = 0;
  let failedCount = 0;
  if (!dbInstance || !targetUploadsDir) {
    return { migratedCount, failedCount };
  }

  let rows = [];
  try {
    rows = dbInstance
      .prepare("SELECT id, imageUrl FROM products WHERE imageUrl LIKE 'data:image/%'")
      .all();
  } catch {
    return { migratedCount, failedCount };
  }

  const updateStmt = dbInstance.prepare(
    'UPDATE products SET imageUrl = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  );

  for (const row of rows) {
    try {
      const localUrl = await persistDataUrlAsWebp(row.imageUrl, targetUploadsDir, 'prod');
      updateStmt.run(localUrl, row.id);
      migratedCount++;
    } catch {
      failedCount++;
    }
  }

  return { migratedCount, failedCount };
}

module.exports = {
  MAX_DATA_URL_IMAGE_BYTES,
  detectImageMagicMime,
  processImage,
  persistDataUrlAsWebp,
  migrateInlineBase64ProductImages,
};
