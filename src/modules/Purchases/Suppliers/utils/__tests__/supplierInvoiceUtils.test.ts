import { describe, it, expect } from 'vitest';
import {
  extractTermDays,
  calculateInvoiceDueDate,
  getInvoiceRemainingAmount,
  getInvoiceDueStatus,
  computeSupplierInvoicesSummary,
  allocatePaymentToSpecificInvoices,
} from '../supplierInvoiceUtils';
import type { SupplierInvoice } from '../../../../../data/procurementTypes';

describe('supplierInvoiceUtils', () => {
  describe('extractTermDays', () => {
    it('returns 0 for cash/immediate terms', () => {
      expect(extractTermDays('دفع نقدي')).toBe(0);
      expect(extractTermDays('نقدي')).toBe(0);
      expect(extractTermDays('فوري')).toBe(0);
      expect(extractTermDays('عند الاستلام')).toBe(0);
      expect(extractTermDays('comptant')).toBe(0);
      expect(extractTermDays('cash on delivery')).toBe(0);
    });

    it('extracts number of days correctly from various phrases', () => {
      expect(extractTermDays('مؤجل 15 يوم')).toBe(15);
      expect(extractTermDays('30 يوما')).toBe(30);
      expect(extractTermDays('شيك 45 يوم')).toBe(45);
      expect(extractTermDays('60 days')).toBe(60);
    });

    it('returns default 30 days when term is unspecified or without numbers', () => {
      expect(extractTermDays(undefined)).toBe(30);
      expect(extractTermDays('')).toBe(30);
      expect(extractTermDays('دفع مؤجل غير محدد')).toBe(30);
    });
  });

  describe('calculateInvoiceDueDate', () => {
    it('sets due date to same day for immediate terms', () => {
      const dueDate = calculateInvoiceDueDate('2026-05-10T10:00:00Z', 'دفع نقدي');
      expect(dueDate).toBe('2026-05-10');
    });

    it('adds 15 days correctly', () => {
      const dueDate = calculateInvoiceDueDate('2026-05-10T00:00:00.000Z', 'مؤجل 15 يوم');
      expect(dueDate).toBe('2026-05-25');
    });

    it('adds 30 days by default when terms are undefined', () => {
      const dueDate = calculateInvoiceDueDate('2026-05-01T00:00:00.000Z');
      expect(dueDate).toBe('2026-05-31');
    });
  });

  describe('getInvoiceRemainingAmount', () => {
    it('calculates remaining amount correctly', () => {
      expect(getInvoiceRemainingAmount({ totalAmount: 10000, paidAmount: 4000 })).toBe(6000);
      expect(getInvoiceRemainingAmount({ totalAmount: 5000, paidAmount: 5000 })).toBe(0);
      expect(getInvoiceRemainingAmount({ totalAmount: 5000, paidAmount: 6000 })).toBe(0);
      expect(getInvoiceRemainingAmount({ totalAmount: 8000 })).toBe(8000);
    });

    it('maintains cent precision and does not prematurely round fractional dinars to zero', () => {
      // 100.50 DZD total, 100.10 DZD paid -> remaining must be exactly 0.40 DZD (not Math.round(0.40) === 0)
      const remaining = getInvoiceRemainingAmount({ totalAmount: 100.5, paidAmount: 100.1 });
      expect(remaining).toBe(0.4);
    });
  });

  describe('getInvoiceDueStatus', () => {
    const fixedNow = new Date('2026-06-15T12:00:00Z');

    it('returns paid for fully paid invoice', () => {
      const res = getInvoiceDueStatus(
        {
          status: 'مدفوعة',
          totalAmount: 10000,
          paidAmount: 10000,
          dueDate: '2026-06-01',
        },
        fixedNow
      );
      expect(res.status).toBe('paid');
      expect(res.label).toBe('مسددة بالكامل');
    });

    it('identifies overdue invoices', () => {
      const res = getInvoiceDueStatus(
        {
          status: 'غير مدفوعة',
          totalAmount: 10000,
          paidAmount: 0,
          dueDate: '2026-06-10', // 5 days past
        },
        fixedNow
      );
      expect(res.status).toBe('overdue');
      expect(res.daysDiff).toBe(5);
      expect(res.label).toContain('متأخرة 5 يوم');
    });

    it('identifies due today invoices', () => {
      const res = getInvoiceDueStatus(
        {
          status: 'دفع جزئي',
          totalAmount: 10000,
          paidAmount: 3000,
          dueDate: '2026-06-15',
        },
        fixedNow
      );
      expect(res.status).toBe('due_today');
      expect(res.label).toBe('مستحقة اليوم');
    });

    it('identifies due soon invoices within 7 days', () => {
      const res = getInvoiceDueStatus(
        {
          status: 'غير مدفوعة',
          totalAmount: 10000,
          paidAmount: 0,
          dueDate: '2026-06-18', // 3 days remaining
        },
        fixedNow
      );
      expect(res.status).toBe('due_soon');
      expect(res.daysDiff).toBe(3);
    });

    it('identifies current invoices more than 7 days ahead', () => {
      const res = getInvoiceDueStatus(
        {
          status: 'غير مدفوعة',
          totalAmount: 10000,
          paidAmount: 0,
          dueDate: '2026-06-30', // 15 days ahead
        },
        fixedNow
      );
      expect(res.status).toBe('current');
      expect(res.daysDiff).toBe(15);
    });
  });

  describe('computeSupplierInvoicesSummary', () => {
    const fixedNow = new Date('2026-06-15T12:00:00Z');
    const sampleInvoices: SupplierInvoice[] = [
      {
        id: 'INV-1',
        supplierId: 'SUP-1',
        date: '2026-05-01',
        dueDate: '2026-06-01', // overdue by 14 days
        totalAmount: 20000,
        paidAmount: 5000,
        status: 'دفع جزئي',
        items: [],
      },
      {
        id: 'INV-2',
        supplierId: 'SUP-1',
        date: '2026-06-01',
        dueDate: '2026-06-25', // due in 10 days
        totalAmount: 15000,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: [],
      },
      {
        id: 'INV-3',
        supplierId: 'SUP-1',
        date: '2026-05-15',
        dueDate: '2026-06-10',
        totalAmount: 10000,
        paidAmount: 10000,
        status: 'مدفوعة',
        items: [],
      },
      {
        id: 'INV-4',
        supplierId: 'SUP-2',
        date: '2026-06-01',
        dueDate: '2026-06-10',
        totalAmount: 50000,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: [],
      },
    ];

    it('calculates summary for specific supplier', () => {
      const summary = computeSupplierInvoicesSummary(sampleInvoices, 'SUP-1', fixedNow);
      expect(summary.totalInvoices).toBe(3);
      expect(summary.unpaidInvoices).toBe(2);
      expect(summary.overdueInvoices).toBe(1);
      expect(summary.totalUnpaidAmount).toBe(15000 + 15000); // (20000-5000) + 15000 = 30000
      expect(summary.totalOverdueAmount).toBe(15000); // from INV-1
      expect(summary.nextDueDate).toBe('2026-06-25');
    });

    it('calculates global summary when supplierId is omitted', () => {
      const summary = computeSupplierInvoicesSummary(sampleInvoices, undefined, fixedNow);
      expect(summary.totalInvoices).toBe(4);
      expect(summary.unpaidInvoices).toBe(3);
      expect(summary.overdueInvoices).toBe(2); // INV-1 and INV-4
      expect(summary.totalOverdueAmount).toBe(15000 + 50000);
    });
  });

  describe('allocatePaymentToSpecificInvoices', () => {
    const invoices: SupplierInvoice[] = [
      {
        id: 'INV-10',
        supplierId: 'SUP-1',
        date: '2026-06-01',
        totalAmount: 10000,
        paidAmount: 2000,
        status: 'دفع جزئي',
        items: [],
      },
      {
        id: 'INV-20',
        supplierId: 'SUP-1',
        date: '2026-06-05',
        totalAmount: 5000,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: [],
      },
    ];

    it('fully pays an invoice when allocated remaining balance', () => {
      const res = allocatePaymentToSpecificInvoices(
        [{ invoiceId: 'INV-10', amount: 8000 }],
        invoices
      );

      expect(res.totalAllocated).toBe(8000);
      expect(res.allocationResults[0]?.newPaid).toBe(10000);
      expect(res.allocationResults[0]?.newStatus).toBe('مدفوعة');

      const updatedInv10 = res.updatedInvoices.find(i => i.id === 'INV-10');
      expect(updatedInv10?.paidAmount).toBe(10000);
      expect(updatedInv10?.status).toBe('مدفوعة');
    });

    it('partially pays an invoice', () => {
      const res = allocatePaymentToSpecificInvoices(
        [{ invoiceId: 'INV-20', amount: 2500 }],
        invoices
      );

      expect(res.totalAllocated).toBe(2500);
      expect(res.allocationResults[0]?.newPaid).toBe(2500);
      expect(res.allocationResults[0]?.newStatus).toBe('دفع جزئي');

      const updatedInv20 = res.updatedInvoices.find(i => i.id === 'INV-20');
      expect(updatedInv20?.paidAmount).toBe(2500);
      expect(updatedInv20?.status).toBe('دفع جزئي');
    });
  });
});
