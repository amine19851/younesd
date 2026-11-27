import { describe, it, expect, vi } from 'vitest';
import { encodeCode128 } from '../barcode128';
import { parseSettings } from '../../../modules/Settings/parseSettings';
import { printerService } from '../../../core/hardware/printerService';

describe('Wave 5 Remediation: Code-128 Normalization, Settings Parity & Printer Warning', () => {
  it('1. encodeCode128 normalizes Arabic-Indic numerals and flags/strips non-ASCII characters', () => {
    const arabicDigits = encodeCode128('٦١٣٠١٢٣٤');
    expect(arabicDigits.text).toBe('61301234');
    expect(arabicDigits.hasUnsupportedChars).toBeUndefined();
    expect(arabicDigits.totalModules).toBeGreaterThan(0);

    const mixedNonAscii = encodeCode128('ABج12');
    expect(mixedNonAscii.text).toBe('AB12');
    expect(mixedNonAscii.hasUnsupportedChars).toBe(true);

    const onlyArabic = encodeCode128('منتج');
    expect(onlyArabic.text).toBe('000000');
    expect(onlyArabic.hasUnsupportedChars).toBe(true);
  });

  it('2. parseSettings falls back to storeNif when taxId is blank', () => {
    const parsed = parseSettings({ storeNif: '198735120045612', taxId: '' });
    expect(parsed.taxId).toBe('198735120045612');
    expect(parsed.storeNif).toBe('198735120045612');
  });

  it('3. printerService dispatches warning event when printing Arabic without arabicRasterMode', () => {
    const events: CustomEvent[] = [];
    const listener = (ev: Event) => events.push(ev as CustomEvent);
    window.addEventListener('superpos:printer-warning', listener);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const bytes = printerService.buildReceiptBytes(
        {
          invoiceNumber: 'TEST-AR-1',
          date: '2026-11-27',
          items: [{ name: 'حليب طازج', quantity: 1, unitPriceCents: 12000, totalCents: 12000 }],
          subtotalCents: 12000,
          discountCents: 0,
          totalCents: 12000,
        },
        {
          printMode: 'escpos_network',
          printerIp: '192.168.1.100',
          arabicRasterMode: false,
          storeName: 'متجر يونس',
        }
      );
      expect(bytes.length).toBeGreaterThan(0);
      expect(events.length).toBeGreaterThanOrEqual(1);
      expect(events[0]?.detail?.code).toBe('ARABIC_RASTER_RECOMMENDED');
    } finally {
      window.removeEventListener('superpos:printer-warning', listener);
      warnSpy.mockRestore();
    }
  });
});
