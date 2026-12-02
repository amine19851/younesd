const fs = require('fs');
const crypto = require('crypto');
const util = require('util');
const { pipeline } = require('stream/promises');

const scryptAsync = util.promisify(crypto.scrypt);

const MAGIC_HEADER = Buffer.from('SPBAK1', 'ascii'); // 6 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const AUTH_TAG_LEN = 16;
const HEADER_LEN = MAGIC_HEADER.length + SALT_LEN + IV_LEN; // 34 bytes
const MIN_ENCRYPTED_SIZE = HEADER_LEN + AUTH_TAG_LEN;

async function deriveBackupKey(passphrase, salt, minLength = 8) {
  if (typeof passphrase !== 'string' || passphrase.length < minLength) {
    const err = new Error(`كلمة مرور تشفير النسخة الاحتياطية يجب أن لا تقل عن ${minLength} أحرف`);
    err.code = 'INVALID_BACKUP_PASSPHRASE';
    throw err;
  }
  return scryptAsync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

async function isEncryptedBackupFile(filePath) {
  let fh;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const head = Buffer.alloc(MAGIC_HEADER.length);
    const { bytesRead } = await fh.read(head, 0, MAGIC_HEADER.length, 0);
    return bytesRead === MAGIC_HEADER.length && head.equals(MAGIC_HEADER);
  } catch {
    return false;
  } finally {
    if (fh) await fh.close();
  }
}

/**
 * Encrypts a backup file using AES-256-GCM streaming cipher.
 * Layout: [MAGIC 6B][SALT 16B][IV 12B][CIPHERTEXT ...][AUTH_TAG 16B]
 */
async function encryptBackupFile(srcPlainPath, destEncryptedPath, passphrase) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = await deriveBackupKey(passphrase, salt, 8);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const writeStream = fs.createWriteStream(destEncryptedPath);
  const readStream = fs.createReadStream(srcPlainPath);

  const header = Buffer.concat([MAGIC_HEADER, salt, iv]);
  await new Promise((resolve, reject) => {
    writeStream.once('error', reject);
    writeStream.write(header, err => (err ? reject(err) : resolve()));
  });

  await pipeline(readStream, cipher, writeStream, { end: false });
  const authTag = cipher.getAuthTag();
  await new Promise((resolve, reject) => {
    writeStream.end(authTag, err => (err ? reject(err) : resolve()));
  });

  return { encryptedPath: destEncryptedPath };
}

/**
 * Decrypts a SPBAK1 AES-256-GCM backup file and verifies the authentication tag.
 * Removes partial plaintext output automatically if passphrase is wrong or data is tampered.
 */
async function decryptBackupFile(srcEncryptedPath, destPlainPath, passphrase) {
  const stats = await fs.promises.stat(srcEncryptedPath);
  if (stats.size < MIN_ENCRYPTED_SIZE) {
    const err = new Error('ملف النسخة المشفرة تالف أو غير مكتمل');
    err.code = 'INVALID_ENCRYPTED_BACKUP';
    throw err;
  }

  let fh;
  let headerBuf;
  let authTag;
  try {
    fh = await fs.promises.open(srcEncryptedPath, 'r');
    headerBuf = Buffer.alloc(HEADER_LEN);
    const hRes = await fh.read(headerBuf, 0, HEADER_LEN, 0);
    if (hRes.bytesRead !== HEADER_LEN || !headerBuf.subarray(0, 6).equals(MAGIC_HEADER)) {
      const err = new Error('تنسيق ملف النسخة الاحتياطية المشفرة غير مدعوم');
      err.code = 'INVALID_ENCRYPTED_BACKUP';
      throw err;
    }
    authTag = Buffer.alloc(AUTH_TAG_LEN);
    const tagRes = await fh.read(authTag, 0, AUTH_TAG_LEN, stats.size - AUTH_TAG_LEN);
    if (tagRes.bytesRead !== AUTH_TAG_LEN) {
      const err = new Error('توقيع التحقق للملف المشفر مفقود');
      err.code = 'INVALID_ENCRYPTED_BACKUP';
      throw err;
    }
  } finally {
    if (fh) await fh.close();
  }

  const salt = headerBuf.subarray(6, 6 + SALT_LEN);
  const iv = headerBuf.subarray(6 + SALT_LEN, HEADER_LEN);
  // Keep 4-char compatibility when decrypting historical encrypted backups
  const key = await deriveBackupKey(passphrase, salt, 4);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const cipherStart = HEADER_LEN;
  const cipherEnd = stats.size - AUTH_TAG_LEN - 1;

  try {
    if (cipherEnd < cipherStart) {
      decipher.final();
      await fs.promises.writeFile(destPlainPath, Buffer.alloc(0));
    } else {
      const readStream = fs.createReadStream(srcEncryptedPath, {
        start: cipherStart,
        end: cipherEnd,
      });
      const writeStream = fs.createWriteStream(destPlainPath);
      await pipeline(readStream, decipher, writeStream);
    }
    return { plainPath: destPlainPath };
  } catch (err) {
    try {
      await fs.promises.unlink(destPlainPath);
    } catch {
      /* ignore cleanup error */
    }
    const authErr = new Error('كلمة مرور فك التشفير غير صحيحة أو أن الملف تالف');
    authErr.code = 'BACKUP_DECRYPT_FAILED';
    authErr.cause = err;
    throw authErr;
  }
}

module.exports = {
  MAGIC_HEADER,
  encryptBackupFile,
  decryptBackupFile,
  isEncryptedBackupFile,
};
