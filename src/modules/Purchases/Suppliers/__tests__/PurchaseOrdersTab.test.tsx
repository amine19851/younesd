import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import PurchaseOrdersTab from '../PurchaseOrdersTab';
import { useStore } from '../../../../store/useStore';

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
});
