/**
 * settingsSecrets — single source of truth for which `settings` rows are secrets.
 *
 * Used by the settings routes so a secret value is never returned in a response
 * body; only its presence (boolean) is reported.
 */

// Exact keys that must always be treated as secrets.
const SECRET_SETTING_KEYS = new Set([
  'gemini_api_key',
  'geminiApiKey',
  'api_key',
  'apiKey',
  'openai_api_key',
  'admin_recovery_key',
  'offsiteEncryptionPassword',
  'cloudBackupAccessKey',
  'cloudBackupSecretKey',
]);

// Catch-all for keys not yet listed above (case-insensitive substring match).
const SECRET_KEY_PATTERN = /(secret|token|password|api[_-]?key|recovery)/i;

/**
 * @param {unknown} key settings row key
 * @returns {boolean} true when the value must never leave the server
 */
function isSecretSettingKey(key) {
  if (typeof key !== 'string' || key.length === 0) return false;
  const normalized = key.toLowerCase();
  if (SECRET_SETTING_KEYS.has(key) || SECRET_SETTING_KEYS.has(normalized)) return true;
  return SECRET_KEY_PATTERN.test(key);
}

module.exports = { SECRET_SETTING_KEYS, isSecretSettingKey };
