import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';

vi.mock('react-hot-toast', () => {
  const toastMock = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  });
  return {
    default: toastMock,
    toast: toastMock,
  };
});

function createJsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

async function uploadCsvContent(
  container: HTMLElement,
  csvContent: string,
  fileName = 'import.csv'
) {
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
  expect(fileInput).not.toBeNull();
  const file = new File([csvContent], fileName, { type: 'text/csv;charset=utf-8;' });
  fireEvent.change(fileInput!, { target: { files: [file] } });
}

describe('ImportCenterSettings - Wave B Preview Fidelity, Attributes & Pre-Import Backup', () => {
  const initialState = useStore.getState();
  const initialSettings = initialState.settings;
  const origSaveSettings = initialState.saveSettings;

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      currentUser: null,
      products: [],
      customers: [],
      settings: {
        ...initialSettings,
        importRoundTo5: true,
      },
      saveSettings: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useStore.setState({
      currentUser: initialState.currentUser,
      products: initialState.products,
      customers: initialState.customers,
      settings: initialSettings,
      saveSettings: origSaveSettings,
    });
  });

  it('shows rounded 5-DA price alongside raw price and re-evaluates validation live on toggle (IMP-04)', async () => {
    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(container, 'name,price,cost,barcode\nمنتج مقرب,147,148,111001\n');

    expect(await screen.findByText('منتج مقرب')).toBeInTheDocument();
    expect(screen.getByText('150 د.ج')).toBeInTheDocument();
    expect(screen.getByText('147 د.ج')).toBeInTheDocument();
    expect(screen.getByText('صالح')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: 'تأكيد الاستيراد' });
    expect(confirmBtn).not.toBeDisabled();

    const roundCheckbox = container.querySelector('#roundTo5Checkbox') as HTMLInputElement | null;
    expect(roundCheckbox).not.toBeNull();
    expect(roundCheckbox!.checked).toBe(true);

    fireEvent.click(roundCheckbox!);

    expect(roundCheckbox!.checked).toBe(false);
    expect(screen.queryByText('150 د.ج')).not.toBeInTheDocument();
    expect(screen.getByText('سعر البيع أقل من سعر التكلفة')).toBeInTheDocument();
    expect(confirmBtn).toBeDisabled();
  });

  it('marks omitted defaults with amber badges and shows pre-confirm zero-cost positive-stock warning (IMP-05 & IMP-07)', async () => {
    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(container, 'name,price,stock,barcode\nسكر أبيض,120,5,222001\n');

    expect(await screen.findByText('سكر أبيض')).toBeInTheDocument();
    expect(screen.getByText('عام')).toBeInTheDocument();
    expect(screen.getByText('قطعة')).toBeInTheDocument();
    expect(screen.getByText('0 د.ج')).toBeInTheDocument();
    expect(screen.getAllByText('افتراضي').length).toBeGreaterThanOrEqual(4);

    const zeroCostBanner = screen.getByTestId('zero-cost-preconfirm-warning');
    expect(zeroCostBanner).toBeInTheDocument();
    expect(zeroCostBanner.textContent).toContain('1 منتجات بمخزون موجب وتكلفة 0 د.ج (افتراضي)');

    // Also verify customer default credit limit warning & badge (IMP-07)
    fireEvent.click(screen.getByRole('button', { name: /استيراد الزبائن/ }));
    await uploadCsvContent(container, 'name,phone\nخالد مراد,0550112233\n', 'customers.csv');

    expect(await screen.findByText('خالد مراد')).toBeInTheDocument();
    expect(screen.getByText('10000 د.ج')).toBeInTheDocument();
    expect(screen.getAllByText('افتراضي').length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(/سيتم اعتماد سقف الائتمان الافتراضي \(10000 د\.ج\) لعدد 1 زبائن/)
    ).toBeInTheDocument();
  });

  it('parses warehouseStock, unitType, isScale, minStock and rejects fractional stock on unit items in Dry-Run (IMP-06)', async () => {
    const calledUrls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 1, skipped: 0, zeroCostCount: 0 });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,price,cost,stock,warehouseStock,unitType,isScale,minStock',
        'زيت زيتون,333001,850,700,12.5,7.25,لتر,,4',
        'قلم حبر,333002,50,30,1.5,0,قطعة,لا,5',
      ].join('\n')
    );

    expect(await screen.findByText('زيت زيتون')).toBeInTheDocument();
    expect(screen.getByText('قلم حبر')).toBeInTheDocument();
    expect(screen.getByText('ميزان')).toBeInTheDocument();
    expect(screen.getByText('لتر')).toBeInTheDocument();
    expect(screen.getByText('12.5')).toBeInTheDocument();
    expect(screen.getByText('7.25')).toBeInTheDocument();
    expect(
      screen.getByText('كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 1 بنجاح! تم تخطي 0');
    });

    const importCallIndex = calledUrls.findIndex(u => u.includes('/api/import/products'));
    expect(importCallIndex).toBeGreaterThanOrEqual(0);
    const importInit = fetchSpy.mock.calls[importCallIndex]?.[1] as RequestInit;
    const body = JSON.parse(String(importInit.body));
    expect(body.products).toEqual([
      {
        row: 2,
        name: 'زيت زيتون',
        barcode: '333001',
        price: 850,
        cost: 700,
        stock: 12.5,
        warehouseStock: 7.25,
        unitType: 'liter',
        minStock: 4,
      },
    ]);
  });

  it('executes pre-import atomic backup before chunk 0 for admins and aborts fail-closed when backup fails', async () => {
    useStore.setState({
      currentUser: {
        id: '1',
        username: 'admin',
        fullName: 'المدير العام',
        isActive: true,
        role: { id: 'admin', name: 'admin', description: 'مدير', permissions: ['*'] },
      } as never,
    });

    const callOrder: string[] = [];
    let failBackup = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/backup')) {
        callOrder.push('/api/backup');
        if (failBackup) {
          return createJsonResponse({ error: 'تعذر الكتابة على القرص' }, false, 500);
        }
        return createJsonResponse({ success: true, filename: 'pre_import.db' });
      }
      if (url.includes('/api/import/products')) {
        callOrder.push('/api/import/products');
        return createJsonResponse({ success: true, imported: 1, skipped: 0 });
      }
      return createJsonResponse([]);
    });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(container, 'name,price,cost,barcode\nشاي أخضر,250,180,444001\n');
    expect(await screen.findByText('شاي أخضر')).toBeInTheDocument();

    const backupCheckbox = container.querySelector(
      '#backupBeforeImportCheckbox'
    ) as HTMLInputElement | null;
    expect(backupCheckbox).not.toBeNull();
    expect(backupCheckbox!.checked).toBe(true);

    // 1. Fail-closed check: if /api/backup fails, /api/import/products must NEVER be called
    failBackup = true;
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('فشل إنشاء النسخة الاحتياطية الاستباقية')
      );
    });
    expect(callOrder).toEqual(['/api/backup']);

    // 2. Success ordering check: /api/backup executes before /api/import/products
    callOrder.length = 0;
    failBackup = false;
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 1 بنجاح! تم تخطي 0');
    });
    expect(callOrder).toEqual(['/api/backup', '/api/import/products']);
  });

  it('hides pre-import backup checkbox and skips /api/backup for non-admin roles', async () => {
    useStore.setState({
      currentUser: {
        id: '2',
        username: 'manager1',
        fullName: 'مشرف',
        isActive: true,
        role: { id: 'manager', name: 'manager', description: 'مشرف', permissions: [] },
      } as never,
    });

    const calledUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('/api/import/products')) {
        return createJsonResponse({ success: true, imported: 1, skipped: 0 });
      }
      return createJsonResponse([]);
    });

    const { container } = render(<ImportCenterSettings />);
    await uploadCsvContent(container, 'name,price,cost,barcode\nعصير برتقال,100,70,555001\n');
    expect(await screen.findByText('عصير برتقال')).toBeInTheDocument();

    expect(container.querySelector('#backupBeforeImportCheckbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 1 بنجاح! تم تخطي 0');
    });

    expect(calledUrls.some(u => u.includes('/api/backup'))).toBe(false);
    expect(calledUrls.some(u => u.includes('/api/import/products'))).toBe(true);
  });
});
