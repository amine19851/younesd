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

const storage = multer.diskStorage({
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

module.exports = { upload, ALLOWED_IMAGE_MIME_TYPES, ALLOWED_IMAGE_EXTENSIONS };
