import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { InvoiceOCRModal } from '../components/InvoiceOCRModal';
import { useStore } from '../../../../store/useStore';
import { AiAPI } from '../../../../api/client';
import type { Supplier } from '../../../../data/procurementTypes';
import type { Product } from '../../../../shared/types';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../../api/client', () => ({
  AiAPI: {
    scanInvoice: vi.fn(),
    saveAlias: vi.fn().mockResolvedValue({ success: true }),
    saveSupplierAlias: vi.fn().mockResolvedValue({ success: true }),
    attachDocument: vi.fn().mockResolvedValue({ success: true }),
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

describe('InvoiceOCRModal - مسح وصولات وفواتير الشراء بالذكاء الاصطناعي', () => {
  const mockSuppliers: Supplier[] = [
    {
      id: 'sup-1',
      name: 'مؤسسة الوفاق لتوزيع المواد الغذائية',
      company: 'الوفاق سارل',
      category: 'مواد غذائية',
      phone: '0550111222',
      phoneSecondary: '',
      address: 'الجزائر العاصمة',
      marketRegion: 'الوسط',
      nif: '',
      rc: '',
      nis: '',
      articleNo: '',
      ccp: '',
      rib: '',
      debt: 0,
      creditLimit: 500000,
      lastSupply: '',
      regDate: '2026-01-01',
      paymentTerms: 'نقدي',
      driverName: '',
      driverPlate: '',
      internalNotes: '',
      communicationMethod: 'phone',
      outstandingBalance: 0,
    },
  ];

  const mockProducts: Product[] = [
    {
      id: 'prod-1',
      name: 'زيت المائدة إيليو 5 لتر',
      barcode: '6130001001',
      buyPrice: 600,
      sellPrice: 700,
      warehouseStock: 50,
      shopStock: 10,
      category: 'زيوت',
      minStock: 10,
    },
    {
      id: 'prod-2',
      name: 'طماطم مصبرة مصطفى 800غ',
      barcode: '6130001002',
      buyPrice: 180,
      sellPrice: 220,
      warehouseStock: 80,
      shopStock: 20,
      category: 'معلبات',
      minStock: 15,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      suppliers: mockSuppliers,
      products: mockProducts,
      purchaseOrders: [],
      supplierInvoices: [],
    });
  });

  it('يعرض شاشة الرفع وأزرار الكاميرا والتجربة المبدئية بشكل صحيح', () => {
    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    expect(screen.getByText('مسح وصولات وفواتير الشراء بالذكاء الاصطناعي')).toBeInTheDocument();
    expect(screen.getAllByText(/كاميرا الويب/i).length).toBeGreaterThan(0);
    expect(screen.getByText('تجربة وصل تسليم افتراضي (Demo Bon)')).toBeInTheDocument();
  });

  it('يحمل نموذج الوصل التجريبي ويدخل مرحلة المراجعة البشرية مع تمييز ارتفاع الأسعار', async () => {
    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    // النقر على تجربة وصل افتراضي
    const demoBtn = screen.getByText('تجربة وصل تسليم افتراضي (Demo Bon)');
    fireEvent.click(demoBtn);

    // التأكد من الانتقال إلى المراجعة وظهور البنود
    await waitFor(
      () => {
        expect(screen.getByDisplayValue('BL-DZ-2026/894')).toBeInTheDocument();
        expect(screen.getByText('مطابق')).toBeInTheDocument();
        expect(screen.getByText('صنف جديد')).toBeInTheDocument();
      },
      { timeout: 3000 }
    );

    // التحقق من ظهور تنبيه ارتفاع السعر للزيت
    expect(screen.getByText(/ارتفاع سعر/)).toBeInTheDocument();
    expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
  });

  it('يستدعي ingestOcrInvoice بنجاح عند تأكيد استلام الوصل ويغلق النافذة', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue(undefined);
    useStore.setState({
      ingestOcrInvoice: ingestOcrInvoiceMock,
    });

    const onCloseMock = vi.fn();
    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={onCloseMock}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    // تشغيل النموذج التجريبي للوصول إلى مرحلة المراجعة
    fireEvent.click(screen.getByText('تجربة وصل تسليم افتراضي (Demo Bon)'));

    await waitFor(
      () => {
        expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
      },
      { timeout: 3000 }
    );

    // النقر على زر التأكيد
    const confirmBtn = screen.getByText('تأكيد واستلام الوصل وتغذية المخزون');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });

    // فحص المعطيات المرسلة لـ ingestOcrInvoice
    const [ocrProducts, supplierId, totalAmount, invNum] = ingestOcrInvoiceMock.mock.calls[0] as [
      unknown[],
      string | number,
      number,
      string,
    ];

    expect(Array.isArray(ocrProducts)).toBe(true);
    expect(ocrProducts.length).toBe(3);
    expect(supplierId).toBe('sup-1');
    expect(totalAmount).toBeGreaterThan(0);
    expect(invNum).toBe('BL-DZ-2026/894');
    expect(onCloseMock).toHaveBeenCalled();
  });

  it('يتعامل مع استجابة الذكاء الاصطناعي بنجاح عند مسح ملف حقيقي أو محاكى', async () => {
    const mockScanResponse = {
      success: true,
      meta: {
        supplierName: 'الوفاق',
        invoiceNumber: 'INV-2026-99',
        date: '2026-11-15',
        subtotal: 5000,
        totalTTC: 5000,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          qty: 10,
          buyPrice: 620,
          total: 6200,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'exact' as const,
          priceIncreased: true,
          oldPrice: 600,
          suggestedRetailPrice: 750,
          isNew: false,
        },
      ],
    };

    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce(mockScanResponse);

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    // محاكاة رفع ملف
    const file = new File(['fake-invoice-content'], 'invoice.jpg', { type: 'image/jpeg' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    // استدعاء FileReader مع mock
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,mockBase64String';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [file] } });

    const confirmBtn = await screen.findByText('تأكيد وبدء المسح الذكي');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(AiAPI.scanInvoice).toHaveBeenCalledWith('mockBase64String', 'image/jpeg');
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('INV-2026-99')).toBeInTheDocument();
      expect(screen.getByText('مطابق')).toBeInTheDocument();
    });

    window.FileReader = originalFileReader;
  });

  it('يستدعي onOrderCreated بأمر الشراء المنشأ حديثاً لتفادي الإغلاق المتقادم (Stale Closure)', async () => {
    const mockCreatedPo = {
      id: 'PO-NEW-101',
      supplierId: 'sup-1',
      supplierName: 'مؤسسة الأمل',
      date: '2026-11-22',
      totalAmount: 45000,
      status: 'مستلم' as const,
      items: [],
    };
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: mockCreatedPo,
      newInvoice: { id: 'INV-1' },
    });
    useStore.setState({
      ingestOcrInvoice: ingestOcrInvoiceMock,
      purchaseOrders: [], // كانت فارغة في البداية للتأكد من عدم الاعتماد على المصفوفة السابقة
    });

    const onOrderCreatedMock = vi.fn();
    const onCloseMock = vi.fn();
    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={onCloseMock}
        onOrderCreated={onOrderCreatedMock}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    fireEvent.click(screen.getByText('تجربة وصل تسليم افتراضي (Demo Bon)'));

    await waitFor(() => {
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
      expect(onOrderCreatedMock).toHaveBeenCalledWith(mockCreatedPo);
    });
  });

  it('يحفظ الأسماء البديلة تلقائياً عبر AiAPI.saveAlias لدعم التعلم الذاتي عند التأكيد', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-TEST' },
      newInvoice: { id: 'INV-TEST' },
    });
    useStore.setState({
      ingestOcrInvoice: ingestOcrInvoiceMock,
    });

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    // تحميل الوصل التجريبي الذي يحتوي على صنف مطابق بالاسم لمنتج داخلي باسم مختلف
    fireEvent.click(screen.getByText('تجربة وصل تسليم افتراضي (Demo Bon)'));

    await waitFor(() => {
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
      // التحقق من استدعاء حفظ الأسماء البديلة للأصناف المرتبطة
      expect(AiAPI.saveAlias).toHaveBeenCalled();
    });
  });

  it('يتعلم اسم المورد البديل تلقائياً ويمرر productId ويربط المرفق بالفاتورة الفعلية', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-tmp_SUP1' },
      newInvoice: { id: 'INV-PO-tmp_SUP1' },
    });
    useStore.setState({
      ingestOcrInvoice: ingestOcrInvoiceMock,
    });

    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      meta: {
        supplierName: 'SARL EL WIFAK DISTRIB',
        invoiceNumber: 'FAC-778',
        date: '2026-11-28',
        subtotal: 6000,
        taxAmount: 1140,
        stampDuty: 72,
        totalTTC: 7212,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          barcode: '6130001001',
          qty: 10,
          buyPrice: 600,
          total: 6000,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'exact',
          isNew: false,
        },
      ],
    });

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    const file = new File(['invoice-img'], 'invoice.jpg', { type: 'image/jpeg' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,imgBase64Ok';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('FAC-778')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });

    const [ocrPayload] = ingestOcrInvoiceMock.mock.calls[0] as [
      Array<{ productId?: string | number }>,
    ];
    expect(ocrPayload[0]?.productId).toBe('prod-1');
    expect(AiAPI.saveSupplierAlias).toHaveBeenCalledWith('SARL EL WIFAK DISTRIB', 'sup-1');
    expect(AiAPI.attachDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'supplier_invoice',
        entityId: 'INV-PO-tmp_SUP1',
        imageBase64: 'imgBase64Ok',
      })
    );

    window.FileReader = originalFileReader;
  });

  it('ينتقل لمرحلة المراجعة اليدوية مع عرض النص المستخرج عند إرجاع needsManualReview', async () => {
    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: false,
      needsManualReview: true,
      rawText: 'RAW TEXT SAMPLE 123',
      error: 'Unstructured output',
    });

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    const file = new File(['bad-img'], 'invoice.jpg', { type: 'image/jpeg' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,rawImg';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

    await waitFor(() => {
      expect(screen.getByText(/RAW TEXT SAMPLE 123/)).toBeInTheDocument();
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    window.FileReader = originalFileReader;
  });
});
