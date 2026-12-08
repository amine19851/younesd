import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { computeFileSha256Hex } from '../../utils/importErrorReport';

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

describe('ImportCenterSettings - Wave C1 Error Report, Explicit Offline Notice & Audit Meta', () => {
  const initialState = useStore.getState();
  const origSaveSettings = initialState.saveSettings;

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      currentUser: null,
      products: [],
      customers: [],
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
      saveSettings: origSaveSettings,
    });
  });

  it('exports formula-safe CSV for rejected Dry-Run preview rows (IMP-09)', async () => {
    let capturedBlob: Blob | null = null;
    vi.spyOn(window.URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:preview-errors';
    });
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,price,cost,stock',
        'منتج سليم,777001,100,80,5',
        '=HYPERLINK("http://bad"),,120,90,3',
      ].join('\n'),
      'preview_mix.csv'
    );

    expect(await screen.findByText('منتج سليم')).toBeInTheDocument();
    const previewErrBtn = screen.getByTestId('download-preview-errors-csv-btn');
    expect(previewErrBtn.textContent).toContain('تنزيل الصفوف المرفوضة (1)');

    fireEvent.click(previewErrBtn);

    expect(capturedBlob).not.toBeNull();
    const rawBytes = new Uint8Array(await capturedBlob!.arrayBuffer());
    expect(Array.from(rawBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = await capturedBlob!.text();
    expect(csvText).toContain('معاينة');
    expect(csvText).toContain('PREVIEW_VALIDATION_ERROR');
    expect(csvText).toContain('الباركود مفقود');
    // Formula-injection neutralization check: leading '=' must be prefixed with single quote
    expect(csvText).toContain('"\'=HYPERLINK');
    expect(toast.success).toHaveBeenCalledWith('تم تنزيل تقرير الأخطاء (1 صف)');
  });

  it('captures server errorDetails, enriches original row attributes, and exports CSV error report (IMP-09 & IMP-12)', async () => {
    let capturedBlob: Blob | null = null;
    vi.spyOn(window.URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:server-errors';
    });
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({
            success: true,
            imported: 1,
            skipped: 1,
            zeroCostCount: 0,
            errors: ['السطر 3: الباركود 888002 موجود مسبقاً'],
            errorDetails: [
              {
                row: 3,
                code: 'DUPLICATE_BARCODE_IN_STORE',
                message: 'الباركود 888002 موجود مسبقاً',
                name: '+خطر_معادلة',
                barcode: '888002',
              },
            ],
          });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,price,cost,stock,warehouseStock,category,unitType',
        'منتج ناجح,888001,150,120,10,5,مشروبات,قطعة',
        '+خطر_معادلة,888002,200,140,8,2,حلويات,قطعة',
      ].join('\n'),
      'server_audit.csv'
    );

    expect(await screen.findByText('منتج ناجح')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    const exportBtn = await screen.findByTestId('download-import-errors-csv-btn');
    expect(exportBtn).toBeInTheDocument();

    // Verify IMP-12 importMeta was forwarded cleanly on POST body
    const importCall = fetchSpy.mock.calls.find(c => String(c[0]).includes('/api/import/products'));
    expect(importCall).toBeDefined();
    const sentBody = JSON.parse(String((importCall![1] as RequestInit).body));
    expect(sentBody.importMeta).toEqual(
      expect.objectContaining({
        fileName: 'server_audit.csv',
        totalRows: 2,
      })
    );

    fireEvent.click(exportBtn);

    expect(capturedBlob).not.toBeNull();
    const csvText = await capturedBlob!.text();
    expect(csvText).toContain('خادم');
    expect(csvText).toContain('DUPLICATE_BARCODE_IN_STORE');
    expect(csvText).toContain('حلويات');
    expect(csvText).toContain('"140"');
    expect(csvText).toContain("'+خطر_معادلة");
  });

  it('shows explicit non-Outbox offline alert on transient network failure and allows clean retry after recovery (IMP-11)', async () => {
    let failOffline = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/import/products')) {
        if (failOffline) {
          throw new TypeError('Failed to fetch');
        }
        return createJsonResponse({ success: true, imported: 1, skipped: 0 });
      }
      return createJsonResponse([]);
    });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(container, 'name,barcode,price\nسلعة شبكة,999001,100\n', 'net_test.csv');
    expect(await screen.findByText('سلعة شبكة')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    const offlineAlert = await screen.findByTestId('import-offline-alert');
    expect(offlineAlert).toBeInTheDocument();
    expect(offlineAlert.textContent).toContain('Outbox');
    // Preview data stays intact for one-click retry once connectivity returns
    expect(screen.getByText('سلعة شبكة')).toBeInTheDocument();

    failOffline = false;
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 1 بنجاح! تم تخطي 0');
    });
    expect(screen.queryByTestId('import-offline-alert')).toBeNull();
  });

  it('returns null safely from computeFileSha256Hex when crypto.subtle is unavailable (HTTP LAN fallback)', async () => {
    const file = new File(['abc'], 'lan.csv', { type: 'text/csv' });
    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: { randomUUID: () => 'id-1' },
      configurable: true,
    });
    try {
      const hash = await computeFileSha256Hex(file);
      expect(hash).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: originalCrypto,
        configurable: true,
      });
    }
  });
});
