import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CashFlowModal } from '../CashFlowModal';
import { ZReportModal, type ZReportData } from '../ZReportModal';
import { useStore } from '../../../../../store/useStore';
import type { Supplier } from '../../../../../data/procurementTypes';

describe('Algerian Shift Close, Reconciliation & Supplier Payout', () => {
  const mockSuppliers: Supplier[] = [
    {
      id: 'sup-101',
      name: 'سفيان للألبان ومشتقات الحليب',
      company: 'مجمع سفيان',
      category: 'ألبان',
      phone: '0550123456',
      phoneSecondary: '',
      address: 'الجزائر العاصمة',
      marketRegion: 'الوسط',
      nif: '001916012345678',
      rc: '16/00-1234567B19',
      nis: '12345678901',
      articleNo: '16123456789',
      ccp: '12345678 clé 90',
      rib: '00100123456789012345',
      debt: 15000,
      outstandingBalance: 15000,
      creditLimit: 500000,
      lastSupply: '2026-11-10',
      regDate: '2025-01-01',
      paymentTerms: 'نقدي',
      driverName: 'عمر',
      driverPlate: '00123-116-16',
      internalNotes: '',
      communicationMethod: 'phone',
      isArchived: false,
    },
    {
      id: 'sup-102',
      name: 'مؤسسة الرويبة للمشروبات',
      company: 'الرويبة',
      category: 'مشروبات',
      phone: '0660987654',
      phoneSecondary: '',
      address: 'الرويبة',
      marketRegion: 'الوسط',
      nif: '',
      rc: '',
      nis: '',
      articleNo: '',
      ccp: '',
      rib: '',
      debt: 0,
      outstandingBalance: 0,
      creditLimit: 200000,
      lastSupply: '2026-11-12',
      regDate: '2025-01-01',
      paymentTerms: 'مؤجل',
      driverName: '',
      driverPlate: '',
      internalNotes: '',
      communicationMethod: 'phone',
      isArchived: false,
    },
  ];

  beforeEach(() => {
    useStore.setState({ suppliers: mockSuppliers });
  });

  describe('CashFlowModal: Supplier Payout (Décaissement Fournisseur)', () => {
    it('allows selecting a supplier and pays out from drawer with auto-filled reason and debt preset', () => {
      const confirmMock = vi.fn();
      const closeMock = vi.fn();

      render(<CashFlowModal isOpen={true} onClose={closeMock} onConfirm={confirmMock} />);

      // التبديل إلى تسديد لمورد
      const supplierTabBtn = screen.getByText(/تسديد لمورد/);
      fireEvent.click(supplierTabBtn);

      // يظهر حقل اختيار المورد
      const selectElement = screen.getByLabelText('اختر المورد');
      expect(selectElement).toBeTruthy();

      // اختيار المورد الأول
      fireEvent.change(selectElement, { target: { value: 'sup-101' } });

      // التحقق من ظهور الدين المستحق وزر تسديد كامل الدين
      expect(screen.getByText(/الدين المستحق للمورد:/)).toBeTruthy();
      expect(screen.getAllByText(/15.*دج/).length).toBeGreaterThan(0);

      const payFullDebtBtn = screen.getByText('تسديد كامل الدين');
      fireEvent.click(payFullDebtBtn);

      const amountInput = screen.getByPlaceholderText('0') as HTMLInputElement;
      expect(amountInput.value).toBe('15000');

      // تأكيد الحركة
      const submitBtn = screen.getByText('تسجيل الحركة');
      fireEvent.click(submitBtn);

      expect(confirmMock).toHaveBeenCalledWith(
        15000,
        'تسديد دفعة للمورد: سفيان للألبان ومشتقات الحليب',
        'out',
        'sup-101',
        'سفيان للألبان ومشتقات الحليب'
      );
      expect(closeMock).toHaveBeenCalledTimes(1);
    });

    it('clicking "دفع فاتورة مورد" preset activates supplier mode automatically', () => {
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />);

      const supplierChip = screen.getByText('دفع فاتورة مورد');
      fireEvent.click(supplierChip);

      // يجب أن يتفعل وضع المورد ويظهر حقل الاختيار
      expect(screen.getByLabelText('اختر المورد')).toBeTruthy();
      expect(screen.getByText(/الدين المستحق للمورد:/)).toBeTruthy();
    });
  });

  describe('ZReportModal: Algerian Drawer Reconciliation & Net Profit Card', () => {
    const mockZReport: ZReportData = {
      shiftId: 'SHIFT-DZ-2026-99',
      cashier: 'أمين المشرف',
      openedAt: '2026-11-15T08:00:00Z',
      closedAt: '2026-11-15T22:00:00Z',
      openingCashCents: 1500000, // 15,000 DA
      closingCashCents: 8500000, // 85,000 DA
      expectedCashCents: 8500000,
      cashDiffCents: 0,
      salesCount: 85,
      totalSalesCents: 9000000, // 90,000 DA
      breakdown: {
        openingCashCents: 1500000, // 15,000 DA
        cashSalesCents: 8000000, // +80,000 DA
        customerPaymentsCents: 1000000, // +10,000 DA تحصيل كريدي
        cashInEventsCents: 0,
        supplierPaymentsCents: 1500000, // -15,000 DA تسديد مورد حليب
        expensesCents: 500000, // -5,000 DA مصاريف ونثريات
        cashReturnsCents: 0,
        expectedCashCents: 8500000, // 15,000 + 80,000 + 10,000 - 15,000 - 5,000 = 85,000 DA
      },
      profitability: {
        revenueCents: 9000000, // 90,000 DA
        cogsCents: 6750000, // -67,500 DA (سعر الشراء)
        grossProfitCents: 2250000, // +22,500 DA (مجمل الربح)
        expensesCents: 500000, // -5,000 DA
        netProfitCents: 1750000, // +17,500 DA صافي الفائدة لليوم!
        grossMarginPercent: 25.0,
        netMarginPercent: 19.4,
      },
    };

    it('renders comprehensive drawer reconciliation breakdown correctly', () => {
      render(<ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockZReport} />);

      // عنوان موازنة الدرج
      expect(screen.getByText(/موازنة الدرج النقدي/)).toBeTruthy();

      // بنود الموازنة
      expect(screen.getByText(/رصيد البداية \(Fond de caisse\):/)).toBeTruthy();
      expect(screen.getByText(/\(\+\) مبيعات نقدية مقبوضة:/)).toBeTruthy();
      expect(screen.getByText(/\(\+\) تحصيل ديون الزبائن \(كريدي\):/)).toBeTruthy();
      expect(screen.getByText(/\(-\) سحب دفعات الموردين \(Décaissements\):/)).toBeTruthy();
      expect(screen.getByText(/\(-\) مصاريف ونثريات الصندوق:/)).toBeTruthy();
      expect(screen.getByText(/المبلغ النظري المتوقع بالدرج:/)).toBeTruthy();
      expect(screen.getByText(/الصندوق مطابق تماماً/)).toBeTruthy();
    });

    it('renders net profit card with gross profit, expenses and net profit', () => {
      render(<ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockZReport} />);

      // بطاقة الفائدة الصافية
      expect(screen.getByText(/بطاقة الفائدة الصافية \(Bénéfice Net\)/)).toBeTruthy();
      expect(screen.getByText(/هامش صافي: 19.4%/)).toBeTruthy();
      expect(screen.getByText(/إجمالي المبيعات الصافية \(رقم الأعمال\):/)).toBeTruthy();
      expect(screen.getByText(/تكلفة البضاعة المباعة \(سعر الشراء \/ COGS\):/)).toBeTruthy();
      expect(screen.getByText(/مجمل الربح الخام \(Marge Brute\):/)).toBeTruthy();
      expect(screen.getByText(/صافي الفائدة النهائي للوردية \(Bénéfice Net\)/)).toBeTruthy();
    });

    it('displays shortage alert when cash drawer has a deficit', () => {
      const shortageReport: ZReportData = {
        ...mockZReport,
        closingCashCents: 8000000,
        cashDiffCents: -500000,
      };

      render(<ZReportModal isOpen={true} onClose={vi.fn()} zReport={shortageReport} />);
      expect(screen.getByText('عجز في الصندوق')).toBeTruthy();
    });
  });
});
