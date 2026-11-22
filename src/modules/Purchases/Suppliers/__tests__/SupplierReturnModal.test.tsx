import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SupplierReturnModal } from '../components/SupplierReturnModal';
import type { Supplier } from '../../../../data/procurementTypes';
import type { Product, ErpDocument } from '../../../../shared/types';
import { computeSupplierBalance } from '../utils/supplierLedger';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playBeep: vi.fn(),
    playSuccess: vi.fn(),
    playWarning: vi.fn(),
    playError: vi.fn(),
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

const mockSuppliers: Supplier[] = [
  {
    id: 'sup-1',
    name: 'شركة الصومام للألبان',
    company: 'الصومام للتوزيع',
    category: 'مشتقات الحليب',
    phone: '0555112233',
    phoneSecondary: '0666112233',
    address: 'أقبو - بجاية',
    marketRegion: 'الوسط',
    nif: '000123456',
    rc: '06/00-12345',
    nis: '12345678',
    articleNo: '0600123',
    ccp: '00123456 Clé 11',
    rib: '002 00123 1234567890 22',
    debt: 50000,
    creditLimit: 300000,
    status: 'نشط',
    lastSupply: '2026-11-12',
    regDate: '2026-01-01',
    paymentTerms: 'مؤجل 15 يوم',
    driverName: 'كمال الموزع',
    driverPlate: '00456-116-06',
    internalNotes: '',
    communicationMethod: 'الهاتف',
    outstandingBalance: 50000,
  },
];

const mockProducts: Product[] = [
  {
    id: 'prod-yoghurt',
    name: 'ياغورت ممزوج فراولة',
    barcode: '613111222333',
    buyPrice: 20,
    buyPriceCents: 2000,
    sellPrice: 25,
    sellPriceCents: 2500,
    shopStock: 100,
    warehouseStock: 0,
    category: 'ألبان',
  } as unknown as Product,
  {
    id: 'prod-milk',
    name: 'حليب مبستر أكياس',
    barcode: '613444555666',
    buyPrice: 25,
    buyPriceCents: 2500,
    sellPrice: 30,
    sellPriceCents: 3000,
    shopStock: 40,
    warehouseStock: 0,
    category: 'ألبان',
  } as unknown as Product,
];

