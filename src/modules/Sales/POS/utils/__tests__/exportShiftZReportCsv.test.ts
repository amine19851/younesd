import { describe, it, expect } from 'vitest';
import {
  escapeCsvField,
  escapeNumericId,
  centsToDzd,
  generateShiftZReportCsv,
} from '../exportShiftZReportCsv';
import type { ZReportData } from '../../components/ZReportModal';

describe('exportShiftZReportCsv Utility', () => {
  describe('Formula Injection & Escaping', () => {
    it('escapes dangerous spreadsheet formula characters with leading quote', () => {
      expect(escapeCsvField('=1+1')).toBe(`"'=1+1"`);
      expect(escapeCsvField('+cmd|')).toBe(`"'+cmd|"`);
      expect(escapeCsvField('-123malicious')).toBe(`"'-123malicious"`);
      expect(escapeCsvField('@SUM(A1:A10)')).toBe(`"'@SUM(A1:A10)"`);
      expect(escapeCsvField('\tTAB')).toBe(`"'\tTAB"`);
      expect(escapeCsvField('|PIPE')).toBe(`"'|PIPE"`);
    });

    it('handles quotes, null, undefined and legitimate numbers cleanly', () => {
      expect(escapeCsvField(null)).toBe('""');
      expect(escapeCsvField(undefined)).toBe('""');
      expect(escapeCsvField(5000)).toBe('"5000"');
      expect(escapeCsvField('عادي "مع تنصيص"')).toBe('"عادي ""مع تنصيص"""');
    });

    it('formats numeric identifiers with ="<val>" syntax for Excel parity', () => {
      expect(escapeNumericId('00123456')).toBe('"=""00123456"""');
      expect(escapeNumericId('SHIFT-987654')).toBe('"=""SHIFT-987654"""');
      expect(escapeNumericId('=calc')).toBe(`"'=calc"`);
      expect(escapeNumericId(null)).toBe('""');
    });
  });

  describe('Cents Math Conversion', () => {
    it('accurately converts integer cents to Algerian Dinars without float anomalies', () => {
      expect(centsToDzd(100000)).toBe(1000);
      expect(centsToDzd(5050)).toBe(50.5);
      expect(centsToDzd(0)).toBe(0);
      expect(centsToDzd(undefined)).toBe(0);
      expect(centsToDzd(-25000)).toBe(-250);
    });
  });

  describe('generateShiftZReportCsv Content Generation', () => {
    const mockZReport: ZReportData = {
      shiftId: 'SHIFT-TEST-001',
      cashier: 'أحمد بن علي',
      openedAt: '2026-11-23 08:00',
      closedAt: '2026-11-23 16:00',
      openingCashCents: 500000, // 5,000 DZD
      closingCashCents: 1200000, // 12,000 DZD
      expectedCashCents: 1250000, // 12,500 DZD
      cashDiffCents: -50000, // -500 DZD shortage
      salesCount: 42,
      totalSalesCents: 850000, // 8,500 DZD
      breakdown: {
        openingCashCents: 500000,
        cashSalesCents: 850000,
        customerPaymentsCents: 100000,
        cashInEventsCents: 50000,
        supplierPaymentsCents: 150000,
        expensesCents: 100000,
        cashReturnsCents: 0,
        expectedCashCents: 1250000,
      },
      profitability: {
        revenueCents: 850000,
        cogsCents: 500000,
        grossProfitCents: 350000,
        expensesCents: 100000,
        netProfitCents: 250000,
        grossMarginPercent: 41.2,
        netMarginPercent: 29.4,
      },
    };

    it('includes UTF-8 BOM, store title, cashier, and shortage indicators', () => {
      const csv = generateShiftZReportCsv(mockZReport, 'سوبرماركت التوفيق');

      // Starts with UTF-8 BOM
      expect(csv.startsWith('\uFEFF')).toBe(true);

      // Contains store name and report header
      expect(csv).toContain('سوبرماركت التوفيق');
      expect(csv).toContain('SHIFT-TEST-001');
      expect(csv).toContain('أحمد بن علي');

      // Cash figures in Dinars
      expect(csv).toContain('"5000"'); // Opening float
      expect(csv).toContain('"12000"'); // Closing cash
      expect(csv).toContain('"-500"'); // Shortage
      expect(csv).toContain('عجز في الصندوق (-500 دج)');

      // Breakdown rows
      expect(csv).toContain('مبيعات نقدية صافية بالصندوق');
      expect(csv).toContain('سداد موردين نقداً من الصندوق');
      expect(csv).toContain('"8500"');
      expect(csv).toContain('"1500"');

      // Profitability rows
      expect(csv).toContain('تكلفة البضاعة المباعة (COGS)');
      expect(csv).toContain('صافي الربح النهائي (Net Profit)');
      expect(csv).toContain('41.2%');
      expect(csv).toContain('29.4%');
    });

    it('handles zero discrepancy with matched status', () => {
      const balancedReport: ZReportData = {
        ...mockZReport,
        closingCashCents: 1250000,
        cashDiffCents: 0,
      };

      const csv = generateShiftZReportCsv(balancedReport);
      expect(csv).toContain('متطابق تماماً (0 دج)');
      expect(csv).not.toContain('ملخص المبيعات بالمخزون السالب');
    });

    it('exports oversoldSummary section cleanly preserving negative stock numbers', () => {
      const reportWithOversold: ZReportData = {
        ...mockZReport,
        oversoldSummary: {
          oversoldSalesCount: 1,
          oversoldItemsCount: 1,
          totalOversoldQty: 3,
          hasZeroCostOversold: true,
          items: [
            {
              productId: 77,
              productName: 'حليب علب',
              totalOversoldQty: 3,
              occurrences: 1,
              minStockAfter: -3,
              hasMissingCost: true,
              lastSaleDocId: 'DOC-SALE-77',
            },
          ],
        },
      };

      const csv = generateShiftZReportCsv(reportWithOversold, 'سوبرماركت التوفيق');
      expect(csv).toContain('=== ملخص المبيعات بالمخزون السالب ===');
      expect(csv).toContain('حليب علب');
      expect(csv).toContain('"-3"');
      expect(csv).toContain('نعم (0 دج)');
      expect(csv).toContain('"=""DOC-SALE-77"""');
    });
  });
});
