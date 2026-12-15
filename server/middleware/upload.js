const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { uploadsDir } = require('../config/paths');

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

const MIME_BY_EXTENSION = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function startsWith(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const SNIFFERS = [
  { mime: 'image/png', test: buffer => startsWith(buffer, PNG_SIGNATURE) },
  { mime: 'image/jpeg', test: buffer => startsWith(buffer, JPEG_SIGNATURE) },
  {
    mime: 'image/gif',
    test: buffer =>
      buffer.length >= 6 &&
      buffer
        .slice(0, 6)
        .toString('latin1')
        .match(/^GIF8[79]a$/),
  },
  {
    mime: 'image/webp',
    test: buffer =>
      buffer.length >= 12 &&
      buffer.slice(0, 4).toString('latin1') === 'RIFF' &&
      buffer.slice(8, 12).toString('latin1') === 'WEBP',
  },
];

/**
 * Sniff the real container format from the leading bytes of a file.
 * Returns the detected MIME type or null when nothing matches.
 */
function sniffImageMime(header) {
  if (!Buffer.isBuffer(header) || header.length < 3) return null;
  for (const sniffer of SNIFFERS) {
    if (sniffer.test(header)) return sniffer.mime;
  }
  return null;
}

const HEADER_BYTES = 16;

async function readHeader(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_BYTES, 0);
    return buffer.slice(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function invalidContentError(declaredMime, detectedMime) {
  const err = new Error(
    'محتوى الملف لا يطابق نوعه المصرّح به. يُسمح فقط بالصور الحقيقية (JPG/PNG/WebP/GIF).'
  );
  err.code = 'INVALID_FILE_CONTENT';
  err.statusCode = 400;
  err.details = { declaredMime: declaredMime || null, detectedMime: detectedMime || null };
  return err;
}

const baseStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    if (!fs.existsSync(uploadsDir)) {
      try {
        fs.mkdirSync(uploadsDir, { recursive: true });
      } catch (err) {
        console.warn(`[upload] mkdir error: ${err.message}`);
      }
    }
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const rawExt = path.extname(path.basename(String(file.originalname || ''))).toLowerCase();
    const safeExt = ALLOWED_IMAGE_EXTENSIONS.has(rawExt) ? rawExt : '';
    cb(null, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
  },
});

// P1-3: the client-declared MIME type and the file extension are only hints.
// After the bytes land in the temp upload file we sniff the real magic bytes and
// reject (deleting the file) when the content is not a real image of that type.
function createMagicByteStorage() {
  return {
    _handleFile(req, file, callback) {
      baseStorage._handleFile(req, file, async (err, info) => {
        if (err) return callback(err);
        try {
          const header = await readHeader(info.path);
          const detected = sniffImageMime(header);
          const declared = String(file.mimetype || '').toLowerCase();
          const declaredExtMime = MIME_BY_EXTENSION[path.extname(info.path).toLowerCase()];

          if (
            !detected ||
            detected !== declared ||
            (declaredExtMime && detected !== declaredExtMime)
          ) {
            await fs.promises.unlink(info.path).catch(() => {});
            return callback(invalidContentError(declared, detected));
          }
          // Trust the sniffed type from here on, never the client header.
          file.mimetype = detected;
          return callback(null, info);
        } catch (readErr) {
          await fs.promises.unlink(info.path).catch(() => {});
          const wrapped = new Error('تعذّر التحقق من محتوى الملف المرفوع.');
          wrapped.code = 'UPLOAD_VALIDATION_FAILED';
          wrapped.statusCode = 400;
          wrapped.cause = readErr;
          return callback(wrapped);
        }
      });
    },
    _removeFile(req, file, callback) {
      baseStorage._removeFile(req, file, callback);
    },
  };
}

const storage = createMagicByteStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per image
    files: 50,
  },
  fileFilter: function (req, file, cb) {
    const mime = String(file?.mimetype || '').toLowerCase();
    const ext = path.extname(path.basename(String(file?.originalname || ''))).toLowerCase();
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime) || (ext && !ALLOWED_IMAGE_EXTENSIONS.has(ext))) {
      const err = new Error('نوع الملف غير مدعوم. يُسمح فقط برفع الصور (JPG/PNG/WebP/GIF).');
      err.code = 'INVALID_FILE_TYPE';
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  },
});

module.exports = {
  upload,
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_IMAGE_EXTENSIONS,
  sniffImageMime,
};
