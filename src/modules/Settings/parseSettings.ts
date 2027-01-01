/**
 * Settings Schema, Parser, and Serializer
 * Ensures strict round-trip typecasting between SQLite text storage and frontend types.
 */

export type NegativeStockMode = 'off' | 'per_product' | 'global';
export const VALID_NEGATIVE_STOCK_MODES = new Set<NegativeStockMode>([
  'off',
  'per_product',
  'global',
]);
export const MAX_NEGATIVE_STOCK_CAP = 1000000;

export type PosEnterCheckoutMode = 'two_step' | 'instant';
export const VALID_POS_ENTER_CHECKOUT_MODES = new Set<PosEnterCheckoutMode>([
  'two_step',
  'instant',
]);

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
  scalePriceDivisor: number;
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
  negativeStockMode: NegativeStockMode;
  negativeStockMaxCap: number;
  negativeStockBlockFefo: boolean;
  requirePinForNegativeStock: boolean;
  lockDate: string;
  returnWindowHours: number;
  quickReturnMaxCashDzd: number;
  enableWarehouse: boolean;
  mobileAllowExpectedStock: boolean;
  mobileAllowStockLookup: boolean;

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
  geminiPrompt: string;

  // Secondary / Optional
  defaultMinStock: number;
  barcodeSound: boolean;
  soundProfile: string;
  soundVolume: number;
  showLogoOnInvoice: boolean;
  posEnterCheckoutMode: PosEnterCheckoutMode;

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
  allowNegativeStock: false,
  negativeStockMode: 'off',
  negativeStockMaxCap: 0,
  negativeStockBlockFefo: true,
  requirePinForNegativeStock: false,
  lockDate: '',
  returnWindowHours: 24,
  quickReturnMaxCashDzd: 0,
  enableWarehouse: false,
  mobileAllowExpectedStock: false,
  mobileAllowStockLookup: false,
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
  soundProfile: 'zebra-laser',
  soundVolume: 85,
  showLogoOnInvoice: false,
  posEnterCheckoutMode: 'two_step',
  geminiApiKey: '',
  geminiModel: 'gemini-helium',
  geminiTemperature: 0.2,
  geminiPrompt: '',
  scaleWeightPrefixes: '20,21,24,25,26,27,28,29',
  scalePricePrefixes: '22,23',
  scalePriceDivisor: 1,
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
  'geminiPrompt',
  'scaleWeightPrefixes',
  'scalePricePrefixes',
  'offsiteBackupDir',
  'cloudBackupProvider',
  'cloudBackupEndpoint',
  'cloudBackupBucket',
  'cloudBackupRegion',
  'soundProfile',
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
  'soundProfile',
  'soundVolume',
  'posEnterCheckoutMode',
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
  'enableWarehouse',
  'mobileAllowExpectedStock',
  'mobileAllowStockLookup',
  'geminiApiKey',
  'geminiModel',
  'geminiTemperature',
  'geminiPrompt',
  'tvaEnabled',
  'tvaMode',
  'loyaltyEnabled',
  'loyaltyEarnDzdPerPoint',
  'loyaltyRedeemDzdPerPoint',
  'loyaltyMinRedeemPoints',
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
  'allowNegativeStock',
  'negativeStockBlockFefo',
  'requirePinForNegativeStock',
  'showLogoOnInvoice',
  'barcodeSound',
  'loyaltyEnabled',
  'tvaEnabled',
  'enableWarehouse',
  'mobileAllowExpectedStock',
  'mobileAllowStockLookup',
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
  'negativeStockMaxCap',
  'soundVolume',
  'scalePriceDivisor',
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
  const rawNegMode = typeof raw.negativeStockMode === 'string' ? raw.negativeStockMode.trim() : '';
  if (VALID_NEGATIVE_STOCK_MODES.has(rawNegMode as NegativeStockMode)) {
    result.negativeStockMode = rawNegMode as NegativeStockMode;
  } else {
    result.negativeStockMode = parseBoolean(raw.allowNegativeStock, false) ? 'global' : 'off';
  }
  result.allowNegativeStock = result.negativeStockMode !== 'off';
  result.negativeStockMaxCap =
    Number.isFinite(result.negativeStockMaxCap) && result.negativeStockMaxCap > 0
      ? Math.min(Math.round(result.negativeStockMaxCap * 1000) / 1000, MAX_NEGATIVE_STOCK_CAP)
      : 0;
  result.scalePriceDivisor =
    Number.isFinite(result.scalePriceDivisor) && result.scalePriceDivisor > 0
      ? result.scalePriceDivisor
      : 1;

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

  const rawEnterMode =
    typeof raw.posEnterCheckoutMode === 'string' ? raw.posEnterCheckoutMode.trim() : '';
  result.posEnterCheckoutMode = VALID_POS_ENTER_CHECKOUT_MODES.has(
    rawEnterMode as PosEnterCheckoutMode
  )
    ? (rawEnterMode as PosEnterCheckoutMode)
    : DEFAULT_SETTINGS.posEnterCheckoutMode;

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
      const parsedNum = parseNumber(value, 0);
      if (key === 'negativeStockMaxCap') {
        result[key] =
          parsedNum > 0 ? Math.min(Math.round(parsedNum * 1000) / 1000, MAX_NEGATIVE_STOCK_CAP) : 0;
      } else if (key === 'scalePriceDivisor') {
        result[key] = parsedNum > 0 ? parsedNum : 1;
      } else {
        result[key] = parsedNum;
      }
    } else if (key === 'negativeStockMode') {
      const trimmed = String(value).trim();
      result[key] = VALID_NEGATIVE_STOCK_MODES.has(trimmed as NegativeStockMode) ? trimmed : 'off';
    } else if (key === 'posEnterCheckoutMode') {
      const trimmed = String(value).trim();
      result[key] = VALID_POS_ENTER_CHECKOUT_MODES.has(trimmed as PosEnterCheckoutMode)
        ? trimmed
        : 'two_step';
    } else {
      result[key] = String(value);
    }
  }

  return result;
}
