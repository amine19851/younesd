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

  // Backup & Sync
  autoBackupLocal: boolean;
  autoSyncCloud: boolean;

  // Shifts, RBAC & Stock
  requirePinForVoid: boolean;
  enforceShiftBalance: boolean;
  allowNegativeStock: boolean;
  lockDate: string;

  // Pricing & Taxes
  taxPercent: number;
  creditMarkupPct: number;

  // Secondary / Optional
  defaultMinStock?: number;
  barcodeSound?: boolean;
  showLogoOnInvoice?: boolean;

  [key: string]: unknown;
}

export const DEFAULT_SETTINGS: AppSettings = {
  storeName: 'سوبرماركت يونس (YOUNES SUPERMARKET)',
  storeAddress: 'حي 5 جويلية، باب الزوار، الجزائر',
  storePhone: '0550112233',
  storeFooter: 'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.',
  invoiceFooter: '',
  taxId: '',
  currency: 'د.ج',
  paperSize: '80mm',
  printMode: 'browser',
  printerIp: '192.168.1.100',
  printerPort: 9100,
  autoPrintInvoice: true,
  autoOpenDrawer: true,
  autoBackupLocal: false,
  autoSyncCloud: false,
  requirePinForVoid: false,
  enforceShiftBalance: false,
  allowNegativeStock: true, // matches initial Zustand state
  lockDate: '',
  taxPercent: 0,
  creditMarkupPct: 5,
  defaultMinStock: 5,
  barcodeSound: true,
  showLogoOnInvoice: false,
};

export function parseBoolean(value: unknown, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value === '') return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
  }
  return defaultValue;
}

export function parseNumber(value: unknown, defaultValue: number): number {
  if (value === undefined || value === null || value === '') return defaultValue;
  if (typeof value === 'number') return isNaN(value) ? defaultValue : value;
  if (typeof value === 'string') {
    const num = Number(value);
    return isNaN(num) ? defaultValue : num;
  }
  return defaultValue;
}

export function parseString(value: unknown, defaultValue: string): string {
  if (value === undefined || value === null) return defaultValue;
  return String(value);
}

export function parseSettings(raw?: Record<string, unknown> | null): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }

  const rawPaperSize = String(raw.paperSize ?? '');
  const paperSize = ['58mm', '80mm', 'A4'].includes(rawPaperSize)
    ? (rawPaperSize as '58mm' | '80mm' | 'A4')
    : DEFAULT_SETTINGS.paperSize;

  const rawPrintMode = String(raw.printMode ?? '');
  const printMode = ['browser', 'escpos_network', 'escpos_usb'].includes(rawPrintMode)
    ? (rawPrintMode as 'browser' | 'escpos_network' | 'escpos_usb')
    : DEFAULT_SETTINGS.printMode;

  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    storeName: parseString(raw.storeName, DEFAULT_SETTINGS.storeName),
    storeAddress: parseString(raw.storeAddress, DEFAULT_SETTINGS.storeAddress),
    storePhone: parseString(raw.storePhone, DEFAULT_SETTINGS.storePhone),
    storeFooter: parseString(raw.storeFooter, DEFAULT_SETTINGS.storeFooter),
    invoiceFooter: parseString(raw.invoiceFooter, DEFAULT_SETTINGS.invoiceFooter),
    taxId: parseString(raw.taxId, DEFAULT_SETTINGS.taxId),
    currency: parseString(raw.currency, DEFAULT_SETTINGS.currency),
    paperSize,
    printMode,
    printerIp: parseString(raw.printerIp, DEFAULT_SETTINGS.printerIp),
    printerPort: parseNumber(raw.printerPort, DEFAULT_SETTINGS.printerPort),
    autoPrintInvoice: parseBoolean(raw.autoPrintInvoice, DEFAULT_SETTINGS.autoPrintInvoice),
    autoOpenDrawer: parseBoolean(raw.autoOpenDrawer, DEFAULT_SETTINGS.autoOpenDrawer),
    autoBackupLocal: parseBoolean(raw.autoBackupLocal, DEFAULT_SETTINGS.autoBackupLocal),
    autoSyncCloud: parseBoolean(raw.autoSyncCloud, DEFAULT_SETTINGS.autoSyncCloud),
    requirePinForVoid: parseBoolean(raw.requirePinForVoid, DEFAULT_SETTINGS.requirePinForVoid),
    enforceShiftBalance: parseBoolean(
      raw.enforceShiftBalance,
      DEFAULT_SETTINGS.enforceShiftBalance
    ),
    allowNegativeStock: parseBoolean(raw.allowNegativeStock, DEFAULT_SETTINGS.allowNegativeStock),
    lockDate: parseString(raw.lockDate, DEFAULT_SETTINGS.lockDate),
    taxPercent: parseNumber(raw.taxPercent, DEFAULT_SETTINGS.taxPercent),
    creditMarkupPct: parseNumber(raw.creditMarkupPct, DEFAULT_SETTINGS.creditMarkupPct),
    defaultMinStock: parseNumber(raw.defaultMinStock, DEFAULT_SETTINGS.defaultMinStock ?? 5),
    barcodeSound: parseBoolean(raw.barcodeSound, DEFAULT_SETTINGS.barcodeSound ?? true),
    showLogoOnInvoice: parseBoolean(
      raw.showLogoOnInvoice,
      DEFAULT_SETTINGS.showLogoOnInvoice ?? false
    ),
  };
}

export const ALLOWLISTED_KEYS = new Set([
  'storeName',
  'storeAddress',
  'storePhone',
  'taxId',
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
  'storeFooter',
  'autoBackupLocal',
  'autoSyncCloud',
  'requirePinForVoid',
  'enforceShiftBalance',
]);

const BOOLEAN_KEYS = new Set([
  'autoPrintInvoice',
  'autoOpenDrawer',
  'autoBackupLocal',
  'autoSyncCloud',
  'requirePinForVoid',
  'enforceShiftBalance',
  'allowNegativeStock',
  'showLogoOnInvoice',
  'barcodeSound',
]);

const NUMBER_KEYS = new Set(['taxPercent', 'creditMarkupPct', 'printerPort', 'defaultMinStock']);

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
