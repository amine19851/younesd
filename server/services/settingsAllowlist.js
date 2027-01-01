/**
 * Strict allowlist for the settings store to prevent arbitrary key/domain injection.
 */

const PUBLIC_SETTING_KEYS = new Set([
  'storeName', // Needed for printing receipts and displaying the shop name
  'storeAddress', // Needed for printing receipts header
  'storePhone', // Needed for printing receipts header
  'taxId', // Needed for official invoices/receipts
  'currency', // Needed across the app to display prices
  'taxPercent', // Needed to calculate VAT/taxes on checkout
  'invoiceFooter', // Needed for printing receipts footer note
  'paperSize', // Needed for POS print layout sizing (e.g. 80mm vs A4)
  'showLogoOnInvoice', // Needed for receipt rendering
  'creditMarkupPct', // Needed to calculate markup for credit sales in cartLogic
  'defaultMinStock', // Explicitly added
  'barcodeSound', // Explicitly added
  'posEnterCheckoutMode', // POS Enter key checkout workflow ('two_step' | 'instant')
  'lockDate',
  'allowNegativeStock',
  'negativeStockMode',
  'negativeStockMaxCap',
  'negativeStockBlockFefo',
  'requirePinForNegativeStock',
  'printMode',
  'printerIp',
  'printerPort',
  'autoOpenDrawer',
  'autoPrintInvoice',
  'arabicRasterMode',
  'scaleWeightPrefixes',
  'scalePricePrefixes',
  'scalePriceDivisor',
  'scaleValidateChecksum',
  'tvaEnabled',
  'tvaMode',
  'returnWindowHours',
  'quickReturnMaxCashDzd',
]);

const SETTINGS_KEY_ALLOWLIST = new Set([
  ...PUBLIC_SETTING_KEYS,
  'storeFooter',

  // Seeded defaults in server/index.js
  'geminiApiKey',
  'geminiModel',
  'geminiTemperature',
  'geminiPrompt',
  'storeNif',
  'storeRc',
  'storeNis',

  // Frontend settings UI writable
  'autoBackupLocal',
  'autoSyncCloud',
  'offsiteBackupDir',
  'offsiteEncryptionEnabled',
  'offsiteEncryptionPassword',
  'cloudBackupProvider',
  'cloudBackupEndpoint',
  'cloudBackupBucket',
  'cloudBackupRegion',
  'cloudBackupAccessKey',
  'cloudBackupSecretKey',
  'requirePinForVoid',
  'enforceShiftBalance',
  'enforceOpenShift',
  'allowLan',
  'importRoundTo5',
  'mobileAllowExpectedStock',
  'enableWarehouse',
  'mobileAllowStockLookup',
  'loyaltyEnabled',
  'loyaltyEarnDzdPerPoint',
  'loyaltyRedeemDzdPerPoint',
  'loyaltyMinRedeemPoints',
]);

const { isTestEnvironment } = require('../lib/isTestEnvironment');

const DOMAIN_ALLOWLIST = new Set();
if (isTestEnvironment()) {
  // Only allow test domains when running under vitest to avoid polluting production
  DOMAIN_ALLOWLIST.add('test.domain');
  DOMAIN_ALLOWLIST.add('raw.domain');
}

module.exports = {
  PUBLIC_SETTING_KEYS,
  SETTINGS_KEY_ALLOWLIST,
  DOMAIN_ALLOWLIST,
};
