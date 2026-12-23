import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import * as XLSX from '@e965/xlsx';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { serializeImportXlsxTemplateBytes, XLSX_MIME_TYPE } from '../../utils/importXlsxTemplate';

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

function makeShopSuppliersWorkbookFile(): File {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [
      'المشترريات',
      'كود المورد',
      'تاريخ الإنشاء',
      'المورد',
      'الدين الاولي',
      'الدين الحالي',
      'رقم الهاتف',
      'زبون-مورد',
    ],
    ['', 83, '26-11-2025', 'وهابي ياقو', -842897.81, -842897.81, '0663270895', 0],
    ['', 1, '27-08-2024', 'inconnu', 0, 0, '0', 0],
    ['', 20, '16-10-2024', 'لوازم النضافة', -0.0001, -0.0001, '', 0],
    ['', 38, '18-12-2024', 'MED SALAFI', 0.02, 0.02, '', 0],
    ['', 4, '29-08-2024', 'ZAKI', 886001.2, 1772482.4, '', 0],
  ]);
  for (const addr of ['E2', 'F2', 'E4', 'F4', 'E5', 'F5', 'E6', 'F6']) {
    if (ws[addr]) {
      ws[addr].z = '#,##0.00 "دج";"دج "-#,##0.00';
    }
  }
  XLSX.utils.book_append_sheet(wb, ws, 'A');
  const rawOut = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  const uint8 = rawOut instanceof Uint8Array ? rawOut : new Uint8Array(rawOut);
  const copy = new Uint8Array(uint8.byteLength);
  copy.set(uint8);
  const buffer = copy.buffer;
  const file = new File([buffer], 'shop_suppliers_export.xlsx', { type: XLSX_MIME_TYPE });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => buffer.slice(0),
      configurable: true,
    });
  }
  return file;
}

describe('IMP-W2: Import Center Suppliers Tab, Legacy Export Mapping & Negative Balance Rejection', () => {
  const initialState = useStore.getState();
  const origSaveSettings = initialState.saveSettings;

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      currentUser: null,
      products: [],
      customers: [],
      suppliers: [],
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
      suppliers: initialState.suppliers,
      saveSettings: origSaveSettings,
    });
  });

  it('auto-maps المورد, الدين الحالي (over الدين الاولي) & كود المورد, rejects negative balances, zeroes <1 DA dust, cleans phone "0", downloads XLSX template, and posts to /api/import/suppliers', async () => {
    const capturedBlobs: Blob[] = [];
    vi.spyOn(window.URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      capturedBlobs.push(blob as Blob);
      return `blob:sup-xlsx-${capturedBlobs.length}`;
    });
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/import/suppliers')) {
          return createJsonResponse({ success: true, imported: 4, skipped: 0, errors: [] });
        }
        if (url.includes('/api/suppliers')) {
          return createJsonResponse({ suppliers: [] });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    // Verify official suppliers XLSX template builds cleanly
    const supTemplateBytes = serializeImportXlsxTemplateBytes('suppliers');
    const supWb = XLSX.read(supTemplateBytes, { type: 'array' });
    expect(supWb.SheetNames).toEqual(['الموردون', 'تعليمات الاستيراد']);

    // Switch to Suppliers tab
    fireEvent.click(screen.getByRole('button', { name: /استيراد الموردين/ }));

    // Download template button works for suppliers
    fireEvent.click(screen.getByTestId('download-suppliers-xlsx-template-btn'));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم تنزيل نموذج Excel (الموردين) بنجاح');
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeShopSuppliersWorkbookFile()] } });

    // Mapper auto-expands and selects الدين الحالي (NOT الدين الاولي)
    await waitFor(() => {
      expect(screen.getByTestId('column-map-select-name')).toBeInTheDocument();
    });
    expect((screen.getByTestId('column-map-select-name') as HTMLSelectElement).value).toBe(
      'المورد'
    );
    expect((screen.getByTestId('column-map-select-debt') as HTMLSelectElement).value).toBe(
      'الدين الحالي'
    );
    expect((screen.getByTestId('column-map-select-notes') as HTMLSelectElement).value).toBe(
      'كود المورد'
    );

    // Negative supplier rejected (وهابي ياقو), remaining 4 valid!
    expect(screen.getByText('4 صف صالح')).toBeInTheDocument();
    expect(screen.getByTestId('negative-supplier-debt-warning')).toHaveTextContent(
      'تم رفض 1 مورد برصيد سالب'
    );
    expect(
      screen.getByText('الرصيد السالب غير مقبول — يجب أن يكون الدين 0 أو موجباً')
    ).toBeInTheDocument();

    // ZAKI uses الدين الحالي (1,772,482.4), MED SALAFI 0.02 zeroed to 0
    expect(screen.getByTestId('suppliers-opening-debt-summary')).toHaveTextContent(
      '1,772,482.4 د.ج (1 مورد دائن)'
    );
    expect(screen.getByText('الأصل: 0.02')).toBeInTheDocument();

    // Confirm import posts only valid non-negative rows to /api/import/suppliers
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 4 بنجاح! تم تخطي 0');
    });

    const importCall = fetchSpy.mock.calls.find(c =>
      String(c[0]).includes('/api/import/suppliers')
    );
    expect(importCall).toBeDefined();
    const body = JSON.parse(String((importCall![1] as RequestInit).body));
    expect(body.suppliers).toEqual([
      { row: 3, name: 'inconnu', phone: '', debt: 0, notes: '1' },
      { row: 4, name: 'لوازم النضافة', phone: '', debt: 0, notes: '20' },
      { row: 5, name: 'MED SALAFI', phone: '', debt: 0, notes: '38' },
      { row: 6, name: 'ZAKI', phone: '', debt: 1772482.4, notes: '4' },
    ]);
  });
});
