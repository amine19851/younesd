import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import PurchaseOrdersTab from '../PurchaseOrdersTab';
import { useStore } from '../../../../store/useStore';
import { MobileAPI } from '../../../../api/client';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
  notifyError: vi.fn(),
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

describe('PurchaseOrdersTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      purchaseOrders: [],
      suppliers: [
        {
          id: 'sup-uuid-1',
          name: 'مؤسسة الأطلس',
          company: 'الأطلس التجارية',
          category: 'مواد غذائية',
          phone: '0550111222',
          phoneSecondary: '',
          address: 'الجزائر',
          marketRegion: 'الوسط',
          nif: '',
          rc: '',
          nis: '',
          articleNo: '',
          ccp: '',
          rib: '',
          debt: 0,
          creditLimit: 100000,
          lastSupply: '',
          regDate: '2026-01-01',
          paymentTerms: 'نقدي',
          driverName: '',
          driverPlate: '',
          internalNotes: '',
          communicationMethod: 'phone',
          outstandingBalance: 0,
        },
      ],
      products: [],
    });
  });

  it('does not inject fake PO-2026-001 fallback when store is empty', () => {
    render(<PurchaseOrdersTab />);
    expect(screen.queryByText('PO-2026-001')).toBeNull();
    expect(screen.getByText('لا توجد أوامر شراء مطابقة')).toBeInTheDocument();
  });

  it('filters purchase orders by search query and preserves string UUID supplierId on creation', () => {
    useStore.setState({
      purchaseOrders: [
        {
          id: 'PO-101',
          supplierId: 'sup-uuid-1',
          date: '2026-10-01',
          status: 'مستلم',
          totalAmount: 5000,
          items: [
            {
              id: 'item-1',
              productName: 'سكر أبيض',
              qty: 10,
              unit: 'حبة',
              unitPrice: 500,
              total: 5000,
              receivedQty: 10,
            },
          ],
        },
        {
          id: 'PO-202',
          supplierId: 'sup-uuid-other',
          date: '2026-10-02',
          status: 'قيد الموافقة',
          totalAmount: 2000,
          items: [
            {
              id: 'item-2',
              productName: 'زيت نباتي',
              qty: 4,
              unit: 'حبة',
              unitPrice: 500,
              total: 2000,
              receivedQty: 0,
            },
          ],
        },
      ],
    });

    render(<PurchaseOrdersTab />);
    expect(screen.getByText('PO-101')).toBeInTheDocument();
    expect(screen.getByText('PO-202')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('بحث برقم الأمر أو المورد...');
    fireEvent.change(searchInput, { target: { value: 'الأطلس' } });
    expect(screen.getByText('PO-101')).toBeInTheDocument();
    expect(screen.queryByText('PO-202')).toBeNull();

    // Clear search and create a new PO with UUID supplierId
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /أمر شراء جديد/i }));

    const supplierSelect = document.querySelector('select') as HTMLSelectElement;
    expect(supplierSelect).toBeTruthy();
    fireEvent.change(supplierSelect, { target: { value: 'sup-uuid-1' } });
    expect(supplierSelect.value).toBe('sup-uuid-1');

    fireEvent.change(screen.getByPlaceholderText('اسم المنتج (ابحث أو اكتب)'), {
      target: { value: 'عصير طبيعي' },
    });
    fireEvent.change(screen.getByPlaceholderText('الكمية'), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByPlaceholderText('سعر الوحدة'), {
      target: { value: '120' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة للقائمة' }));

    fireEvent.click(screen.getByRole('button', { name: 'حفظ واعتماد الأمر' }));

    const updatedOrders = useStore.getState().purchaseOrders;
    expect(updatedOrders[0]?.supplierId).toBe('sup-uuid-1');
    expect(updatedOrders[0]?.totalAmount).toBe(600);
  });

  it('automatically creates a linked SupplierInvoice in store upon confirming PO receipt (Phase 1)', async () => {
    useStore.setState({
      supplierInvoices: [],
      purchaseOrders: [
        {
          id: 'PO-303',
          supplierId: 'sup-uuid-1',
          date: '2026-11-16',
          status: 'معتمد',
          totalAmount: 15000,
          items: [
            {
              id: 'it-1',
              productName: 'حليب معقم 1 لتر',
              qty: 150,
              unit: 'حبة',
              unitPrice: 100,
              total: 15000,
              receivedQty: 0,
            },
          ],
        },
      ],
      products: [
        {
          id: 'prod-1',
          name: 'حليب معقم 1 لتر',
          sellPrice: 120,
          sellPriceCents: 12000,
          buyPrice: 100,
          buyPriceCents: 10000,
          warehouseStock: 20,
          category: 'عام',
        } as unknown as import('../../../../shared/types').Product,
      ],
    });

    render(<PurchaseOrdersTab />);

    // Open detail modal for PO-303
    fireEvent.click(screen.getByTitle('التفاصيل'));

    expect(screen.getByText('تفاصيل أمر الشراء #PO-303')).toBeInTheDocument();
    expect(screen.getByText('تأكيد الاستلام وتغذية المخزون')).toBeInTheDocument();

    // Confirm receipt
    fireEvent.click(screen.getByText('تأكيد الاستلام وتغذية المخزون'));

    // Check store state: PO is now received
    const state = useStore.getState();
    expect(state.purchaseOrders[0]?.status).toBe('مستلم');

    // Check store state: linked SupplierInvoice was created automatically
    expect(state.supplierInvoices.length).toBe(1);
    const createdInvoice = state.supplierInvoices[0];
    expect(createdInvoice?.poId).toBe('PO-303');
    expect(createdInvoice?.invoiceNumber).toBe('FAC-PO-303');
    expect(createdInvoice?.totalAmount).toBe(15000);
    expect(createdInvoice?.status).toBe('غير مدفوعة');
    expect(createdInvoice?.supplierId).toBe('sup-uuid-1');
  });

  it('accumulates quantities using Map deduplication when order contains duplicate product items', () => {
    const updateProductsDeltaSpy = vi.fn();
    useStore.setState({
      updateProductsDelta: updateProductsDeltaSpy,
      purchaseOrders: [
        {
          id: 'PO-DEDUP',
          supplierId: 'sup-uuid-1',
          date: '2026-10-05',
          status: 'قيد الموافقة',
          totalAmount: 1800,
          items: [
            {
              id: 'it-dup-1',
              productName: 'حليب معقم 1 لتر',
              barcode: '6130000001',
              qty: 10,
              unit: 'حبة',
              unitPrice: 100,
              total: 1000,
              receivedQty: 0,
            },
            {
              id: 'it-dup-2',
              productName: 'حليب معقم 1 لتر',
              barcode: '6130000001',
              qty: 8,
              unit: 'حبة',
              unitPrice: 100,
              total: 800,
              receivedQty: 0,
            },
          ],
        },
      ],
      products: [
        {
          id: 'prod-milk-1',
          name: 'حليب معقم 1 لتر',
          barcode: '6130000001',
          sellPrice: 120,
          buyPrice: 100,
          shopStock: 5,
          warehouseStock: 15,
          category: 'عام',
        } as unknown as import('../../../../shared/types').Product,
      ],
    });

    render(<PurchaseOrdersTab />);

    fireEvent.click(screen.getByTitle('التفاصيل'));
    fireEvent.click(screen.getByText('تأكيد الاستلام وتغذية المخزون'));

    expect(updateProductsDeltaSpy).toHaveBeenCalledTimes(1);
    const updatedProducts = updateProductsDeltaSpy.mock
      .calls[0]?.[0] as import('../../../../shared/types').Product[];
    expect(updatedProducts).toHaveLength(1);
    // With warehouseEnabled=false by default, shopStock is updated: 5 + 10 + 8 = 23
    expect(updatedProducts[0]?.shopStock).toBe(23);
  });

  it('[INV-360-W4] supports free mobile receipt supplier selection, supplierInvoice sync, and 409 PO_OVER_RECEIPT confirmation retry', async () => {
    const getReceiptsSpy = vi.spyOn(MobileAPI, 'getPendingReceipts').mockResolvedValue({
      success: true,
      receipts: [
        {
          id: 901,
          event_id: 'ev-free-901',
          device_id: 'DEV-MOB-1',
          device_name: 'هاتف الاستلام',
          po_id: null,
          supplier_id: null,
          location: 'warehouse',
          items: [
            {
              productId: 12,
              productName: 'سكر أبيض',
              barcode: '61300012',
              qty: 10,
              derivedUnitCostCents: 9000,
              derivedUnitCost: 90,
              missingCostWarning: false,
              orderedQty: null,
              alreadyReceivedQty: null,
              isUnlisted: false,
            },
          ],
          status: 'pending',
          created_at: Math.floor(Date.now() / 1000),
        },
      ],
    });
    const overErr = Object.assign(new Error('الكمية تتجاوز أمر الشراء'), {
      status: 409,
      payload: { code: 'PO_OVER_RECEIPT' },
    });
    const approveReceiptSpy = vi
      .spyOn(MobileAPI, 'approveReceipt')
      .mockRejectedValueOnce(overErr)
      .mockResolvedValueOnce({
        success: true,
        receipt: { id: 901, status: 'approved' },
        supplierInvoice: {
          id: 'INV-MOB-901',
          invoiceNumber: 'FAC-MOB-901',
          supplierId: 'sup-uuid-1',
          date: '2026-12-29',
          totalAmount: 900,
          paidAmount: 0,
          status: 'غير مدفوعة',
          items: [],
          isOCR: false,
        },
      });

    try {
      useStore.setState({ supplierInvoices: [] });
      render(<PurchaseOrdersTab />);

      await waitFor(() => {
        expect(screen.getByText(/سكر أبيض/)).toBeInTheDocument();
      });

      const supSelect = screen.getByLabelText('اختيار المورد للاستلام الحر');
      fireEvent.change(supSelect, { target: { value: 'sup-uuid-1' } });
      fireEvent.click(screen.getByRole('button', { name: 'اعتماد الاستلام' }));

      await waitFor(() => {
        expect(approveReceiptSpy).toHaveBeenCalledTimes(2);
      });
      expect(approveReceiptSpy.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ supplierId: 'sup-uuid-1' })
      );
      expect(approveReceiptSpy.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({ supplierId: 'sup-uuid-1', allowOverReceipt: true })
      );
      expect(useStore.getState().supplierInvoices.some(inv => inv.id === 'INV-MOB-901')).toBe(true);
    } finally {
      getReceiptsSpy.mockRestore();
      approveReceiptSpy.mockRestore();
    }
  });

  it('[OCR-W4] يحمي جلسة مراجعة OCR المفتوحة من الكتابة الفوقية عند وصول مسودة هاتفية جديدة عبر Socket.IO', async () => {
    const { notify } = await import('../../../../shared/notify');
    const getPendingOcrSpy = vi
      .spyOn(MobileAPI, 'getPendingOcrDrafts')
      .mockResolvedValue({ success: true, drafts: [] });

    try {
      render(<PurchaseOrdersTab />);

      // 1. Arrive first phone OCR draft -> opens InvoiceOCRModal with BL-ACTIVE-1
      act(() => {
        window.dispatchEvent(
          new CustomEvent('phone_scan_ocr_invoice', {
            detail: {
              success: true,
              draftId: 101,
              meta: { invoiceNumber: 'BL-ACTIVE-1', date: '2026-12-20' },
              products: [
                {
                  productName: 'سكر أبيض 1 كغ',
                  qty: 5,
                  buyPrice: 95,
                  total: 475,
                  matchType: 'new',
                  isNew: true,
                },
              ],
            },
          })
        );
      });

      await waitFor(() => {
        expect(screen.getByDisplayValue('BL-ACTIVE-1')).toBeInTheDocument();
      });

      // 2. Arrive SECOND phone OCR draft while modal is STILL open -> MUST NOT overwrite BL-ACTIVE-1
      act(() => {
        window.dispatchEvent(
          new CustomEvent('phone_scan_ocr_invoice', {
            detail: {
              success: true,
              draftId: 102,
              meta: { invoiceNumber: 'BL-OVERWRITE-2', date: '2026-12-21' },
              products: [
                {
                  productName: 'ملح الطعام',
                  qty: 20,
                  buyPrice: 30,
                  total: 600,
                  matchType: 'new',
                  isNew: true,
                },
              ],
            },
          })
        );
      });

      await waitFor(() => {
        expect(notify.info).toHaveBeenCalledWith(
          expect.stringContaining('حُفظت في قائمة الانتظار')
        );
      });
      expect(screen.getByDisplayValue('BL-ACTIVE-1')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('BL-OVERWRITE-2')).not.toBeInTheDocument();
    } finally {
      getPendingOcrSpy.mockRestore();
    }
  });
});
