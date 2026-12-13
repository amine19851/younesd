/**
 * Settings Schema, Parser, and Serializer
 * Ensures strict round-trip typecasting between SQLite text storage and frontend types.
 */

export interface AppSettings {
  // Store Identity
  storeName: string;
  storeAddress: string;
  storePhone: string;
  storeFooter: string;
  invoiceFooter: string;
  taxId: string;
  currency: string;

  // Hardware & Printing
  paperSize: '58mm' | '80mm' | 'A4';
  printMode: 'browser' | 'escpos_network' | 'escpos_usb';
  printerIp: string;
  printerPort: number;
  autoPrintInvoice: boolean;
  autoOpenDrawer: boolean;
  arabicRasterMode: boolean;

  // Electronic Scale & Barcodes
  scaleWeightPrefixes: string;
  scalePricePrefixes: string;
  scaleValidateChecksum: boolean;

  // Network & LAN
  allowLan: boolean;

  // Import Center
  importRoundTo5: boolean;

  // Backup & Sync
  autoBackupLocal: boolean;
  autoSyncCloud: boolean;
  offsiteBackupDir: string;
  offsiteEncryptionEnabled: boolean;
  offsiteEncryptionPassword: string;
  cloudBackupProvider: 'none' | 's3' | string;
  cloudBackupEndpoint: string;
  cloudBackupBucket: string;
  cloudBackupRegion: string;
  cloudBackupAccessKey: string;
  cloudBackupSecretKey: string;

  // Shifts, RBAC & Stock
  requirePinForVoid: boolean;
  enforceShiftBalance: boolean;
  enforceOpenShift: boolean;
  allowNegativeStock: boolean;
  lockDate: string;
  returnWindowHours: number;
  quickReturnMaxCashDzd: number;

  // Pricing & Taxes
  taxPercent: number;
  tvaEnabled: boolean;
  tvaMode: 'inclusive' | 'exclusive';
  creditMarkupPct: number;

  // Loyalty Program
  loyaltyEnabled: boolean;
  loyaltyEarnDzdPerPoint: number;
  loyaltyRedeemDzdPerPoint: number;
  loyaltyMinRedeemPoints: number;

  // AI & OCR
  geminiApiKey: string;
  geminiModel: string;
  geminiTemperature: number;

  // Secondary / Optional
  defaultMinStock: number;
  barcodeSound: boolean;
  showLogoOnInvoice: boolean;

  [key: string]: unknown;
}

export const DEFAULT_SETTINGS: AppSettings = {
  storeName: '',
  storeAddress: '',
  storePhone: '',
  storeFooter: 'شكراً لزيارتكم!',
  invoiceFooter: '',
  taxId: '',
  currency: 'د.ج',
  paperSize: '80mm',
  printMode: 'browser',
  printerIp: '192.168.1.100',
  printerPort: 9100,
  autoPrintInvoice: true,
  autoOpenDrawer: true,
  arabicRasterMode: false,
  autoBackupLocal: true,
  autoSyncCloud: false,
  offsiteBackupDir: '',
  offsiteEncryptionEnabled: false,
  offsiteEncryptionPassword: '',
  cloudBackupProvider: 'none',
  cloudBackupEndpoint: '',
  cloudBackupBucket: '',
  cloudBackupRegion: 'auto',
  cloudBackupAccessKey: '',
  cloudBackupSecretKey: '',
  requirePinForVoid: false,
  enforceShiftBalance: false,
  enforceOpenShift: false,
  allowNegativeStock: false, // Server enforces strict negative-stock rejection
  lockDate: '',
  returnWindowHours: 24,
  quickReturnMaxCashDzd: 0,
  taxPercent: 0,
  tvaEnabled: false,
  tvaMode: 'inclusive',
  creditMarkupPct: 5,
  loyaltyEnabled: true,
  loyaltyEarnDzdPerPoint: 100,
  loyaltyRedeemDzdPerPoint: 1,
  loyaltyMinRedeemPoints: 10,
  defaultMinStock: 5,
  barcodeSound: true,
  showLogoOnInvoice: false,
  geminiApiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  geminiTemperature: 0.2,
  scaleWeightPrefixes: '20,21,24,25,26,27,28,29',
  scalePricePrefixes: '22,23',
  scaleValidateChecksum: false,
  allowLan: false,
  importRoundTo5: true,
};

const TRUE_TOKENS = new Set<unknown>([true, 1, 'true', '1']);
const FALSE_TOKENS = new Set<unknown>([false, 0, 'false', '0']);
const EMPTY_TOKENS = new Set<unknown>([undefined, null, '']);
const VALID_PAPER_SIZES = new Set(['58mm', '80mm', 'A4']);
const VALID_PRINT_MODES = new Set(['browser', 'escpos_network', 'escpos_usb']);

export function parseBoolean(value: unknown, defaultValue: boolean): boolean {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (TRUE_TOKENS.has(normalized)) return true;
  if (FALSE_TOKENS.has(normalized)) return false;
  return defaultValue;
}

export function parseNumber(value: unknown, defaultValue: number): number {
  if (EMPTY_TOKENS.has(value)) return defaultValue;
  const num = Number(value);
  return Number.isFinite(num) ? num : defaultValue;
}

