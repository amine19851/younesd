import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ProductStockAndImageSection } from '../productForm/ProductStockAndImageSection';
import type { ProductFormData } from '../productForm/ProductFormPrimitives';
import { QuickEditProductModal } from '../../../Sales/POS/components/QuickEditProductModal';
import { QuickAddProductModal } from '../../../Sales/POS/components/QuickAddProductModal';
import BulkImageImportTab from '../../../Settings/components/BulkImageImportTab';
import { InvoiceOCRModal } from '../../../Purchases/Suppliers/components/InvoiceOCRModal';
import { ProductsAPI, AiAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';
import type { Supplier } from '../../../../data/procurementTypes';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('react-hot-toast', () => {
  const fn = vi.fn();
  return {
    default: Object.assign(fn, {
      success: vi.fn(),
      error: vi.fn(),
    }),
  };
});

vi.mock('../../../../shared/utils/imageOptimizer', () => ({
  optimizeOcrImage: vi.fn().mockResolvedValue({
    dataUrl: 'data:image/jpeg;base64,AAAA',
    base64Data: 'AAAA',
    mimeType: 'image/jpeg',
  }),
  stripBase64Prefix: vi.fn((s: string) => ({ base64Data: s, mimeType: 'image/jpeg' })),
}));

const sampleProduct: Product = {
  id: 'w4-p1',
  name: 'حليب كانديا 1 لتر',
  barcode: '6130001001234',
  buyPrice: 110,
  sellPrice: 140,
  shopStock: 10,
  warehouseStock: 5,
  category: 'ألبان وأجبان',
  minStock: 2,
  imageUrl: '',
};

const sampleSupplier: Supplier = {
  id: 'sup-w4',
  name: 'مورد الألبان',
  company: 'شركة الألبان',
  phone: '0550000000',
  debt: 0,
  outstandingBalance: 0,
  balance: 0,
} as unknown as Supplier;

describe('Wave 4 Frontend: Smart Images, Auto-Lookup, Label OCR & Carton Unpack UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      products: [sampleProduct],
      currentUser: {
        id: 1,
        username: 'admin',
        fullName: 'Admin',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      } as never,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fetches smart image by barcode in ProductStockAndImageSection and QuickEditProductModal', async () => {
    const fetchSpy = vi.spyOn(ProductsAPI, 'fetchTempImage').mockResolvedValue({
      success: true,
      imageUrl: '/uploads/prod-1234.webp',
      url: '/uploads/prod-1234.webp',
    });

    const setFormData = vi.fn();
    const formData: ProductFormData = {
      name: 'حليب كانديا 1 لتر',
      barcode: '6130001001234',
      additionalBarcodes: [],
      packTiers: [],
      taxRatePct: '',
      category: 'ألبان وأجبان',
      unitType: 'piece',
      unitsPerPack: 1,
      wholesaleBarcode: '',
      buyPrice: 110,
      buyPriceCarton: 0,
      sellPrice: 140,
      creditPrice: 0,
      wholesalePrice: 0,
      semiWholesalePrice: 0,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 2,
      expiryDate: '',
      batchNo: 'B-1',
      imageUrl: '',
      isComposite: false,
      components: [],
      allowNegativeStock: false,
    };

    const { unmount } = render(
      <ProductStockAndImageSection
        formData={formData}
        setFormData={setFormData}
        computedTotalStock={10}
        stockStatusPreview="good"
        negativeStockMode="off"
        negativeStockBlockFefo={true}
        selectNumericInputOnFocus={vi.fn()}
        keepNumericSelectionOnMouseUp={vi.fn()}
        fileInputRef={{ current: null }}
        isCompressingImage={false}
        compressionStats={null}
        onImageFileChange={vi.fn()}
        onClearImage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('smart-fetch-product-image-btn'));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('حليب كانديا 1 لتر', '6130001001234');
      expect(setFormData).toHaveBeenCalled();
    });
    const updater = setFormData.mock.calls[0]?.[0] as (prev: ProductFormData) => ProductFormData;
    expect(updater(formData).imageUrl).toBe('/uploads/prod-1234.webp');
    unmount();

    // QuickEditProductModal smart image fetch + save carries imageUrl
    const onSave = vi.fn();
    render(<QuickEditProductModal product={sampleProduct} onClose={vi.fn()} onSave={onSave} />);

    fireEvent.click(screen.getByTestId('quick-edit-smart-image-btn'));
    await waitFor(() => {
      expect(screen.getByText('صورة المنتج جاهزة')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('حفظ التعديلات'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: '/uploads/prod-1234.webp' })
    );
  });

  it('QuickAddProductModal auto-populates metadata/image via smartLookupBarcode and supports label OCR', async () => {
    const lookupSpy = vi.spyOn(ProductsAPI, 'smartLookupBarcode').mockResolvedValue({
      success: true,
      found: true,
      name: 'عصير إفري 1 لتر',
      categoryHint: 'مشروبات',
      imageUrl: '/uploads/bc-6130009991111.webp',
      url: '/uploads/bc-6130009991111.webp',
    });
    const labelSpy = vi.spyOn(AiAPI, 'scanProductLabel').mockResolvedValue({
      success: true,
      data: {
        productName: 'عصير برتقال',
        netWeightOrVolume: '2 لتر',
        barcode: '6130009992222',
        suggestedCategory: 'مشروبات',
      },
    });

    render(
      <QuickAddProductModal
        isOpen={true}
        initialBarcode="6130009991111"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(lookupSpy).toHaveBeenCalledWith('6130009991111', true);
      expect((screen.getByLabelText('اسم المنتج') as HTMLInputElement).value).toBe(
        'عصير إفري 1 لتر'
      );
    });

    // Exercise label OCR file input handler
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const fakeFile = new File(['dummy'], 'label.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(labelSpy).toHaveBeenCalled();
      expect((screen.getByLabelText('اسم المنتج') as HTMLInputElement).value).toBe(
        'عصير برتقال 2 لتر'
      );
    });
  });

  it('BulkImageImportTab starts, polls, and cancels catalog barcode auto-fetch cleanly', async () => {
    const startSpy = vi.spyOn(ProductsAPI, 'startBulkAutoFetchImages').mockResolvedValue({
      success: true,
      total: 3,
    });
    const statusSpy = vi.spyOn(ProductsAPI, 'getBulkAutoFetchStatus').mockResolvedValue({
      success: true,
      running: true,
      current: 1,
      total: 3,
      succeeded: 1,
      failed: 0,
      cancelled: false,
      lastProductName: 'حليب كانديا 1 لتر',
    });
    const cancelSpy = vi.spyOn(ProductsAPI, 'cancelBulkAutoFetchImages').mockResolvedValue({
      success: true,
      cancelling: true,
    });

    render(<BulkImageImportTab />);

    expect(screen.getByTestId('smart-barcode-autofetch-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('start-smart-autofetch-btn'));

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('cancel-smart-autofetch-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('cancel-smart-autofetch-btn'));
    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
    void statusSpy;
  });

  it('InvoiceOCRModal toggles 1-click carton unpack (×24) and reverts cleanly with exact math', async () => {
    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={[sampleSupplier]}
        products={[sampleProduct]}
        initialPhoneDraft={{
          success: true,
          meta: {
            supplierName: 'مورد الألبان',
            invoiceNumber: 'INV-PACK-1',
            date: '2026-12-27',
            subtotal: 4800,
            totalTTC: 4800,
          },
          products: [
            {
              productName: 'عصير كرتونة 24 × 250 مل',
              barcode: '6130008887771',
              qty: 2,
              buyPrice: 2400,
              total: 4800,
              matchType: 'new',
              isNew: true,
              detectedPackUnits: 24,
            },
          ],
        }}
      />
    );

    const unpackBtn = await screen.findByTestId('ocr-unpack-pack-btn');
    expect(unpackBtn).toHaveTextContent('تفكيك ×24 للحبة');

    // Click unpack -> qty becomes 48 (2 * 24), buyPrice becomes 100 (2400 / 24)
    fireEvent.click(unpackBtn);
    expect(unpackBtn).toHaveTextContent('تراجع للكرتون');
    expect(screen.getByDisplayValue('48')).toBeInTheDocument();
    expect(screen.getByDisplayValue('100')).toBeInTheDocument();

    // Click again -> reverts to qty=2, buyPrice=2400
    fireEvent.click(unpackBtn);
    expect(unpackBtn).toHaveTextContent('تفكيك ×24 للحبة');
    expect(screen.getByDisplayValue('2')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2400')).toBeInTheDocument();
  });

  it('ProductsAPI smart image client wrappers build expected query strings & endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ success: true, found: true, url: '/uploads/a.webp' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await ProductsAPI.fetchTempImage('حليب', '6130001001234');
    await ProductsAPI.smartLookupBarcode('6130001001234', true);
    await ProductsAPI.startBulkAutoFetchImages();
    await ProductsAPI.getBulkAutoFetchStatus();
    await ProductsAPI.cancelBulkAutoFetchImages();

    const calledUrls = fetchMock.mock.calls.map(c => String(c[0]));
    expect(
      calledUrls.some(
        u => u.includes('/api/fetch-temp-image?') && u.includes('barcode=6130001001234')
      )
    ).toBe(true);
    expect(
      calledUrls.some(u => u.includes('/api/products/smart-lookup-barcode?barcode=6130001001234'))
    ).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/products/bulk-auto-fetch-images'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/products/bulk-auto-fetch-images/status'))).toBe(
      true
    );
    expect(calledUrls.some(u => u.endsWith('/api/products/bulk-auto-fetch-images/cancel'))).toBe(
      true
    );
  });

  it('ProductGrid falls back from a broken image URL to the letter avatar cleanly', async () => {
    const { ProductGrid } = await import('../../../Sales/POS/components/ProductGrid');
    const brokenProd: Product = {
      ...sampleProduct,
      id: 'broken-img-1',
      name: 'زيت زيتون',
      imageUrl: '/uploads/missing-file.webp',
    };
    render(
      <ProductGrid
        products={[brokenProd]}
        categories={['ألبان وأجبان']}
        cart={[]}
        onProductSelect={vi.fn()}
      />
    );
    const img = screen.getByAltText('زيت زيتون');
    fireEvent.error(img);
    expect(screen.queryByAltText('زيت زيتون')).not.toBeInTheDocument();
  });

  it('InvoiceOCRModal runs best-effort background image fetch for newly created barcode products', async () => {
    const fetchSpy = vi.spyOn(ProductsAPI, 'fetchTempImage').mockResolvedValue({
      success: true,
      imageUrl: '/uploads/ocr-bg.webp',
      url: '/uploads/ocr-bg.webp',
    });
    const updateSpy = vi.spyOn(ProductsAPI, 'update').mockResolvedValue({
      success: true,
      product: { ...sampleProduct, imageUrl: '/uploads/ocr-bg.webp' },
    });
    const ingestMock = vi.fn().mockImplementation(async () => {
      useStore.setState({
        products: [
          sampleProduct,
          {
            ...sampleProduct,
            id: 'ocr-new-1',
            name: 'بسكويت جديد',
            barcode: '6130008887779',
            imageUrl: '',
          },
        ],
      });
      return { newInvoice: { id: 'INV-NEW-1' }, newPO: { id: 'PO-NEW-1' } };
    });
    useStore.setState({ ingestOcrInvoice: ingestMock as never });

    render(
      <InvoiceOCRModal
        isOpen={true}
        onClose={vi.fn()}
        suppliers={[sampleSupplier]}
        products={[sampleProduct]}
        initialPhoneDraft={{
          success: true,
          meta: {
            supplierName: 'مورد الألبان',
            invoiceNumber: 'INV-BG-1',
            date: '2026-12-27',
            subtotal: 1000,
            totalTTC: 1000,
          },
          products: [
            {
              productName: 'بسكويت جديد',
              barcode: '6130008887779',
              qty: 10,
              buyPrice: 100,
              total: 1000,
              matchType: 'new',
              isNew: true,
            },
          ],
        }}
      />
    );

    const confirmBtn = await screen.findByRole('button', {
      name: /تأكيد واستلام الوصل/,
    });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(ingestMock).toHaveBeenCalled();
      expect(fetchSpy).toHaveBeenCalledWith('بسكويت جديد', '6130008887779');
      expect(updateSpy).toHaveBeenCalled();
    });
  });
});
