import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { InvoiceOCRModal, type ScanResponseData } from '../components/InvoiceOCRModal';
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
    listAliases: vi.fn().mockResolvedValue({ success: true, aliases: [] }),
    deleteAlias: vi.fn().mockResolvedValue({ success: true, deletedId: 1 }),
    attachDocument: vi.fn().mockResolvedValue({ success: true }),
    checkDuplicateInvoice: vi.fn().mockResolvedValue({ success: true, duplicate: null }),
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

  it('يحسب صافي TTC متضمناً TVA والطابع الجبائي والخصم ويمررها إلى ingestOcrInvoice', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-TTC-1' },
      newInvoice: { id: 'INV-PO-TTC-1' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      meta: {
        supplierName: 'الوفاق',
        invoiceNumber: 'FAC-TVA-99',
        date: '2026-11-30',
        subtotal: 6000,
        discount: 200,
        taxAmount: 1102,
        stampDuty: 100,
        totalTTC: 7002,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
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

    const file = new File(['invoice-tva'], 'invoice.jpg', { type: 'image/jpeg' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,imgTva';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('FAC-TVA-99')).toBeInTheDocument();
    });

    // تعديل الطابع الجبائي إلى 150 دج ليصبح الصافي 6000 - 200 + 1102 + 150 = 7052
    const timbreInput = screen.getByLabelText('الطابع الجبائي') as HTMLInputElement;
    fireEvent.change(timbreInput, { target: { value: '150' } });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });

    const [, supplierId, totalTTC, invNum, opts] = ingestOcrInvoiceMock.mock.calls[0] as [
      unknown[],
      string,
      number,
      string,
      Record<string, unknown>,
    ];
    expect(supplierId).toBe('sup-1');
    expect(totalTTC).toBe(7052);
    expect(invNum).toBe('FAC-TVA-99');
    expect(opts).toEqual({
      invoiceDate: '2026-11-30',
      subtotalAmount: 6000,
      discountAmount: 200,
      taxAmount: 1102,
      stampDuty: 150,
    });

    window.FileReader = originalFileReader;
  });

  it('يعرض تحذير تكرار الفاتورة ويمرر supplierId عند حفظ الأسماء البديلة للأصناف', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-DUP-1' },
      newInvoice: { id: 'INV-PO-DUP-1' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق لتوزيع المواد الغذائية',
        invoiceNumber: 'FAC-DUP-88',
        date: '2026-12-01',
        subtotal: 600,
        totalTTC: 600,
        duplicateInvoiceWarning:
          'تنبيه تكرار: توجد فاتورة مسجلة مسبقاً لنفس المورد برقم "FAC-DUP-88" بتاريخ 2026-11-01.',
      },
      products: [
        {
          productName: 'HUILE ELIO 5L ALIAS',
          qty: 1,
          buyPrice: 600,
          total: 600,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'exact',
          isNew: false,
        },
      ],
    });
    (AiAPI.checkDuplicateInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      duplicate: {
        duplicateInvoiceId: 'INV-PREV-88',
        invoiceNumber: 'FAC-DUP-88',
        date: '2026-11-01',
        totalAmountCents: 60000,
      },
    });

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
      />
    );

    const file = new File(['dup-inv'], 'dup.jpg', { type: 'image/jpeg' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,imgDup';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

    await waitFor(() => {
      expect(screen.getByText(/تحذير احتمال تكرار الفاتورة/)).toBeInTheDocument();
      expect(screen.getByText(/FAC-DUP-88/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(AiAPI.saveAlias).toHaveBeenCalledWith('HUILE ELIO 5L ALIAS', 'prod-1', 'sup-1');
    });

    window.FileReader = originalFileReader;
  });

  it('يدعم المسح متعدد الصفحات وتعديل تاريخ الصلاحية وإرفاق كل الصفحات بالفاتورة', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-MULTI-1' },
      newInvoice: { id: 'INV-PO-MULTI-1' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق لتوزيع المواد الغذائية',
        invoiceNumber: 'FAC-MULTI-2026',
        date: '2026-12-03',
        subtotal: 600,
        totalTTC: 600,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          qty: 1,
          buyPrice: 600,
          total: 600,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          expiryDate: '2027-01-15',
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

    let pageCounter = 0;
    const originalFileReader = window.FileReader;
    class MultiPageReader {
      result = '';
      onload: (() => void) | null = null;
      readAsDataURL() {
        pageCounter += 1;
        this.result = `data:image/jpeg;base64,invPage${pageCounter}`;
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MultiPageReader as unknown as typeof FileReader;

    const input1 = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input1, {
      target: { files: [new File(['p1'], 'p1.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByText('إضافة صفحة (1/5)'));

    const input2 = await waitFor(
      () => document.querySelector('input[type="file"]') as HTMLInputElement
    );
    fireEvent.change(input2, {
      target: { files: [new File(['p2'], 'p2.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByText('تأكيد ومسح (2 صفحات)'));

    await waitFor(() => {
      expect(AiAPI.scanInvoice).toHaveBeenCalledWith('invPage1', 'image/jpeg', [
        { image: 'invPage1', mimeType: 'image/jpeg' },
        { image: 'invPage2', mimeType: 'image/jpeg' },
      ]);
      expect(screen.getByDisplayValue('2027-01-15')).toBeInTheDocument();
    });

    const expiryInput = screen.getByLabelText('تاريخ الصلاحية زيت المائدة إيليو 5 لتر');
    fireEvent.change(expiryInput, { target: { value: '2027-09-30' } });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });

    const [payload] = ingestOcrInvoiceMock.mock.calls[0] as [Array<{ expiryDate?: string }>];
    expect(payload[0]?.expiryDate).toBe('2027-09-30');
    expect(AiAPI.attachDocument).toHaveBeenCalledTimes(2);

    window.FileReader = originalFileReader;
  });

  it('لا يستهلك مسودة الهاتف عند الإغلاق دون حفظ، ويرقّي مرفقاتها فقط بعد نجاح الاعتماد الفعلي', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-PHONE-1' },
      newInvoice: { id: 'INV-PHONE-1' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    const onCloseMock = vi.fn();
    const onDraftConsumedMock = vi.fn();
    const phoneDraft = {
      success: true,
      draftId: 77,
      attachments: [
        {
          id: 'att-phone-1',
          file_path: 'attachments/att-phone-1.jpg',
          mime_type: 'image/jpeg',
          file_size: 42000,
        },
        {
          id: 'att-phone-2',
          file_path: 'attachments/att-phone-2.jpg',
          mime_type: 'image/jpeg',
          file_size: 38000,
        },
      ],
      meta: {
        supplierName: 'مؤسسة الوفاق لتوزيع المواد الغذائية',
        invoiceNumber: 'BL-PHONE-77',
        date: '2026-12-20',
        subtotal: 600,
        totalTTC: 600,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          qty: 1,
          buyPrice: 600,
          total: 600,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'exact' as const,
          isNew: false,
        },
      ],
    };

    const { rerender } = render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={onCloseMock}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={phoneDraft}
        onDraftConsumed={onDraftConsumedMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('BL-PHONE-77')).toBeInTheDocument();
      expect(screen.getByText(/صور الوصل الملتقطة من الهاتف \(2 صفحات\)/)).toBeInTheDocument();
      expect(screen.getByText('عرض صفحة 1')).toBeInTheDocument();
      expect(screen.getByText('عرض صفحة 2')).toBeInTheDocument();
    });

    // يجب ألا تُستهلك المسودة بمجرد الفتح أو عند الإغلاق دون حفظ
    expect(onDraftConsumedMock).not.toHaveBeenCalled();

    // إعادة الفتح بعد الإغلاق لا تستهلك المسودة أيضاً
    rerender(
      <InvoiceOCRModal
        isOpen={false}
        onClose={onCloseMock}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={null}
        onDraftConsumed={onDraftConsumedMock}
      />
    );
    expect(onDraftConsumedMock).not.toHaveBeenCalled();

    rerender(
      <InvoiceOCRModal
        isOpen={true}
        onClose={onCloseMock}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={phoneDraft}
        onDraftConsumed={onDraftConsumedMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
      expect(onDraftConsumedMock).toHaveBeenCalledTimes(1);
      expect(onDraftConsumedMock).toHaveBeenCalledWith({
        entityType: 'supplier_invoice',
        entityId: 'INV-PHONE-1',
      });
    });
  });

  it('يمنع تسميم item_aliases بتخمينات fuzzy غير المؤكدة ويحفظ rawExtractedName فقط بعد تأكيد الربط', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-FUZZY-1' },
      newInvoice: { id: 'INV-FUZZY-1' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    const fuzzyDraft: ScanResponseData = {
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق',
        invoiceNumber: 'BL-FUZZY-9',
        date: '2026-12-01',
        subtotal: 4500,
        totalTTC: 4500,
      },
      products: [
        {
          productName: 'HUILE ELIO 5L BIDON',
          rawExtractedName: 'HUILE ELIO 5L BIDON',
          qty: 10,
          buyPrice: 450,
          remisePct: 10,
          total: 4500,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'fuzzy',
          isNew: false,
        },
      ],
    };

    const { rerender } = render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={fuzzyDraft}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    // 1. Confirm WITHOUT user linking/confirming the fuzzy guess -> saveAlias MUST NOT be called!
    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));
    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });
    expect(AiAPI.saveAlias).not.toHaveBeenCalled();

    // 2. Re-open with a fresh draft, explicitly select the product in the link dropdown -> saveAlias IS called with rawExtractedName
    vi.mocked(AiAPI.saveAlias).mockClear();
    ingestOcrInvoiceMock.mockClear();
    const secondDraft: ScanResponseData = { ...fuzzyDraft, meta: { ...fuzzyDraft.meta } };
    rerender(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={secondDraft}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون')).toBeInTheDocument();
    });

    const linkSelects = screen.getAllByRole('combobox');
    const productLinkSelect = linkSelects.find(el =>
      Array.from((el as HTMLSelectElement).options).some(opt => opt.value === 'prod-1')
    );
    expect(productLinkSelect).toBeTruthy();
    fireEvent.change(productLinkSelect!, { target: { value: 'prod-1' } });
    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
      expect(AiAPI.saveAlias).toHaveBeenCalledWith('HUILE ELIO 5L BIDON', 'prod-1', 'sup-1');
    });
  });

  it('[OCR-W4] يعرض معاينة الوصل المقسومة (Split-Screen) مع التكبير والتدوير والإخفاء', async () => {
    (AiAPI.scanInvoice as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق',
        invoiceNumber: 'BL-SPLIT-1',
        date: '2026-12-10',
        subtotal: 600,
        totalTTC: 600,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          qty: 1,
          buyPrice: 600,
          total: 600,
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

    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,splitPreviewImg';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['img'], 'split.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

    await waitFor(() => {
      expect(screen.getByTestId('ocr-document-viewer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('ocr-zoom-in'));
    expect(screen.getByTestId('ocr-zoom-reset')).toHaveTextContent('125%');

    fireEvent.click(screen.getByTestId('ocr-rotate-90'));
    const previewImg = screen.getByAltText('معاينة صفحة 1') as HTMLImageElement;
    expect(previewImg.style.transform).toContain('rotate(90deg)');

    fireEvent.click(screen.getByTestId('ocr-zoom-out'));
    expect(screen.getByTestId('ocr-zoom-reset')).toHaveTextContent('100%');

    fireEvent.click(screen.getByTestId('ocr-zoom-reset'));
    expect(previewImg.style.transform).toContain('rotate(0deg)');

    fireEvent.click(screen.getByTestId('ocr-toggle-split-preview'));
    expect(screen.queryByTestId('ocr-document-viewer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ocr-toggle-split-preview'));
    expect(screen.getByTestId('ocr-document-viewer')).toBeInTheDocument();

    window.FileReader = originalFileReader;
  });

  it('[OCR-W4] يولّد باركود EAN-13 صالح، ويقرّب البيع لـ 5 د.ج، ويؤكد الربط التقريبي، ويحافظ على إجمالي الكرتون غير القابل للقسمة', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-W4-EAN' },
      newInvoice: { id: 'INV-W4-EAN' },
    });
    useStore.setState({ ingestOcrInvoice: ingestOcrInvoiceMock });

    const draft: ScanResponseData = {
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق',
        invoiceNumber: 'BL-W4-TOOLS',
        date: '2026-12-12',
        subtotal: 2680,
        totalTTC: 2680,
      },
      products: [
        {
          productName: 'كرتون عصير رامي 12 قطعة',
          qty: 1,
          buyPrice: 2500,
          total: 2500,
          detectedPackUnits: 12,
          matchType: 'new',
          isNew: true,
          suggestedRetailPrice: 3123,
        },
        {
          productName: 'TOMATE MUSTAPHA 800G',
          rawExtractedName: 'TOMATE MUSTAPHA 800G',
          qty: 1,
          buyPrice: 180,
          total: 180,
          internalId: 'prod-2',
          internalName: 'طماطم مصبرة مصطفى 800غ',
          matchType: 'fuzzy',
          isNew: false,
          suggestedRetailPrice: 221,
        },
      ],
    };

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={draft}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('ocr-generate-ean13-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('ocr-generate-ean13-btn'));
    const barcodeInput = screen.getByLabelText(
      'باركود كرتون عصير رامي 12 قطعة'
    ) as HTMLInputElement;
    expect(barcodeInput.value).toMatch(/^200\d{10}$/);
    const digits = barcodeInput.value.split('').map(Number);
    const checksum =
      (10 -
        (digits.slice(0, 12).reduce((acc, d, idx) => acc + (idx % 2 === 0 ? d : d * 3), 0) % 10)) %
      10;
    expect(digits[12]).toBe(checksum);

    fireEvent.click(screen.getByTestId('ocr-unpack-pack-btn'));
    expect(screen.getByDisplayValue('12')).toBeInTheDocument();
    expect(screen.getByDisplayValue('208.33')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ocr-round-5dzd-btn'));
    expect(screen.getByDisplayValue('265')).toBeInTheDocument();
    expect(screen.getByDisplayValue('225')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ocr-confirm-fuzzy-btn'));
    expect(screen.queryByTestId('ocr-confirm-fuzzy-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));
    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });
    const [payload, , grandTotal] = ingestOcrInvoiceMock.mock.calls[0] as [
      Array<{ barcode?: string; sellPrice?: number }>,
      string,
      number,
    ];
    expect(grandTotal).toBe(2680);
    expect(payload[0]?.barcode).toBe(barcodeInput.value);
    expect(payload[0]?.sellPrice).toBe(265);
    expect(AiAPI.saveAlias).toHaveBeenCalledWith('TOMATE MUSTAPHA 800G', 'prod-2', 'sup-1');
  });

  it('[OCR-W4] يحدّ خيارات قائمة ربط المخزون بـ 40 منتجاً كحد أقصى ويدعم الفلترة السريعة واختيار المستودع', async () => {
    const ingestOcrInvoiceMock = vi.fn().mockResolvedValue({
      newPO: { id: 'PO-W4-WH' },
      newInvoice: { id: 'INV-W4-WH' },
    });
    useStore.setState({
      ingestOcrInvoice: ingestOcrInvoiceMock,
      settings: { enableWarehouse: true } as unknown as ReturnType<
        typeof useStore.getState
      >['settings'],
    });

    const largeCatalog: Product[] = Array.from({ length: 120 }, (_, idx) => ({
      id: `cat-prod-${idx + 1}`,
      name: idx === 95 ? 'حليب كانديا شوكو 1 لتر' : `منتج تجاري رقم ${idx + 1}`,
      barcode: `613999000${String(idx + 1).padStart(4, '0')}`,
      buyPrice: 100,
      sellPrice: 130,
      warehouseStock: 10,
      shopStock: 5,
      category: 'عام',
      minStock: 2,
    }));

    const draft: ScanResponseData = {
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق',
        invoiceNumber: 'BL-W4-WH-1',
        date: '2026-12-15',
        subtotal: 500,
        totalTTC: 500,
      },
      products: [
        {
          productName: 'بند جديد',
          qty: 5,
          buyPrice: 100,
          total: 500,
          matchType: 'new',
          isNew: true,
        },
      ],
    };

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={largeCatalog}
        initialPhoneDraft={draft}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('ocr-product-linker-filter')).toBeInTheDocument();
    });

    const linkSelect = screen
      .getAllByRole('combobox')
      .find(el =>
        Array.from((el as HTMLSelectElement).options).some(opt => opt.value === 'NEW')
      ) as HTMLSelectElement;
    expect(linkSelect.options.length).toBeLessThanOrEqual(41);

    fireEvent.change(screen.getByTestId('ocr-product-linker-filter'), {
      target: { value: 'كانديا' },
    });
    expect(Array.from(linkSelect.options).some(opt => opt.value === 'cat-prod-96')).toBe(true);

    fireEvent.click(screen.getByTestId('ocr-target-location-warehouse'));
    fireEvent.click(screen.getByText('تأكيد واستلام الوصل وتغذية المخزون'));

    await waitFor(() => {
      expect(ingestOcrInvoiceMock).toHaveBeenCalledTimes(1);
    });
    const opts = ingestOcrInvoiceMock.mock.calls[0]?.[4] as Record<string, unknown>;
    expect(opts.targetLocation).toBe('warehouse');

    act(() => {
      useStore.setState({
        settings: { enableWarehouse: false } as unknown as ReturnType<
          typeof useStore.getState
        >['settings'],
      });
    });
  });

  it('[OCR-W4] يفتح لوحة إدارة المرادفات المتعلّمة ويعرضها ويحذفها مباشرة من نافذة OCR', async () => {
    vi.mocked(AiAPI.listAliases).mockResolvedValueOnce({
      success: true,
      aliases: [
        {
          id: 42,
          supplier_item_name: 'HUILE ELIO 5L BID',
          internal_product_id: 'prod-1',
          product_name: 'زيت المائدة إيليو 5 لتر',
          supplier_name: 'مؤسسة الوفاق',
        },
      ],
    });
    vi.mocked(AiAPI.deleteAlias).mockResolvedValueOnce({ success: true, deletedId: 42 });

    const draft: ScanResponseData = {
      success: true,
      meta: {
        supplierName: 'مؤسسة الوفاق',
        invoiceNumber: 'BL-W4-ALIAS',
        date: '2026-12-16',
        subtotal: 600,
        totalTTC: 600,
      },
      products: [
        {
          productName: 'زيت المائدة إيليو 5 لتر',
          qty: 1,
          buyPrice: 600,
          total: 600,
          internalId: 'prod-1',
          internalName: 'زيت المائدة إيليو 5 لتر',
          matchType: 'exact',
          isNew: false,
        },
      ],
    };

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={mockSuppliers}
        products={mockProducts}
        initialPhoneDraft={draft}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('ocr-open-aliases-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('ocr-open-aliases-btn'));

    await waitFor(() => {
      expect(AiAPI.listAliases).toHaveBeenCalledWith('', 100);
      expect(screen.getByText('HUILE ELIO 5L BID')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('حذف مرادف HUILE ELIO 5L BID'));

    await waitFor(() => {
      expect(AiAPI.deleteAlias).toHaveBeenCalledWith(42);
      expect(screen.queryByText('HUILE ELIO 5L BID')).not.toBeInTheDocument();
    });
  });
});