describe('SupplierReturnModal (Phase 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders modal elements and auto-fills supplier driver and plate info', () => {
    render(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={vi.fn()}
      />
    );

    expect(screen.getByText(/وصل إرجاع بضاعة لمورد/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('كمال الموزع')).toBeInTheDocument();
    expect(screen.getByDisplayValue('00456-116-06')).toBeInTheDocument();
  });

  it('allows adding items to return list, calculating grand total, and removing items', () => {
    render(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={vi.fn()}
      />
    );

    // Search and select yoghurt
    const searchInput = screen.getByPlaceholderText('اكتب اسم المنتج أو امسح الباركود...');
    fireEvent.change(searchInput, { target: { value: 'ياغورت' } });

    // Click on suggestion
    fireEvent.click(screen.getByText('اختيار'));

    // Set qty to 10 and verify buyPrice auto-filled to 20
    const qtyInput = screen.getByDisplayValue('1');
    fireEvent.change(qtyInput, { target: { value: '10' } });

    // Click add item button
    const addBtn = screen.getByTitle('إضافة البند لقائمة الإرجاع');
    fireEvent.click(addBtn);

    // Verify item is in table with total = 200 DZD
    expect(screen.getByText('ياغورت ممزوج فراولة')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();

    // Verify grand total displays 200,00 DZD
    expect(screen.getAllByText(/200[,.]00/).length).toBeGreaterThan(0);
  });

  it('submits return document, deducts shopStock delta (unified stock A3), and reduces ledger debt balance', async () => {
    const onSaveReturnMock = vi.fn().mockResolvedValue(undefined);

    render(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={onSaveReturnMock}
      />
    );

    // Select yoghurt
    const searchInput = screen.getByPlaceholderText('اكتب اسم المنتج أو امسح الباركود...');
    fireEvent.change(searchInput, { target: { value: 'ياغورت' } });
    fireEvent.click(screen.getByText('اختيار'));

    // Qty = 20
    const qtyInput = screen.getByDisplayValue('1');
    fireEvent.change(qtyInput, { target: { value: '20' } });

    fireEvent.click(screen.getByTitle('إضافة البند لقائمة الإرجاع'));

    // Confirm and submit
    const submitBtn = screen.getByRole('button', { name: /تأكيد وقيد المرتجع/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSaveReturnMock).toHaveBeenCalledTimes(1);
    });

    const [returnDoc, deltaProducts, printReceipt] = onSaveReturnMock.mock.calls[0] as [
      ErpDocument,
      Product[],
      boolean,
    ];

    expect(printReceipt).toBe(false);
    expect(returnDoc.type).toBe('return');
    expect(returnDoc.supplierId).toBe('sup-1');
    expect(returnDoc.amount).toBe(400); // 20 * 20 DZD
    expect(returnDoc.status).toBe('posted');

    // Verify stock delta deduction: 100 - 20 = 80
    expect(deltaProducts.length).toBe(1);
    expect(deltaProducts[0]?.id).toBe('prod-yoghurt');
    expect(deltaProducts[0]?.shopStock).toBe(80);

    // Verify accounting ledger effect: debt is reduced from 50,000 to 49,600
    const balanceBefore = computeSupplierBalance(
      [{ id: 'inv-1', amount: 50000, issueDate: '2026-11-01' }],
      [],
      []
    );
    expect(balanceBefore).toBe(50000);

    const balanceAfter = computeSupplierBalance(
      [{ id: 'inv-1', amount: 50000, issueDate: '2026-11-01' }],
      [],
      [{ id: returnDoc.id, amount: returnDoc.amount, date: returnDoc.date }]
    );
    expect(balanceAfter).toBe(49600);
  });

  it('prevents returning more than available shopStock and clears items when reopened', () => {
    const onSaveReturnMock = vi.fn();
    const { rerender } = render(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={onSaveReturnMock}
      />
    );

    const searchInput = screen.getByPlaceholderText('اكتب اسم المنتج أو امسح الباركود...');
    fireEvent.change(searchInput, { target: { value: 'حليب' } });
    fireEvent.click(screen.getByText('اختيار'));

    // Try returning qty=50 when warehouseStock is 40
    const qtyInput = screen.getByDisplayValue('1');
    fireEvent.change(qtyInput, { target: { value: '50' } });
    fireEvent.click(screen.getByTitle('إضافة البند لقائمة الإرجاع'));
    expect(screen.queryByText('حليب مبستر أكياس')).toBeNull();

    // Valid qty=10 adds the row
    fireEvent.change(qtyInput, { target: { value: '10' } });
    fireEvent.click(screen.getByTitle('إضافة البند لقائمة الإرجاع'));
    expect(screen.getByText('حليب مبستر أكياس')).toBeInTheDocument();

    // Close and reopen clears stale rows
    rerender(
      <SupplierReturnModal
        isOpen={false}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={onSaveReturnMock}
      />
    );
    rerender(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={onSaveReturnMock}
      />
    );
    expect(screen.queryByText('حليب مبستر أكياس')).toBeNull();
  });

  it('accumulates multiple lines of the same product using Map deduplication', async () => {
    const onSaveReturnMock = vi.fn();
    render(
      <SupplierReturnModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialSupplierId="sup-1"
        onSaveReturn={onSaveReturnMock}
      />
    );

    // 1. Add first line: 15 units of yoghurt
    const searchInput = screen.getByPlaceholderText('اكتب اسم المنتج أو امسح الباركود...');
    fireEvent.change(searchInput, { target: { value: 'ياغورت' } });
    fireEvent.click(screen.getByText('اختيار'));

    const qtyInput = screen.getByDisplayValue('1');
    fireEvent.change(qtyInput, { target: { value: '15' } });
    fireEvent.click(screen.getByTitle('إضافة البند لقائمة الإرجاع'));

    // 2. Add second line: 10 units of yoghurt (different reason)
    fireEvent.change(searchInput, { target: { value: 'ياغورت' } });
    fireEvent.click(screen.getByText('اختيار'));
    fireEvent.change(qtyInput, { target: { value: '10' } });
    fireEvent.click(screen.getByTitle('إضافة البند لقائمة الإرجاع'));

    // Confirm and submit
    const submitBtn = screen.getByRole('button', { name: /تأكيد وقيد المرتجع/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSaveReturnMock).toHaveBeenCalledTimes(1);
    });

    const [returnDoc, deltaProducts] = onSaveReturnMock.mock.calls[0] as [
      ErpDocument,
      Product[],
      boolean,
    ];

    expect(returnDoc.amount).toBe(500); // (15 * 20) + (10 * 20) = 500 DZD
    // Map deduplication ensures single entry in deltaProducts
    expect(deltaProducts).toHaveLength(1);
    expect(deltaProducts[0]?.id).toBe('prod-yoghurt');
    // Total stock deducted: 100 - (15 + 10) = 75
    expect(deltaProducts[0]?.shopStock).toBe(75);
  });
});
