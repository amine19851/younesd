import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  escapeCsvField,
  escapeNumericId,
  generateCustomerStatementCsv,
  generateCustomersListCsv,
  exportCustomerStatementToCsv,
  exportCustomersListToCsv,
} from '../exportCustomersCsv';
import type { Customer } from '../../../../../shared/types';
import type { LedgerEntry as CustomerLedgerEntry } from '../../components/CustomerLedger';

describe('exportCustomersCsv utils', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('escapeCsvField', () => {
    it('returns empty quotes for null and undefined', () => {
      expect(escapeCsvField(null)).toBe('""');
      expect(escapeCsvField(undefined)).toBe('""');
    });

    it('escapes regular text and double quotes', () => {
      expect(escapeCsvField('SuperPOS')).toBe('"SuperPOS"');
      expect(escapeCsvField('أحمد "التاجر"')).toBe('"أحمد ""التاجر"""');
    });

    it('sanitizes potential formula injection characters with leading single quote', () => {
      expect(escapeCsvField('=1+2')).toBe('"\'=1+2"');
      expect(escapeCsvField('+213555')).toBe('"\'+213555"');
      expect(escapeCsvField('-100')).toBe('"\'-100"');
      expect(escapeCsvField('@admin')).toBe('"\'@admin"');
    });

    it('preserves numeric types as pure quoted numbers without single quote', () => {
      expect(escapeCsvField(15000)).toBe('"15000"');
      expect(escapeCsvField(-2500)).toBe('"-2500"');
      expect(escapeCsvField(0)).toBe('"0"');
    });
  });

  describe('escapeNumericId', () => {
    it('protects Algerian phone numbers with leading zeros from Excel truncation', () => {
      expect(escapeNumericId('0550112233')).toBe('"=""0550112233"""');
      expect(escapeNumericId('0661998877')).toBe('"=""0661998877"""');
      expect(escapeNumericId('0770554433')).toBe('"=""0770554433"""');
    });

    it('protects long Algerian tax identifiers (NIF, NIS, RC, Article) from scientific notation', () => {
      expect(escapeNumericId('001234567890123')).toBe('"=""001234567890123"""');
      expect(escapeNumericId('16/00-1234567A20')).toBe('"=""16/00-1234567A20"""');
      expect(escapeNumericId('16123456789')).toBe('"=""16123456789"""');
    });

    it('handles null, undefined, dash and empty values gracefully', () => {
      expect(escapeNumericId(null)).toBe('""');
      expect(escapeNumericId(undefined)).toBe('""');
      expect(escapeNumericId('—')).toBe('"—"');
      expect(escapeNumericId('')).toBe('""');
    });

    it('delegates dangerous formula injection strings to escapeCsvField', () => {
      expect(escapeNumericId('=cmd|/C calc')).toBe('"\'=cmd|/C calc"');
    });
  });

  describe('generateCustomerStatementCsv', () => {
    const mockCustomer: Customer = {
      id: 'cust-101',
      name: 'عبد القادر بوعلام',
      phone: '0550112233',
      category: 'جملة',
      debt: 15000,
      creditLimit: 50000,
      creditBalance: 2000,
      balance: -15000,
      loyaltyPoints: 120,
      lifetimeValue: 200000,
    };

    const mockEntries: CustomerLedgerEntry[] = [
      {
        id: 'led-1',
        date: '2026-11-10T10:00:00Z',
        type: 'credit_sale',
        amount: 25000,
        description: 'فاتورة مبيعات بالكريدي #INV-1001',
        balanceAfter: 25000,
      },
      {
        id: 'led-2',
        date: '2026-11-12T14:30:00Z',
        type: 'payment',
        amount: 10000,
        description: 'تسديد نقدي لتصفية الكريدي',
        balanceAfter: 15000,
      },
      {
        id: 'led-3',
        date: '2026-11-14T09:15:00Z',
        type: 'return_credit',
        amount: 2000,
        description: 'مرتجع بضاعة بالكريدي #RET-101',
        balanceAfter: 13000,
      },
    ];

    it('generates a valid CSV with UTF-8 BOM and customer statement metadata', () => {
      const csv = generateCustomerStatementCsv(mockCustomer, mockEntries);

      // Verify UTF-8 BOM
      expect(csv.startsWith('\uFEFF')).toBe(true);

      // Verify header lines
      expect(csv).toContain('كشف حساب زبون');
      expect(csv).toContain('عبد القادر بوعلام');
      expect(csv).toContain('0550112233');
      expect(csv).toContain('جملة');
      expect(csv).toContain('"15000"');
      expect(csv).toContain('"50000"');
      expect(csv).toContain('"2000"');

      // Verify table rows and Arabic labels
      expect(csv).toContain('بيع بالكريدي (فاتورة)');
      expect(csv).toContain('فاتورة مبيعات بالكريدي #INV-1001');
      expect(csv).toContain('تسديد نقدي');
      expect(csv).toContain('تسديد نقدي لتصفية الكريدي');
      expect(csv).toContain('مرتجع كريدي');
      expect(csv).toContain('مرتجع بضاعة بالكريدي #RET-101');
      expect(csv).toContain('"25000"');
      expect(csv).toContain('"10000"');

      // Verify aging analysis inclusion
      expect(csv).toContain('تحليل تقادم الديون المستحقة');
      expect(csv).toContain('0-30 يوم');
      expect(csv).toContain('31-60 يوم');
    });

    it('supports custom aging buckets when passed explicitly', () => {
      const customAging = {
        d0_30: 5000,
        d31_60: 3000,
        d61_90: 2000,
        d90_plus: 5000,
      };
      const csv = generateCustomerStatementCsv(mockCustomer, mockEntries, customAging);
      expect(csv).toContain('تحليل تقادم الديون المستحقة');
      expect(csv).toContain('"5000"');
      expect(csv).toContain('"3000"');
      expect(csv).toContain('"2000"');
    });
  });

  describe('generateCustomersListCsv', () => {
    const mockCustomers: Customer[] = [
      {
        id: 'c-1',
        name: 'محل البركة للتجزئة',
        phone: '0661223344',
        category: 'تجزئة',
        debt: 8000,
        creditLimit: 20000,
        creditBalance: 0,
        nif: '001234567890123',
        rc: '16/00-1234567A20',
        nis: '12345678901',
        art: '16123456789',
        address: 'الجزائر العاصمة - باب الزوار',
        note: 'زبون دائم وموثوق',
        blacklist: false,
        balance: -8000,
        loyaltyPoints: 0,
        lifetimeValue: 50000,
      },
      {
        id: 'c-2',
        name: 'سوبرماركت النور',
        phone: '0770998877',
        category: 'سوبرماركت',
        debt: 0,
        creditLimit: 100000,
        creditBalance: 15000,
        blacklist: true,
        balance: 15000,
        loyaltyPoints: 0,
        lifetimeValue: 800000,
      },
    ];

    it('generates a full customer list CSV with all tax and debt details', () => {
      const csv = generateCustomersListCsv(mockCustomers);

      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('اسم الزبون');
      expect(csv).toContain('الرقم الجبائي (NIF)');
      expect(csv).toContain('السجل التجاري (RC)');
      expect(csv).toContain('رقم التعريف الإحصائي (NIS)');
      expect(csv).toContain('رقم المادة (Article)');

      expect(csv).toContain('محل البركة للتجزئة');
      expect(csv).toContain('001234567890123');
      expect(csv).toContain('16/00-1234567A20');
      expect(csv).toContain('"8000"');
      expect(csv).toContain('نشط');

      expect(csv).toContain('سوبرماركت النور');
      expect(csv).toContain('"15000"');
      expect(csv).toContain('محظور (القائمة السوداء)');
    });
  });

  describe('browser download triggers', () => {
    it('triggers statement download in browser environment', () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-url');
      const revokeObjectURLMock = vi.fn();
      globalThis.URL.createObjectURL = createObjectURLMock;
      globalThis.URL.revokeObjectURL = revokeObjectURLMock;

      const clickMock = vi.fn();
      const appendChildSpy = vi.spyOn(document.body, 'appendChild');
      const removeChildSpy = vi.spyOn(document.body, 'removeChild');

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        const el = originalCreateElement(tagName);
        if (tagName === 'a') {
          el.click = clickMock;
        }
        return el;
      });

      const customer: Customer = {
        id: 'c-1',
        name: 'سفيان وهران',
        debt: 5000,
        creditBalance: 0,
        creditLimit: 10000,
        balance: -5000,
        loyaltyPoints: 0,
        lifetimeValue: 0,
      };

      exportCustomerStatementToCsv(customer, []);

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickMock).toHaveBeenCalledTimes(1);
      expect(appendChildSpy).toHaveBeenCalled();
      expect(removeChildSpy).toHaveBeenCalled();
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-url');
    });

    it('triggers customers list download in browser environment', () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-list-url');
      const revokeObjectURLMock = vi.fn();
      globalThis.URL.createObjectURL = createObjectURLMock;
      globalThis.URL.revokeObjectURL = revokeObjectURLMock;

      const clickMock = vi.fn();
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        const el = document.createElementNS('http://www.w3.org/1999/xhtml', tagName) as HTMLElement;
        if (tagName === 'a') {
          el.click = clickMock;
        }
        return el;
      });

      exportCustomersListToCsv([]);
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickMock).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-list-url');
    });
  });
});
