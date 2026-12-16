const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

function getNamedSecretPath(userDataDir, keyFileName) {
  if (!userDataDir || typeof userDataDir !== 'string') {
    throw new Error('userDataDir must be a non-empty string');
  }
  return path.join(userDataDir, 'secrets', keyFileName);
}

function getNamedEncryptedSecretPath(userDataDir, keyFileName) {
  return `${getNamedSecretPath(userDataDir, keyFileName)}.enc`;
}

/**
 * Returns the path to the desktop JWT secret file.
 * Stored at <userData>/secrets/jwt.key
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @returns {string} Absolute path to jwt.key
 */
function getSecretPath(userDataDir) {
  return getNamedSecretPath(userDataDir, 'jwt.key');
}

function getEncryptedSecretPath(userDataDir) {
  return getNamedEncryptedSecretPath(userDataDir, 'jwt.key');
}

/**
 * Returns the path to the desktop audit-chain HMAC key file.
 * Stored at <userData>/secrets/audit_chain.key
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @returns {string} Absolute path to audit_chain.key
 */
function getAuditChainKeyPath(userDataDir) {
  return getNamedSecretPath(userDataDir, 'audit_chain.key');
}

function getEncryptedAuditChainKeyPath(userDataDir) {
  return getNamedEncryptedSecretPath(userDataDir, 'audit_chain.key');
}

/**
 * Validates a secret string.
 * Must be a 64-character hexadecimal string after trimming whitespace.
 *
 * @param {string} raw - Key contents read from file or generated
 * @returns {string} Trimmed 64-character hexadecimal key
 */
function validateSecret(raw) {
  if (typeof raw !== 'string') {
    throw new Error('Secret content must be a string');
  }
  const trimmed = raw.trim();
  if (!HEX_KEY_REGEX.test(trimmed)) {
    throw new Error('Desktop JWT secret is malformed: must be exactly 64 hexadecimal characters');
  }
  return trimmed;
}

function ensureSecretsDir(secretsDir) {
  try {
    if (!fs.existsSync(secretsDir)) {
      fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
    }
  } catch (dirErr) {
    throw new Error(`Failed to create secrets directory at ${secretsDir}: ${dirErr.message}`);
  }
}

/**
 * Obtains or creates a persistent 64-hex secret under <userData>/secrets/.
 * Uses Electron safeStorage (DPAPI on Windows) when available, migrating any
 * legacy plaintext file cleanly and failing closed on I/O or decryption errors.
 */
function getOrCreateNamedDesktopSecret(userDataDir, { keyFileName, label }, options = {}) {
  const keyPath = getNamedSecretPath(userDataDir, keyFileName);
  const encPath = getNamedEncryptedSecretPath(userDataDir, keyFileName);
  const secretsDir = path.dirname(keyPath);
  const safeStorage = options && options.safeStorage;
  const canEncrypt =
    safeStorage &&
    typeof safeStorage.isEncryptionAvailable === 'function' &&
    safeStorage.isEncryptionAvailable() &&
    typeof safeStorage.encryptString === 'function' &&
    typeof safeStorage.decryptString === 'function';

  // Encrypted DPAPI / Keychain path when running under Electron safeStorage
  if (canEncrypt) {
    try {
      const encBuf = fs.readFileSync(encPath);
      return validateSecret(safeStorage.decryptString(encBuf));
    } catch (encErr) {
      if (encErr.code !== 'ENOENT') {
        throw new Error(`Failed to read or decrypt ${label} at ${encPath}: ${encErr.message}`);
      }
    }

    ensureSecretsDir(secretsDir);

    // Migrate legacy plaintext key file if present
    let secretToStore = null;
    try {
      const legacyPlain = fs.readFileSync(keyPath, 'utf8');
      secretToStore = validateSecret(legacyPlain);
    } catch (legacyErr) {
      if (legacyErr.code !== 'ENOENT') {
        throw new Error(`Failed to read legacy ${label} at ${keyPath}: ${legacyErr.message}`);
      }
    }

    if (!secretToStore) {
      secretToStore = crypto.randomBytes(32).toString('hex');
    }

    try {
      const encryptedBlob = safeStorage.encryptString(secretToStore);
      fs.writeFileSync(encPath, encryptedBlob, { flag: 'wx', mode: 0o600 });
      try {
        if (fs.existsSync(keyPath)) fs.unlinkSync(keyPath);
      } catch {
        /* best effort plaintext removal after encrypted persist */
      }
      return secretToStore;
    } catch (writeErr) {
      if (writeErr.code === 'EEXIST') {
        try {
          const encBuf = fs.readFileSync(encPath);
          return validateSecret(safeStorage.decryptString(encBuf));
        } catch (readErr) {
          throw new Error(
            `Encrypted ${label} already existed but could not be read: ${readErr.message}`
          );
        }
      }
      throw new Error(`Failed to persist encrypted ${label} to ${encPath}: ${writeErr.message}`);
    }
  }

  // Fallback / headless Node file store (<userData>/secrets/<keyFileName>)
  try {
    const existing = fs.readFileSync(keyPath, 'utf8');
    return validateSecret(existing);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw new Error(`Failed to read existing ${label} at ${keyPath}: ${err.message}`);
    }
  }

  ensureSecretsDir(secretsDir);
  const generatedKey = crypto.randomBytes(32).toString('hex');

  try {
    fs.writeFileSync(keyPath, generatedKey + '\n', { flag: 'wx', mode: 0o600 });
    return generatedKey;
  } catch (writeErr) {
    if (writeErr.code === 'EEXIST') {
      try {
        const existing = fs.readFileSync(keyPath, 'utf8');
        return validateSecret(existing);
      } catch (readErr) {
        throw new Error(`Existing ${label} could not be read after EEXIST: ${readErr.message}`);
      }
    }
    throw new Error(`Failed to persist ${label} to ${keyPath}: ${writeErr.message}`);
  }
}

/**
 * Obtains or creates a persistent JWT secret for packaged desktop execution.
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @param {{ safeStorage?: { isEncryptionAvailable?: () => boolean, encryptString: (s: string) => Buffer, decryptString: (b: Buffer) => string } }} [options]
 * @returns {string} 64-character hex JWT secret
 */
function getOrCreateDesktopJwtSecret(userDataDir, options = {}) {
  return getOrCreateNamedDesktopSecret(
    userDataDir,
    { keyFileName: 'jwt.key', label: 'desktop JWT secret' },
    options
  );
}

/**
 * Obtains or creates an independent persistent HMAC key (AUDIT_CHAIN_KEY) for
 * the sealed audit ledger in packaged desktop execution.
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @param {{ safeStorage?: { isEncryptionAvailable?: () => boolean, encryptString: (s: string) => Buffer, decryptString: (b: Buffer) => string } }} [options]
 * @returns {string} 64-character hex audit chain key
 */
function getOrCreateDesktopAuditChainKey(userDataDir, options = {}) {
  return getOrCreateNamedDesktopSecret(
    userDataDir,
    { keyFileName: 'audit_chain.key', label: 'desktop audit chain key' },
    options
  );
}

module.exports = {
  getSecretPath,
  getEncryptedSecretPath,
  getAuditChainKeyPath,
  getEncryptedAuditChainKeyPath,
  validateSecret,
  getOrCreateDesktopJwtSecret,
  getOrCreateDesktopAuditChainKey,
};
