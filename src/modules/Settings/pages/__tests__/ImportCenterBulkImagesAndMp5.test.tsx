import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ImportCenterSettings from '../ImportCenterSettings';
import { matchImageFilesToProducts } from '../../components/BulkImageImportTab';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';

vi.mock('react-hot-toast', () => {
  const toastFn = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).success = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).error = vi.fn();
  return { default: toastFn };
});

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 101,
    name: 'حليب كانديا 1 لتر',
    barcode: '6130001001',
    metadata: { additionalBarcodes: ['6130001001999'] },
    buyPrice: 120,
    sellPrice: 145,
    wholesalePrice: 135,
    shopStock: 20,
    warehouseStock: 10,
    minStock: 5,
    category: 'ألبان',
  } as unknown as Product,
  {
    id: 102,
    name: 'زيت إيليو 5 لتر',
    barcode: '6130001002',
    buyPrice: 580,
    sellPrice: 650,
    wholesalePrice: 620,
    shopStock: 15,
    warehouseStock: 5,
    minStock: 3,
    category: 'مواد غذائية',
  } as unknown as Product,
];

describe('Wave M-P5: Bulk Image Import Tab & Import Center Improvements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({ products: SAMPLE_PRODUCTS });
    if (!window.URL.createObjectURL) {
      window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock');
    }
    if (!window.URL.revokeObjectURL) {
      window.URL.revokeObjectURL = vi.fn();
    }
  });

  it('matchImageFilesToProducts matches exact primary/additional barcode first, then name, else unmatched', () => {
    const files = [
      new File(['a'], '6130001001.jpg', { type: 'image/jpeg' }),
      new File(['b'], '6130001001999.png', { type: 'image/png' }),
      new File(['c'], 'زيت إيليو 5 لتر.webp', { type: 'image/webp' }),
      new File(['d'], 'random_unknown_999.jpg', { type: 'image/jpeg' }),
    ];

    const matched = matchImageFilesToProducts(files, SAMPLE_PRODUCTS);
    expect(matched[0]?.matchType).toBe('barcode');
    expect(matched[0]?.productId).toBe('101');
    expect(matched[1]?.matchType).toBe('barcode');
    expect(matched[1]?.productId).toBe('101');
    expect(matched[2]?.matchType).toBe('name');
    expect(matched[2]?.productId).toBe('102');
    expect(matched[3]?.matchType).toBe('unmatched');
    expect(matched[3]?.productId).toBe('');
  });

  it('renders 4th tab "صور المنتجات", allows manual override, and uploads FormData without JSON Content-Type', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes('/api/upload-bulk')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () =>
            JSON.stringify({
              success: true,
              results: [
                { file: '6130001001.jpg', status: 'success', imageUrl: '/uploads/a.webp' },
                { file: 'custom.png', status: 'success', imageUrl: '/uploads/b.webp' },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify([]),
      });
    });
    global.fetch = fetchMock;

    render(<ImportCenterSettings />);
    fireEvent.click(screen.getByTestId('import-tab-images-btn'));
    expect(screen.getByTestId('bulk-image-import-tab')).toBeInTheDocument();

    const input = screen.getByTestId('bulk-image-file-input') as HTMLInputElement;
    const f1 = new File(['img1'], '6130001001.jpg', { type: 'image/jpeg' });
    const f2 = new File(['img2'], 'custom.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [f1, f2] });
    fireEvent.change(input);

    expect(screen.getByTestId('bulk-image-barcode-count').textContent).toBe('1');
    expect(screen.getByTestId('bulk-image-unmatched-count').textContent).toBe('1');

    // Manually bind the unmatched image to product 102
    const select = screen.getByLabelText('ربط الصورة custom.png');
    fireEvent.change(select, { target: { value: '102' } });
    expect(screen.getByTestId('bulk-image-unmatched-count').textContent).toBe('0');

    fireEvent.click(screen.getByTestId('upload-matched-images-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('bulk-image-upload-summary')).toBeInTheDocument();
    });

    const uploadCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('/api/upload-bulk')
    );
    expect(uploadCall).toBeDefined();
    const init = uploadCall![1] as RequestInit;
    expect(init.body instanceof FormData).toBe(true);
    const headers = (init.headers || {}) as Record<string, string>;
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('filters preview rows via live search input and preserves rejected rows banner after import', async () => {
    render(<ImportCenterSettings />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const csvContent =
      'name,price,barcode\n' + 'عصير برتقال,150,777001\n' + 'منتج مرفوض بدون سعر,0,777002\n';
    const file = new File([csvContent], 'mixed.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText('عصير برتقال')).toBeInTheDocument();
    });

    // Test live search box in preview
    const searchInput = screen.getByTestId('preview-search-input');
    fireEvent.change(searchInput, { target: { value: 'برتقال' } });
    expect(screen.getByText('عصير برتقال')).toBeInTheDocument();
    expect(screen.queryByText('منتج مرفوض بدون سعر')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: '' } });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ imported: 1, skipped: 0, errors: [] }),
    });

    fireEvent.click(screen.getByText('تأكيد الاستيراد'));

    await waitFor(() => {
      expect(screen.getByTestId('post-import-skipped-preview-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('download-post-import-skipped-csv-btn')).toBeInTheDocument();
  });
});