export function parseString(value: unknown, defaultValue: string): string {
  if (value === undefined || value === null) return defaultValue;
  return String(value);
}

const STRING_KEYS: Array<keyof AppSettings> = [
  'storeName',
  'storeAddress',
  'storePhone',
  'storeFooter',
  'invoiceFooter',
  'taxId',
  'storeNif',
  'currency',
  'printerIp',
  'lockDate',
  'geminiModel',
  'scaleWeightPrefixes',
  'scalePricePrefixes',
  'offsiteBackupDir',
  'cloudBackupProvider',
  'cloudBackupEndpoint',
  'cloudBackupBucket',
  'cloudBackupRegion',
];

export const ALLOWLISTED_KEYS = new Set([
  'storeName',
  'storeAddress',
  'storePhone',
  'taxId',
  'storeNif',
  'currency',
  'taxPercent',
  'invoiceFooter',
  'paperSize',
  'showLogoOnInvoice',
  'creditMarkupPct',
  'defaultMinStock',
  'barcodeSound',
  'lockDate',
  'allowNegativeStock',
  'printMode',
  'printerIp',
  'printerPort',
  'autoOpenDrawer',
  'autoPrintInvoice',
  'arabicRasterMode',
  'scaleWeightPrefixes',
  'scalePricePrefixes',
  'scaleValidateChecksum',
  'allowLan',
  'importRoundTo5',
  'storeFooter',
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
  'returnWindowHours',
  'quickReturnMaxCashDzd',
  'geminiApiKey',
  'geminiModel',
  'geminiTemperature',
  'tvaEnabled',
  'tvaMode',
  'loyaltyEnabled',
  'loyaltyEarnDzdPerPoint',
  'loyaltyRedeemDzdPerPoint',
  'loyaltyMinRedeemPoints',
  'returnWindowHours',
  'quickReturnMaxCashDzd',
]);

const BOOLEAN_KEYS = new Set([
  'autoPrintInvoice',
  'autoOpenDrawer',
  'arabicRasterMode',
  'scaleValidateChecksum',
  'allowLan',
  'importRoundTo5',
  'autoBackupLocal',
  'autoSyncCloud',
  'offsiteEncryptionEnabled',
  'requirePinForVoid',
  'enforceShiftBalance',
  'enforceOpenShift',
  'returnWindowHours',
  'quickReturnMaxCashDzd',
  'allowNegativeStock',
  'showLogoOnInvoice',
  'barcodeSound',
  'loyaltyEnabled',
  'tvaEnabled',
]);

const NUMBER_KEYS = new Set([
  'taxPercent',
  'creditMarkupPct',
  'printerPort',
  'defaultMinStock',
  'geminiTemperature',
  'loyaltyEarnDzdPerPoint',
  'loyaltyRedeemDzdPerPoint',
  'loyaltyMinRedeemPoints',
  'returnWindowHours',
  'quickReturnMaxCashDzd',
]);

export function parseSettings(raw?: Record<string, unknown> | null): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }

  const result: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...raw,
  };

  for (const key of STRING_KEYS) {
    result[key] = parseString(raw[key as string], DEFAULT_SETTINGS[key] as string);
  }
  if (
    !String(result.taxId || '').trim() &&
    typeof raw.storeNif === 'string' &&
    raw.storeNif.trim()
  ) {
    result.taxId = raw.storeNif.trim();
  }
  // Never retain secret API keys inside browser client state
  result.geminiApiKey = '';
  result.offsiteEncryptionPassword = '';
  result.cloudBackupAccessKey = '';
  result.cloudBackupSecretKey = '';
  for (const key of NUMBER_KEYS) {
    result[key] = parseNumber(raw[key], DEFAULT_SETTINGS[key] as number);
  }
  for (const key of BOOLEAN_KEYS) {
    result[key] = parseBoolean(raw[key], DEFAULT_SETTINGS[key] as boolean);
  }
  // Server POS checkout strictly rejects negative stock; prevent legacy DB rows from re-enabling it client-side
  result.allowNegativeStock = false;

  const rawPaperSize = String(raw.paperSize ?? '');
  result.paperSize = VALID_PAPER_SIZES.has(rawPaperSize)
    ? (rawPaperSize as AppSettings['paperSize'])
    : DEFAULT_SETTINGS.paperSize;

  const rawPrintMode = String(raw.printMode ?? '');
  result.printMode = VALID_PRINT_MODES.has(rawPrintMode)
    ? (rawPrintMode as AppSettings['printMode'])
    : DEFAULT_SETTINGS.printMode;

  result.tvaMode =
    String(raw.tvaMode || '')
      .trim()
      .toLowerCase() === 'exclusive'
      ? 'exclusive'
      : 'inclusive';

  return result;
}

export function sanitizeSettingsForServer(
  updates: Record<string, unknown>
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(updates)) {
    if (!ALLOWLISTED_KEYS.has(key)) continue;
    if (value === undefined || value === null) continue;

    if (BOOLEAN_KEYS.has(key)) {
      result[key] = parseBoolean(value, false);
    } else if (NUMBER_KEYS.has(key)) {
      result[key] = parseNumber(value, 0);
    } else {
      result[key] = String(value);
    }
  }

  return result;
}
