import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SupplierPaymentModal } from '../components/SupplierPaymentModal';
import { PurchaseOrderDetailModal } from '../components/PurchaseOrderDetailModal';
import { SupplierFormModal } from '../components/SupplierFormModal';
import SupplierStatementView from '../components/SupplierStatement';
import SupplierProfile from '../components/SupplierProfile';
import SuppliersPage from '../index';
import { useStore } from '../../../../store/useStore';
import { MobileAPI } from '../../../../api/client';
import type { Supplier, PurchaseOrder, SupplierInvoice } from '../../../../data/procurementTypes';
import type { SupplierStatement } from '../utils/supplierLedger';

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue('outbox-job-id'),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockSupplier: Supplier = {
  id: 'sup-101',
  name: 'شركة النور للمشروبات',
  company: 'النور للتوزيع',
  category: 'مشروبات وعصائر',
  phone: '0555123456',
  phoneSecondary: '0666123456',
  address: 'المنطقة الصناعية - الرويبة',
  marketRegion: 'الجزائر العاصمة',
  nif: '000123456789',
  rc: '16/00-123456',
  nis: '1234567890',
  articleNo: '1600123',
  ccp: '0012345678 Clé 22',
  rib: '002 00123 1234567890 44',
  debt: 15000,
  outstandingBalance: 15000,
  creditLimit: 200000,
  status: 'نشط',
  lastSupply: '2026-11-10',
  regDate: '2026-01-01',
  paymentTerms: 'دفع مؤجل',
  driverName: 'أحمد السائق',
  driverPlate: '00123-116-16',
  internalNotes: 'مورد موثوق',
  communicationMethod: 'الهاتف',
};

const mockOrder: PurchaseOrder = {
  id: 'PO-2026-99',
  supplierId: 'sup-101',
  date: '2026-11-15',
  status: 'قيد الموافقة',
  totalAmount: 45000,
  items: [
    {
      id: 'item-1',
      barcode: '613000123456',
      productName: 'عصير برتقال 1 لتر',
      qty: 300,
      unit: 'حبة',
      unitPrice: 150,
      total: 45000,
      receivedQty: 0,
      expiryDate: '2027-05-01',
    },
  ],
};

