// server/services/settingsAllowlist.js
/**
 * Strict allowlist for the settings store to prevent arbitrary key/domain injection.
 */

const SETTINGS_KEY_ALLOWLIST = new Set([
  // Core config (from public settings + seeded)
  'storeName',
  'storeAddress',
  'storePhone',
  'storeRc',
  'storeNis',
  'storeFooter',
  'taxId',
  'currency',
  'taxPercent',
  'invoiceFooter',
  'showLogoOnInvoice',
  'creditMarkupPct',
  // Hardware settings
  'paperSize',
  'printMode',
  'printerIp',
  'printerPort',
  'autoPrintInvoice',
  'autoOpenDrawer',
  // Sync/Backup
  'autoBackupLocal',
  'autoSyncCloud',
  // Shifts/Behavior
  'lockDate',
  'requirePinForVoid',
  'enforceShiftBalance',
  'allowNegativeStock',
  // AI Keys
  'geminiApiKey',
  'geminiModel',
  'geminiTemperature',
  'geminiPrompt',
]);

const DOMAIN_ALLOWLIST = new Set([
  'test.domain',
  'raw.domain', // Used by frontend tests
]);

module.exports = {
  SETTINGS_KEY_ALLOWLIST,
  DOMAIN_ALLOWLIST,
};
