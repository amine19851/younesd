import { describe, it, expect } from 'vitest';
import {
  escapeCsvField,
  escapeNumericId,
  centsToDzd,
  getDocumentAmount,
  generateInvoicesListCsv,
  generateReturnsListCsv,
} from '../exportInvoicesCsv';
import type { ErpDocument } from '../../../../shared/types';
import type { ReturnHistoryItem } from '../../../Returns/types';

describe('Invoices & Returns CSV Export Utilities (Phase 2)', () => {
  describe('escapeCsvField', () => {
    it('returns empty quotes for null and undefined', () => {
      expect(escapeCsvField(null)).toBe('""');
      expect(escapeCsvField(undefined)).toBe('""');
    });

    it('wraps numbers in quotes', () => {
      expect(escapeCsvField(1500)).toBe('"1500"');
      expect(escapeCsvField(0)).toBe('"0"');
    });

    it('escapes existing double quotes by doubling them', () => {
      expect(escapeCsvField('شاشة "سامسونج" 24 بوصة')).toBe('"شاشة ""سامسونج"" 24 بوصة"');
    });

    it('neutralizes OWASP CSV formula injection characters (=, +, -, @, \\t, \\r, \\n, |)', () => {
      expect(escapeCsvField('=SUM(A1:A10)')).toBe('"\'=SUM(A1:A10)"');
      expect(escapeCsvField('+cmd|/C calc')).toBe('"\'+cmd|/C calc"');
      expect(escapeCsvField('-1+1')).toBe('"\'-1+1"');
      expect(escapeCsvField('@danger')).toBe('"\'@danger"');
      expect(escapeCsvField('\ttab')).toBe('"\'\ttab"');
      expect(escapeCsvField('|pipe')).toBe('"\'|pipe"');
    });
  });

  describe('escapeNumericId', () => {
    it('formats identifiers as Excel formula ="<id>" to preserve leading zeros and formatting', () => {
      expect(escapeNumericId('00123456')).toBe('"=""00123456"""');
      expect(escapeNumericId('DOC-SALE-2026-001')).toBe('"=""DOC-SALE-2026-001"""');
    });

    it('returns empty quotes or dashes appropriately', () => {
      expect(escapeNumericId(null)).toBe('""');
      expect(escapeNumericId('—')).toBe('"—"');
    });
  });

  describe('centsToDzd & getDocumentAmount', () => {
    it('converts integer cents to DZD accurately', () => {
      expect(centsToDzd(24000)).toBe(240);
      expect(centsToDzd(12550)).toBe(125.5);
      expect(centsToDzd(0)).toBe(0);
      expect(centsToDzd(undefined)).toBe(0);
    });

    it('prioritizes totalCents and amountCents over legacy decimal amounts', () => {
      const docWithCents: ErpDocument = {
        id: 'DOC-1',
        type: 'sale',
        date: '2026-11-23',
        amount: 50,
        totalCents: 5000,
      };
      expect(getDocumentAmount(docWithCents)).toBe(50);

      const docLegacy: ErpDocument = {
        id: 'DOC-2',
        type: 'sale',
        date: '2026-11-23',
        amount: 75.5,
      };
      expect(getDocumentAmount(docLegacy)).toBe(75.5);
    });
  });

  describe('generateInvoicesListCsv', () => {
    it('generates valid Arabic CSV with UTF-8 BOM, summary, and proper headers', () => {
      const documents: ErpDocument[] = [
        {
          id: 'DOC-SALE-001',
          type: 'sale',
          date: '2026-11-23 10:30',
          amount: 1500,
          totalCents: 150000,
          status: 'posted',
          customerName: 'محمد أمين',
          cashier: 'أحمد',
          metadata: JSON.stringify({ paymentMethod: 'cash' }),
        },
        {
          id: 'DOC-RET-001',
          type: 'return',
          date: '2026-11-23 11:00',
          amount: -500,
          totalCents: -50000,
          status: 'posted',
          metadata: JSON.stringify({ paymentMethod: 'card' }),
        },
      ];

      const csv = generateInvoicesListCsv(documents, {
        salesTotal: 1500,
        returnsTotal: 500,
        netTotal: 1000,
        totalInvoices: 2,
      });

      // Verify UTF-8 BOM
      expect(csv.startsWith('\uFEFF')).toBe(true);
      // Verify headers
      expect(csv).toContain('رقم الفاتورة');
      expect(csv).toContain('نوع المستند');
      expect(csv).toContain('صافي المبيعات (د.ج)');
      expect(csv).toContain('"1000"');
      // Verify row items and ensure numeric ID is NOT double-escaped
      expect(csv).toContain(',"=""DOC-SALE-001""",');
      expect(csv).not.toContain('"""=""DOC-SALE-001"""""');
      expect(csv).toContain('محمد أمين');
      expect(csv).toContain('فاتورة بيع');
      expect(csv).toContain('مرتجع مبيعات');
      expect(csv).toContain('بطاقة بنكية');
    });
  });

  describe('generateReturnsListCsv', () => {
    it('generates valid returns CSV with Arabic headers and details', () => {
      const returnHistory: ReturnHistoryItem[] = [
        {
          id: 'DOC-RET-001',
          originalDocId: 'DOC-SALE-001',
          date: '2026-11-23 14:00',
          amount: 300,
          customerName: 'سفيان',
          refundMethod: 'cash',
          reason: 'damaged',
          itemsCount: 2,
          items: [{ name: 'جبن طري 500غ', returnQty: 2, refundPrice: 150, lineRefund: 300 }],
        },
      ];

      const csv = generateReturnsListCsv(returnHistory, {
        totalAmount: 300,
        todayAmount: 300,
        totalCount: 1,
        todayCount: 1,
        totalItemsCount: 2,
      });

      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('سجل عمليات مرتجعات المبيعات');
      expect(csv).toContain('رقم سند الإرجاع');
      expect(csv).toContain('رقم الفاتورة الأصلية');
      expect(csv).toContain('منتج معيب أو تالف');
      expect(csv).toContain('سفيان');
      expect(csv).toContain('DOC-RET-001');
    });
  });
});