describe('Suppliers and Purchases Modals & Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      suppliers: [mockSupplier],
      purchaseOrders: [mockOrder],
      documents: [],
      supplierInvoices: [],
      supplierReturns: [],
      products: [
        {
          id: 'prod-1',
          name: 'عصير برتقال 1 لتر',
          barcode: '613000123456',
          price: 180,
          sellPrice: 180,
          buyPrice: 150,
          shopStock: 50,
          warehouseStock: 50,
          minStock: 5,
          category: 'مشروبات',
        },
      ],
    });
  });

  describe('SupplierPaymentModal', () => {
    it('يعرض رصيد الدين المستحق ويدعم زر سداد كامل الدين', () => {
      const onConfirm = vi.fn();
      render(
        <SupplierPaymentModal
          isOpen={true}
          onClose={vi.fn()}
          supplier={mockSupplier}
          currentBalance={15000}
          onConfirmPayment={onConfirm}
        />
      );

      expect(screen.getByText('تسجيل دفعة للمورد')).toBeInTheDocument();
      expect(screen.getByText(/15[\s\u202f]*000/)).toBeInTheDocument();

      const payFullBtn = screen.getByText('سداد كامل الدين');
      fireEvent.click(payFullBtn);

      const input = screen.getByPlaceholderText('0') as HTMLInputElement;
      expect(input.value).toBe('15000');
    });

    it('يمنع التسجيل في حال تجاوز المبلغ رصيد الدين إلا بعد تفعيل خيار الدفعة المسبقة', async () => {
      const onConfirm = vi.fn();
      render(
        <SupplierPaymentModal
          isOpen={true}
          onClose={vi.fn()}
          supplier={mockSupplier}
          currentBalance={10000}
          onConfirmPayment={onConfirm}
        />
      );

      const input = screen.getByPlaceholderText('0');
      fireEvent.change(input, { target: { value: '25000' } });

      // تظهر بطاقة التنبيه بالدفعة المسبقة
      expect(screen.getByText(/يتجاوز رصيد الدين الحالي/)).toBeInTheDocument();

      const submitBtn = screen.getByRole('button', { name: /تأكيد تسجيل الدفعة/i });
      expect(submitBtn).toBeDisabled();

      // تفعيل خيار الدفعة المسبقة
      const checkbox = screen.getByRole('checkbox');
      fireEvent.click(checkbox);
      expect(submitBtn).not.toBeDisabled();

      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 25000,
            allowAdvancePayment: true,
          })
        );
      });
    });

    it('يتعامل مع الرصيد الصفري كدفعة مسبقة ويشترط تفعيل الخيار لإرسال allowAdvancePayment: true', async () => {
      const onConfirm = vi.fn();
      render(
        <SupplierPaymentModal
          isOpen={true}
          onClose={vi.fn()}
          supplier={mockSupplier}
          currentBalance={0}
          onConfirmPayment={onConfirm}
        />
      );

      const input = screen.getByPlaceholderText('0');
      fireEvent.change(input, { target: { value: '5000' } });

      // تظهر بطاقة التنبيه لأن المبلغ يتجاوز رصيد الصفر
      expect(screen.getByText(/يتجاوز رصيد الدين الحالي/)).toBeInTheDocument();

      const submitBtn = screen.getByRole('button', { name: /تأكيد تسجيل الدفعة/i });
      expect(submitBtn).toBeDisabled();

      // تفعيل خيار الدفعة المسبقة
      const checkbox = screen.getByRole('checkbox');
      fireEvent.click(checkbox);
      expect(submitBtn).not.toBeDisabled();

      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 5000,
            allowAdvancePayment: true,
          })
        );
      });
    });

    it('يرسل وسيلة الدفع والملاحظات والمرجع بشكل صحيح عند السداد العادي', async () => {
      const onConfirm = vi.fn();
      render(
        <SupplierPaymentModal
          isOpen={true}
          onClose={vi.fn()}
          supplier={mockSupplier}
          currentBalance={20000}
          onConfirmPayment={onConfirm}
        />
      );

      fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '5000' } });
      fireEvent.click(screen.getByText('الخزينة المركزية'));
      fireEvent.change(screen.getByPlaceholderText('مثال: REC-9842'), {
        target: { value: 'REC-TEST-01' },
      });
      fireEvent.change(screen.getByPlaceholderText('دفعة توريد بضاعة...'), {
        target: { value: 'دفعة نقدية تحت الحساب' },
      });

      const submitBtn = screen.getByRole('button', { name: /تأكيد تسجيل الدفعة/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith({
          amount: 5000,
          paymentMethod: 'safe',
          reference: 'REC-TEST-01',
          notes: 'دفعة نقدية تحت الحساب',
          allowAdvancePayment: false,
        });
      });
    });

    it('يدعم وضع تسديد فواتير محددة وتخصيص المبالغ (Phase 4)', async () => {
      const onConfirm = vi.fn();
      const mockInvoices: SupplierInvoice[] = [
        {
          id: 'INV-TEST-1',
          invoiceNumber: 'FAC-9901',
          supplierId: mockSupplier.id,
          date: '2026-05-01',
          dueDate: '2026-05-15',
          totalAmount: 12000,
          paidAmount: 2000,
          status: 'دفع جزئي',
          items: [],
        },
      ];

      render(
        <SupplierPaymentModal
          isOpen={true}
          onClose={vi.fn()}
          supplier={mockSupplier}
          currentBalance={10000}
          invoices={mockInvoices}
          onConfirmPayment={onConfirm}
        />
      );

      // التبديل إلى وضع تسديد فواتير محددة
      const specificModeBtn = screen.getByRole('button', { name: /تسديد فواتير محددة/i });
      fireEvent.click(specificModeBtn);

      // التحقق من ظهور الفاتورة ورقمها
      expect(screen.getByText('FAC-9901')).toBeInTheDocument();

      // تحديد الفاتورة عبر النقر على خانة الاختيار
      const checkbox = screen.getByRole('checkbox');
      fireEvent.click(checkbox);

      // التحقق من تفعيل زر سداد الفواتير بالمبلغ المحسوب تلقائياً
      const submitBtn = screen.getByRole('button', { name: /تسديد الفواتير/i });
      expect(submitBtn).toBeInTheDocument();
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 10000,
            allocatedInvoices: [
              {
                invoiceId: 'INV-TEST-1',
                allocatedAmount: 10000,
              },
            ],
          })
        );
      });
    });
  });

  describe('PurchaseOrderDetailModal', () => {
    it('يعرض تفاصيل أمر الشراء وجدول الأصناف', () => {
      render(
        <PurchaseOrderDetailModal
          isOpen={true}
          onClose={vi.fn()}
          order={mockOrder}
          supplierName="شركة النور للمشروبات"
          onConfirmReceipt={vi.fn()}
          onPrint={vi.fn()}
        />
      );

      expect(screen.getByText('تفاصيل أمر الشراء #PO-2026-99')).toBeInTheDocument();
      expect(screen.getByText('شركة النور للمشروبات')).toBeInTheDocument();
      expect(screen.getByText('عصير برتقال 1 لتر')).toBeInTheDocument();
      expect(screen.getByText('300 حبة')).toBeInTheDocument();
      expect(screen.getByText('قيد الموافقة')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /تأكيد الاستلام وتغذية المخزون/i })
      ).toBeInTheDocument();
    });

    it('يستدعي onConfirmReceipt عند تأكيد الاستلام', () => {
      const onConfirmReceipt = vi.fn();
      render(
        <PurchaseOrderDetailModal
          isOpen={true}
          onClose={vi.fn()}
          order={mockOrder}
          supplierName="شركة النور للمشروبات"
          onConfirmReceipt={onConfirmReceipt}
          onPrint={vi.fn()}
        />
      );

      const confirmBtn = screen.getByRole('button', { name: /تأكيد الاستلام وتغذية المخزون/i });
      fireEvent.click(confirmBtn);

      expect(onConfirmReceipt).toHaveBeenCalledWith(mockOrder);
    });

    it('يستدعي onPrint عند النقر على زر الطباعة', () => {
      const onPrint = vi.fn();
      render(
        <PurchaseOrderDetailModal
          isOpen={true}
          onClose={vi.fn()}
          order={mockOrder}
          supplierName="شركة النور للمشروبات"
          onConfirmReceipt={vi.fn()}
          onPrint={onPrint}
        />
      );

      const printBtn = screen.getByRole('button', { name: /طباعة أمر الشراء/i });
      fireEvent.click(printBtn);

      expect(onPrint).toHaveBeenCalledWith(mockOrder);
    });
  });

  describe('SupplierFormModal & Fiscal Data', () => {
    it('يسمح بفتح القسم الجبائي وإدخال السجل التجاري NIF و RC ورقم الشاحنة', () => {
      const onSave = vi.fn();
      render(
        <SupplierFormModal
          isOpen={true}
          onClose={vi.fn()}
          onSave={onSave}
          editingSupplier={mockSupplier}
        />
      );

      expect(screen.getByText('تعديل بيانات المورد')).toBeInTheDocument();
      expect(screen.getByDisplayValue('00123-116-16')).toBeInTheDocument(); // Matricule truck
      expect(screen.getByDisplayValue('000123456789')).toBeInTheDocument(); // NIF

      const saveBtn = screen.getByRole('button', { name: /حفظ التعديلات/i });
      fireEvent.click(saveBtn);

      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          nif: '000123456789',
          driverPlate: '00123-116-16',
        })
      );
    });
  });

  describe('SupplierStatementView & Printing', () => {
    it('يعرض كشف الحساب ويدعم زر طباعة كشف الحساب الرسمي', () => {
      const mockStatement: SupplierStatement = {
        totalDebt: 15000,
        aging: {
          d0_30: 10000,
          d31_60: 5000,
          d61_90: 0,
          d90_plus: 0,
        },
        rows: [
          {
            id: 'doc-1',
            date: '2026-11-01',
            label: 'فاتورة توريد مشروبات',
            kind: 'invoice',
            amount: 15000,
            runningBalance: 15000,
          },
        ],
      };

      const originalOpen = window.open;
      const mockPrint = vi.fn();
      const mockClose = vi.fn();
      const mockDocumentWrite = vi.fn();
      window.open = vi.fn().mockReturnValue({
        document: {
          write: mockDocumentWrite,
          close: vi.fn(),
        },
        focus: vi.fn(),
        print: mockPrint,
        close: mockClose,
      });

      render(
        <SupplierStatementView
          statement={mockStatement}
          supplierName="شركة النور للمشروبات"
          onBack={vi.fn()}
        />
      );

      expect(screen.getByText('كشف حساب دفتري — شركة النور للمشروبات')).toBeInTheDocument();
      expect(screen.getByText('طباعة كشف الحساب')).toBeInTheDocument();

      const printBtn = screen.getByText('طباعة كشف الحساب');
      fireEvent.click(printBtn);

      expect(window.open).toHaveBeenCalledWith('', '_blank');
      expect(mockPrint).toHaveBeenCalled();

      window.open = originalOpen;
    });
  });

  describe('SuppliersPage Integration & Enhancements', () => {
    it('يعرض زر إضافة مورد جديد ويفتح نافذة الإضافة', () => {
      render(<SuppliersPage />);

      const addBtn = screen.getByRole('button', { name: /مورد جديد/i });
      expect(addBtn).toBeInTheDocument();

      fireEvent.click(addBtn);
      expect(screen.getByText('إضافة مورد جديد')).toBeInTheDocument();
    });

    it('يدخل لملف المورد ويوفر زر الرجوع لقائمة الموردين', () => {
      render(<SuppliersPage />);

      const viewProfileBtn = screen.getByRole('button', { name: /عرض الملف/i });
      fireEvent.click(viewProfileBtn);

      expect(screen.getByText('شركة النور للمشروبات')).toBeInTheDocument();
      expect(screen.getByText('تسجيل دفعة')).toBeInTheDocument();

      const backBtn = screen.getByTitle('الرجوع لقائمة الموردين');
      expect(backBtn).toBeInTheDocument();

      fireEvent.click(backBtn);
      expect(screen.getByRole('button', { name: /مورد جديد/i })).toBeInTheDocument();
    });

    it('يتيح زر السداد السريع المباشر من جدول الموردين لفتح نافذة السداد بنقرة واحدة', () => {
      render(<SuppliersPage />);

      // زر سداد السريع المباشر في الجدول
      const quickPayBtn = screen.getByRole('button', { name: /سداد/i });
      expect(quickPayBtn).toBeInTheDocument();

      fireEvent.click(quickPayBtn);
      // التحقق من فتح نافذة السداد مباشرة
      expect(screen.getByText('تسجيل دفعة للمورد')).toBeInTheDocument();
    });

    it('يدعم فلاتر الـ KPIs التفاعلية لتصفية الموردين', () => {
      render(<SuppliersPage />);

      // النقر على كرت موردون مدينون
      const debtorsKpiBtn = screen.getByRole('button', { name: /موردون مدينون/i });
      fireEvent.click(debtorsKpiBtn);

      expect(screen.getByText('إلغاء الفلترة ✕')).toBeInTheDocument();

      // إلغاء الفلترة
      fireEvent.click(screen.getByText('إلغاء الفلترة ✕'));
      expect(screen.queryByText('إلغاء الفلترة ✕')).toBeNull();
    });

    it('يتيح زر تصدير الموردين Excel ويدعو دالة التصدير بنجاح (Phase 3)', () => {
      render(<SuppliersPage />);

      const exportBtn = screen.getByRole('button', { name: /تصدير Excel/i });
      expect(exportBtn).toBeInTheDocument();

      // محاكاة النقر على تصدير الموردين
      fireEvent.click(exportBtn);
    });

    it('يتيح زر تصدير كشف الحساب Excel في SupplierStatementView (Phase 3)', () => {
      const mockStatement = {
        rows: [],
        totalDebt: 15000,
        aging: { d0_30: 15000, d31_60: 0, d61_90: 0, d90_plus: 0 },
      };

      render(
        <SupplierStatementView
          statement={mockStatement}
          supplierName="شركة النور للمشروبات"
          onBack={vi.fn()}
        />
      );

      const exportStatementBtn = screen.getByRole('button', { name: /تصدير Excel/i });
      expect(exportStatementBtn).toBeInTheDocument();
      fireEvent.click(exportStatementBtn);
    });

    it('يعرض قسم فواتير الشراء وآجال الاستحقاق وأزرار السداد في SupplierProfile (Phase 4)', () => {
      const onPayInvoice = vi.fn();
      const mockInvoices: SupplierInvoice[] = [
        {
          id: 'INV-PROF-1',
          invoiceNumber: 'FAC-7700',
          supplierId: mockSupplier.id,
          date: '2026-05-10',
          dueDate: '2026-05-25',
          totalAmount: 30000,
          paidAmount: 10000,
          status: 'دفع جزئي',
          items: [],
        },
      ];

      render(
        <SupplierProfile
          supplier={mockSupplier}
          balance={20000}
          aging={{ d0_30: 20000, d31_60: 0, d61_90: 0, d90_plus: 0 }}
          recentDocs={[]}
          invoices={mockInvoices}
          onEdit={vi.fn()}
          onViewStatement={vi.fn()}
          onMakePayment={vi.fn()}
          onPayInvoice={onPayInvoice}
        />
      );

      // التحقق من عنوان قسم الفواتير وآجال الاستحقاق
      expect(screen.getByText(/فواتير الشراء وآجال الاستحقاق/i)).toBeInTheDocument();
      expect(screen.getByText('FAC-7700')).toBeInTheDocument();

      // النقر على زر سداد الفاتورة
      const payInvoiceBtn = screen.getByRole('button', { name: /سداد/i });
      fireEvent.click(payInvoiceBtn);

      expect(onPayInvoice).toHaveBeenCalledWith('INV-PROF-1');
    });

    it('[OCR-W4] يعرض شارة عدّاد المسودات والاستلامات الهاتفية المعلقة على تبويب أوامر الشراء', async () => {
      const draftsSpy = vi.spyOn(MobileAPI, 'getPendingOcrDrafts').mockResolvedValue({
        success: true,
        drafts: [
          {
            id: 1,
            supplier_name: 'مورد',
            invoice_number: 'BL-1',
            status: 'pending',
            created_at: 0,
            payload: { success: true, products: [] },
          } as unknown as import('../../../../api/client').PendingOcrDraft,
          {
            id: 2,
            supplier_name: 'مورد',
            invoice_number: 'BL-2',
            status: 'pending',
            created_at: 0,
            payload: { success: true, products: [] },
          } as unknown as import('../../../../api/client').PendingOcrDraft,
        ],
      });
      const receiptsSpy = vi.spyOn(MobileAPI, 'getPendingReceipts').mockResolvedValue({
        success: true,
        receipts: [
          {
            id: 50,
            event_id: 'ev-50',
            device_id: 'dev-1',
            device_name: 'هاتف',
            po_id: null,
            supplier_id: null,
            location: 'shop',
            items: [],
            status: 'pending',
            created_at: 0,
          },
        ],
      });

      try {
        render(<SuppliersPage />);
        const badge = await screen.findByTestId('po-pending-inbox-badge');
        expect(badge).toHaveTextContent('3');
      } finally {
        draftsSpy.mockRestore();
        receiptsSpy.mockRestore();
      }
    });
  });
});
