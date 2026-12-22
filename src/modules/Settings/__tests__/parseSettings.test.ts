import { describe, it, expect } from 'vitest';
import {
  parseBoolean,
  parseNumber,
  parseString,
  parseSettings,
  sanitizeSettingsForServer,
  DEFAULT_SETTINGS,
} from '../parseSettings';

describe('parseSettings - Strict Typecasting & Round Trips', () => {
  describe('parseBoolean', () => {
    it('handles native boolean values', () => {
      expect(parseBoolean(true, false)).toBe(true);
      expect(parseBoolean(false, true)).toBe(false);
    });

    it('handles string representations from SQLite', () => {
      expect(parseBoolean('true', false)).toBe(true);
      expect(parseBoolean('TRUE', false)).toBe(true);
      expect(parseBoolean('1', false)).toBe(true);
      expect(parseBoolean(' 1 ', false)).toBe(true);

      expect(parseBoolean('false', true)).toBe(false);
      expect(parseBoolean('FALSE', true)).toBe(false);
      expect(parseBoolean('0', true)).toBe(false);
      expect(parseBoolean(' 0 ', true)).toBe(false);
    });

    it('handles numeric 1 and 0', () => {
      expect(parseBoolean(1, false)).toBe(true);
      expect(parseBoolean(0, true)).toBe(false);
    });

    it('returns default value on null, undefined, empty, or unparseable input', () => {
      expect(parseBoolean(undefined, true)).toBe(true);
      expect(parseBoolean(undefined, false)).toBe(false);
      expect(parseBoolean(null, true)).toBe(true);
      expect(parseBoolean('', false)).toBe(false);
      expect(parseBoolean('random_string', true)).toBe(true);
      expect(parseBoolean('random_string', false)).toBe(false);
    });
  });

  describe('parseNumber', () => {
    it('handles native numbers', () => {
      expect(parseNumber(42, 0)).toBe(42);
      expect(parseNumber(0, 10)).toBe(0);
      expect(parseNumber(7.5, 0)).toBe(7.5);
      expect(parseNumber(-10, 0)).toBe(-10);
    });

    it('handles string numbers from SQLite', () => {
      expect(parseNumber('19', 0)).toBe(19);
      expect(parseNumber('0', 10)).toBe(0);
      expect(parseNumber('5.25', 0)).toBe(5.25);
      expect(parseNumber(' 9100 ', 0)).toBe(9100);
    });

    it('returns default value on invalid, empty, or undefined input', () => {
      expect(parseNumber(undefined, 5)).toBe(5);
      expect(parseNumber(null, 5)).toBe(5);
      expect(parseNumber('', 5)).toBe(5);
      expect(parseNumber(NaN, 5)).toBe(5);
      expect(parseNumber('not_a_number', 5)).toBe(5);
    });
  });

  describe('parseString', () => {
    it('handles strings and converts numbers to string', () => {
      expect(parseString('مرحبا', '')).toBe('مرحبا');
      expect(parseString(1234, '')).toBe('1234');
      expect(parseString(undefined, 'افتراضي')).toBe('افتراضي');
      expect(parseString(null, 'افتراضي')).toBe('افتراضي');
    });
  });

  describe('parseSettings', () => {
    it('returns DEFAULT_SETTINGS on null or undefined input', () => {
      const res = parseSettings(null);
      expect(res).toEqual(DEFAULT_SETTINGS);
      expect(res.storeName).toBe('');
      expect(res.storeAddress).toBe('');
      expect(res.storePhone).toBe('');
      expect(res.creditMarkupPct).toBe(5);
      expect(res.taxPercent).toBe(0);
      expect(res.autoPrintInvoice).toBe(true);
    });

    it('correctly parses raw SQLite strings into native types', () => {
      const rawFromSqlite = {
        storeName: 'سوبرماركت الأمل',
        taxPercent: '19',
        creditMarkupPct: '8.5',
        printerPort: '9200',
        autoPrintInvoice: 'false',
        autoOpenDrawer: '1',
        autoSyncCloud: '0',
        allowNegativeStock: 'false',
        paperSize: '58mm',
        printMode: 'escpos_network',
      };

      const parsed = parseSettings(rawFromSqlite);

      // Verify exact types
      expect(parsed.storeName).toBe('سوبرماركت الأمل');
      expect(typeof parsed.taxPercent).toBe('number');
      expect(parsed.taxPercent).toBe(19);

      expect(typeof parsed.creditMarkupPct).toBe('number');
      expect(parsed.creditMarkupPct).toBe(8.5);

      expect(typeof parsed.printerPort).toBe('number');
      expect(parsed.printerPort).toBe(9200);

      expect(typeof parsed.autoPrintInvoice).toBe('boolean');
      expect(parsed.autoPrintInvoice).toBe(false);

      expect(typeof parsed.autoOpenDrawer).toBe('boolean');
      expect(parsed.autoOpenDrawer).toBe(true);

      expect(typeof parsed.autoSyncCloud).toBe('boolean');
      expect(parsed.autoSyncCloud).toBe(false);

      expect(typeof parsed.allowNegativeStock).toBe('boolean');
      expect(parsed.allowNegativeStock).toBe(false);

      expect(parsed.paperSize).toBe('58mm');
      expect(parsed.printMode).toBe('escpos_network');

      // Unprovided fields get defaults
      expect(parsed.currency).toBe(DEFAULT_SETTINGS.currency);
      expect(parsed.storeAddress).toBe(DEFAULT_SETTINGS.storeAddress);
    });

    it('preserves numeric types for returnWindowHours and quickReturnMaxCashDzd (not coerced to boolean)', () => {
      const parsed = parseSettings({
        returnWindowHours: '48',
        quickReturnMaxCashDzd: '1500',
      });
      expect(typeof parsed.returnWindowHours).toBe('number');
      expect(parsed.returnWindowHours).toBe(48);
      expect(typeof parsed.quickReturnMaxCashDzd).toBe('number');
      expect(parsed.quickReturnMaxCashDzd).toBe(1500);
    });

    it('falls back to default paperSize and printMode if invalid', () => {
      const parsed = parseSettings({
        paperSize: 'invalid_size',
        printMode: 'unknown_mode',
      });
      expect(parsed.paperSize).toBe('80mm');
      expect(parsed.printMode).toBe('browser');
    });
  });

  describe('sanitizeSettingsForServer', () => {
    it('filters out disallowed keys and casts types strictly', () => {
      const input = {
        storeName: 'متجر يونس',
        taxPercent: '19',
        creditMarkupPct: 7.5,
        autoPrintInvoice: 'false',
        maliciousKey: 'drop database',
        unallowedSecret: 'hacked',
        nullField: null,
        undefinedField: undefined,
      };

      const sanitized = sanitizeSettingsForServer(input);

      expect(sanitized).toEqual({
        storeName: 'متجر يونس',
        taxPercent: 19,
        creditMarkupPct: 7.5,
        autoPrintInvoice: false,
      });

      const policySanitized = sanitizeSettingsForServer({
        returnWindowHours: '72',
        quickReturnMaxCashDzd: 2500,
      });
      expect(policySanitized).toEqual({
        returnWindowHours: 72,
        quickReturnMaxCashDzd: 2500,
      });
      expect(typeof policySanitized.returnWindowHours).toBe('number');
      expect(typeof policySanitized.quickReturnMaxCashDzd).toBe('number');

      expect(sanitized).not.toHaveProperty('maliciousKey');
      expect(sanitized).not.toHaveProperty('unallowedSecret');
      expect(sanitized).not.toHaveProperty('nullField');
      expect(sanitized).not.toHaveProperty('undefinedField');
    });
  });

  describe('Round-Trip SQLite Persistence Simulation', () => {
    it('simulates SQLite text serialization and client re-parsing preserving types', () => {
      const clientUpdate = {
        storeName: 'يونس ماركت',
        creditMarkupPct: 12.5,
        taxPercent: 19,
        autoPrintInvoice: false,
        autoOpenDrawer: true,
        printerPort: 9100,
        returnWindowHours: 48,
        quickReturnMaxCashDzd: 3000,
        currency: 'د.ج',
        paperSize: '80mm' as const,
      };

      // 1. Client prepares payload for POST /api/settings
      const payload = sanitizeSettingsForServer(clientUpdate);

      // 2. Server receives payload and inserts into SQLite as string/JSON.stringify
      const sqliteTable: Record<string, string> = {};
      for (const [k, v] of Object.entries(payload)) {
        sqliteTable[k] = typeof v === 'string' ? v : JSON.stringify(v);
      }

      // SQLite text check:
      expect(sqliteTable.autoPrintInvoice).toBe('false');
      expect(sqliteTable.creditMarkupPct).toBe('12.5');
      expect(sqliteTable.taxPercent).toBe('19');
      expect(sqliteTable.returnWindowHours).toBe('48');
      expect(sqliteTable.quickReturnMaxCashDzd).toBe('3000');

      // 3. Client re-fetches via GET /api/settings and passes through parseSettings
      const reParsed = parseSettings(sqliteTable);

      // 4. Verify identical types and values
      expect(reParsed.storeName).toBe('يونس ماركت');
      expect(reParsed.creditMarkupPct).toBe(12.5);
      expect(reParsed.taxPercent).toBe(19);
      expect(reParsed.autoPrintInvoice).toBe(false);
      expect(reParsed.autoOpenDrawer).toBe(true);
      expect(reParsed.printerPort).toBe(9100);
      expect(reParsed.returnWindowHours).toBe(48);
      expect(reParsed.quickReturnMaxCashDzd).toBe(3000);
      expect(reParsed.currency).toBe('د.ج');
      expect(reParsed.paperSize).toBe('80mm');
      expect(DEFAULT_SETTINGS.allowNegativeStock).toBe(false);
      expect(DEFAULT_SETTINGS.negativeStockMode).toBe('off');
      expect(DEFAULT_SETTINGS.negativeStockMaxCap).toBe(0);
      expect(DEFAULT_SETTINGS.negativeStockBlockFefo).toBe(true);
      expect(DEFAULT_SETTINGS.requirePinForNegativeStock).toBe(false);
      expect(parseSettings({ allowNegativeStock: 'true' }).allowNegativeStock).toBe(true);
      expect(parseSettings({ allowNegativeStock: 'true' }).negativeStockMode).toBe('global');
      expect(parseSettings({ negativeStockMode: 'per_product' }).allowNegativeStock).toBe(true);
      expect(
        parseSettings({ negativeStockMode: 'off', allowNegativeStock: 'true' }).allowNegativeStock
      ).toBe(false);
      expect(parseSettings({ negativeStockMaxCap: '9999999' }).negativeStockMaxCap).toBe(1000000);
      expect(parseSettings({ negativeStockMaxCap: '-5' }).negativeStockMaxCap).toBe(0);
      expect(parseSettings({ negativeStockBlockFefo: 'false' }).negativeStockBlockFefo).toBe(false);
      expect(parseSettings({ requirePinForNegativeStock: '1' }).requirePinForNegativeStock).toBe(
        true
      );

      const sanitizedNeg = sanitizeSettingsForServer({
        negativeStockMode: 'per_product',
        negativeStockMaxCap: 50,
        negativeStockBlockFefo: 'false',
        requirePinForNegativeStock: 'true',
      });
      expect(sanitizedNeg).toEqual({
        negativeStockMode: 'per_product',
        negativeStockMaxCap: 50,
        negativeStockBlockFefo: false,
        requirePinForNegativeStock: true,
      });

      expect(DEFAULT_SETTINGS.posEnterCheckoutMode).toBe('two_step');
      expect(parseSettings({ posEnterCheckoutMode: 'instant' }).posEnterCheckoutMode).toBe(
        'instant'
      );
      expect(parseSettings({ posEnterCheckoutMode: 'two_step' }).posEnterCheckoutMode).toBe(
        'two_step'
      );
      expect(parseSettings({ posEnterCheckoutMode: 'invalid' }).posEnterCheckoutMode).toBe(
        'two_step'
      );
      expect(sanitizeSettingsForServer({ posEnterCheckoutMode: 'instant' })).toEqual({
        posEnterCheckoutMode: 'instant',
      });
      expect(sanitizeSettingsForServer({ posEnterCheckoutMode: 'unknown' })).toEqual({
        posEnterCheckoutMode: 'two_step',
      });
    });
  });
});
