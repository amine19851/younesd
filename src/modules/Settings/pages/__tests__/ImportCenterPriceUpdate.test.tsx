import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';

vi.mock('react-hot-toast', () => {
  const toastFn = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).success = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).error = vi.fn();
  return {
    default: toastFn,
  };
});

describe('ImportCenterSettings — IMP-PRICE-1 Bulk Price Update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'Admin',
        role: { id: 3, name: 'admin', permissions: ['*'] },
      } as never,
      products: [
        {
          id: 10,
          name: 'حليب كانديا 1L',
          barcode: '613001',
          buyPrice: 110,
          sellPrice: 150,
          wholesalePrice: 140,
          shopStock: 20,
          warehouseStock: 50,
          minStock: 5,
          category: 'ألبان',
          status: 'good',
        },
        {
          id: 11,
          name: 'ماء سعيدة 1.5L',
          barcode: '613002',
          buyPrice: 20,
          sellPrice: 50,
          shopStock: 40,
          warehouseStock: 100,
          minStock: 10,
          category: 'مشروبات',
          status: 'good',
        },
      ] as never,
      settings: { importRoundTo5: false } as never,
    });
  });

  it('supports 2-column barcode+price CSV in update_prices_only mode, displays diff & jump warning, skips unchanged, and submits to /api/import/products/update-prices', async () => {
    render(<ImportCenterSettings />);

    fireEvent.click(screen.getByTestId('product-import-mode-update-prices'));

    const csv = [
      'باركود,سعر',
      '613001,240', // +90 (+60%) extreme jump!
      '613002,50', // unchanged!
      '999999,120', // not found!
    ].join('\n');

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'prices.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByTestId('price-update-summary-cards')).toBeInTheDocument();
    });

    // Resolved existing name even without name column in CSV
    expect(screen.getByText('حليب كانديا 1L')).toBeInTheDocument();
    // Extreme jump badge rendered
    expect(screen.getByTestId('price-diff-badge-2')).toHaveTextContent('+90');
    expect(screen.getByTestId('price-diff-badge-2')).toHaveTextContent('+60%');
    // Unchanged & not found markers
    expect(screen.getByText('سعر مطابق (يُتخطى)')).toBeInTheDocument();
    expect(screen.getByText('الباركود غير موجود في المخزون')).toBeInTheDocument();
    // Buy price update checkbox is unchecked by default
    expect(screen.getByTestId('update-buy-price-checkbox')).not.toBeChecked();

    // Filter buttons work
    fireEvent.click(screen.getByTestId('preview-filter-jumps-btn'));
    expect(screen.getByText('حليب كانديا 1L')).toBeInTheDocument();
    expect(screen.queryByText('ماء سعيدة 1.5L')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('preview-filter-unchanged-btn'));
    expect(screen.getByText('ماء سعيدة 1.5L')).toBeInTheDocument();

    // Confirm submits only the changed valid row (1 row) to update-prices endpoint
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/api/system/backup')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify({ success: true }),
        };
      }
      if (String(url).includes('/api/import/products/update-prices')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () =>
            JSON.stringify({
              success: true,
              mode: 'update_prices_only',
              updated: 1,
              created: 0,
              imported: 1,
              unchanged: 0,
              skipped: 0,
              errors: [],
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify([]),
      };
    });

    fireEvent.click(screen.getByRole('button', { name: /تأكيد تحديث الأسعار \(1\)/ }));

    await waitFor(() => {
      const updateCalls = vi
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => String(url).includes('/api/import/products/update-prices'));
      expect(updateCalls).toHaveLength(1);
      const body = JSON.parse(String(updateCalls[0]![1]?.body));
      expect(body.mode).toBe('update_prices_only');
      expect(body.updateBuyPrice).toBe(false);
      expect(body.products).toHaveLength(1);
      expect(body.products[0].barcode).toBe('613001');
      expect(body.products[0].price).toBe(240);
    });

    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('تم تحديث أسعار 1 منتج'));
  });

  it('switches to upsert_prices_and_new mode, marks unmatched product with name as new, and sends both rows', async () => {
    render(<ImportCenterSettings />);
    fireEvent.click(screen.getByTestId('product-import-mode-upsert'));

    const csv = [
      'اسم,باركود,سعر,التكلفة',
      'حليب كانديا 1L,613001,170,110',
      'عصير جديد,613999,130,95',
    ].join('\n');

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'upsert.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText('سيتم التحديث')).toBeInTheDocument();
      expect(screen.getByText('جديد (سيُضاف)')).toBeInTheDocument();
    });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () =>
        JSON.stringify({
          success: true,
          mode: 'upsert_prices_and_new',
          updated: 1,
          created: 1,
          imported: 2,
          unchanged: 0,
          skipped: 0,
          errors: [],
        }),
    });

    fireEvent.click(screen.getByRole('button', { name: /تأكيد التحديث والإضافة \(2\)/ }));

    await waitFor(() => {
      const updateCalls = vi
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => String(url).includes('/api/import/products/update-prices'));
      expect(updateCalls).toHaveLength(1);
      const body = JSON.parse(String(updateCalls[0]![1]?.body));
      expect(body.mode).toBe('upsert_prices_and_new');
      expect(body.products).toHaveLength(2);
    });
  });
});
