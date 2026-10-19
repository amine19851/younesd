const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

/**
 * Returns the path to the desktop JWT secret file.
 * Stored at <userData>/secrets/jwt.key
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @returns {string} Absolute path to jwt.key
 */
function getSecretPath(userDataDir) {
  if (!userDataDir || typeof userDataDir !== 'string') {
    throw new Error('userDataDir must be a non-empty string');
  }
  return path.join(userDataDir, 'secrets', 'jwt.key');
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

/**
 * Obtains or creates a persistent JWT secret for packaged desktop execution.
 * Fails closed on any error; never falls back to an unpersisted ephemeral key.
 *
 * @param {string} userDataDir - Base Electron userData directory
 * @returns {string} 64-character hex JWT secret
 */
function getOrCreateDesktopJwtSecret(userDataDir) {
  const keyPath = getSecretPath(userDataDir);
  const secretsDir = path.dirname(keyPath);

  // 1. Try to read existing key first
  try {
    const existing = fs.readFileSync(keyPath, 'utf8');
    return validateSecret(existing);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Unreadable, permission denied, or other filesystem failure -> fail closed
      throw new Error(`Failed to read existing desktop JWT secret at ${keyPath}: ${err.message}`);
    }
  }

  // 2. Key genuinely does not exist (ENOENT): create directory and generate key
  try {
    if (!fs.existsSync(secretsDir)) {
      fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
    }
  } catch (dirErr) {
    throw new Error(`Failed to create secrets directory at ${secretsDir}: ${dirErr.message}`);
  }

  const generatedKey = crypto.randomBytes(32).toString('hex');

  // 3. Exclusive write (flag 'wx') with requested 0600 mode
  try {
    fs.writeFileSync(keyPath, generatedKey + '\n', { flag: 'wx', mode: 0o600 });
    return generatedKey;
  } catch (writeErr) {
    if (writeErr.code === 'EEXIST') {
      // Collision / race: read and validate the existing key
      try {
        const existing = fs.readFileSync(keyPath, 'utf8');
        return validateSecret(existing);
      } catch (readErr) {
        throw new Error(
          `Desktop JWT secret already existed but could not be read: ${readErr.message}`
        );
      }
    }
    throw new Error(`Failed to persist desktop JWT secret to ${keyPath}: ${writeErr.message}`);
  }
}

module.exports = {
  getSecretPath,
  validateSecret,
  getOrCreateDesktopJwtSecret,
};
