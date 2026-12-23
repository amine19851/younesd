import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import * as XLSX from '@e965/xlsx';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { XLSX_MIME_TYPE } from '../../utils/importXlsxTemplate';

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

function makeShopCustomersWorkbookFile(): File {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [
      'المبيعات',
      'تاريخ الإنشاء',
      'الرمز',
      'اللقب',
      'رقم الهاتف',
      'كريدي',
      'تاريخ الدفع',
      'زبون/مورد',
    ],
    ['', '27-08-2024', 1, 'VENTE COMPTOIR', '', 0, '', 0],
    ['', '13-09-2024', 10, 'MOHAMED MASO', '', -0.0001, '', 0],
    ['', '29-12-2024', 100, 'MALIKA 3AMTI', '', '435.00 دج', '', 0],
    ['', '01-01-2025', 102, 'DJAKANI JARTI', '', 0.01, '', 0],
    ['', '02-01-2025', 103, 'NASEREDDINE JARI', '0', '6,920.00 دج', '', 0],
    ['', '31-01-2025', 119, 'BRIBI', '0663268831', 2875, '', 0],
    ['', '11-11-2024', 57, 'HICHAM 0659041164', '0', 'دج -0.00', '', 0],
  ]);

  // Apply the exact Excel custom number format from the shop export on numeric cells
  for (const addr of ['F2', 'F3', 'F5', 'F7']) {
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
  const file = new File([buffer], 'shop_customers_export.xlsx', { type: XLSX_MIME_TYPE });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => buffer.slice(0),
      configurable: true,
    });
  }
  return file;
}

describe('IMP-W1: Legacy Algerian Shop Customer File Ingestion, Expanded Mapper & Inline Edit', () => {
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

  it('auto-maps اللقب & كريدي, expands mapper dropdowns immediately, cleans -0.00 / دج / placeholder 0 phones, excludes VENTE COMPTOIR & <1 DA dust by default, and supports inline edits', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/import/customers')) {
          return createJsonResponse({ success: true, imported: 6, skipped: 0, errors: [] });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    // Switch to Customers tab
    fireEvent.click(screen.getByRole('button', { name: /استيراد الزبائن/ }));

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeShopCustomersWorkbookFile()] } });

    // 1. Column Mapper MUST be automatically expanded on Customers tab so dropdowns are immediately visible!
    await waitFor(() => {
      expect(screen.getByTestId('column-map-select-name')).toBeInTheDocument();
      expect(screen.getByTestId('column-map-select-phone')).toBeInTheDocument();
      expect(screen.getByTestId('column-map-select-debt')).toBeInTheDocument();
    });

    expect((screen.getByTestId('column-map-select-name') as HTMLSelectElement).value).toBe('اللقب');
    expect((screen.getByTestId('column-map-select-phone') as HTMLSelectElement).value).toBe(
      'رقم الهاتف'
    );
    expect((screen.getByTestId('column-map-select-debt') as HTMLSelectElement).value).toBe('كريدي');

    // 2. VENTE COMPTOIR excluded by default -> 6 valid rows out of 7, zero errors!
    expect(screen.getByText('6 صف صالح')).toBeInTheDocument();
    expect(screen.queryByText('VENTE COMPTOIR')).not.toBeInTheDocument();
    expect(screen.getByTestId('placeholder-customers-detected-hint')).toHaveTextContent(
      'تم استثناء 1 حساب افتراضي'
    );
    expect(screen.getByTestId('subdinar-debt-detected-hint')).toHaveTextContent(
      '1 صف ببقايا سنتيمات'
    );

    // Total opening debt: 435 + 6920 + 2875 = 10,230 DZD across 3 indebted customers (0.01 zeroed!)
    expect(screen.getByTestId('customers-opening-debt-summary')).toHaveTextContent(
      '10,230 د.ج (3 زبون مدين)'
    );
    expect(screen.getByText('الأصل: 0.01')).toBeInTheDocument();

    // Toggling off VENTE COMPTOIR exclusion brings it back into preview live
    fireEvent.click(screen.getByTestId('exclude-placeholder-customers-checkbox'));
    expect(screen.getByText('VENTE COMPTOIR')).toBeInTheDocument();
    expect(screen.getByText('7 صف صالح')).toBeInTheDocument();
    // Re-enable exclusion
    fireEvent.click(screen.getByTestId('exclude-placeholder-customers-checkbox'));
    expect(screen.queryByText('VENTE COMPTOIR')).not.toBeInTheDocument();

    // 3. Inline edit customer row 8 (HICHAM 0659041164) to extract phone & clean name
    fireEvent.click(screen.getByTestId('edit-preview-row-btn-8'));
    fireEvent.change(screen.getByTestId('inline-edit-name-8'), {
      target: { value: 'HICHAM' },
    });
    fireEvent.change(screen.getByTestId('inline-edit-phone-8'), {
      target: { value: '0659041164' },
    });
    fireEvent.change(screen.getByTestId('inline-edit-address-8'), {
      target: { value: 'حي النصر' },
    });
    fireEvent.change(screen.getByTestId('inline-edit-debt-8'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByTestId('save-preview-row-btn-8'));

    expect(screen.getByText('HICHAM')).toBeInTheDocument();
    expect(screen.getByText('0659041164')).toBeInTheDocument();
    expect(screen.getByText('حي النصر')).toBeInTheDocument();
    expect(screen.getByTestId('customers-opening-debt-summary')).toHaveTextContent(
      '10,730 د.ج (4 زبون مدين)'
    );

    // 4. Submit import and verify clean payload & audit counters
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 6 بنجاح! تم تخطي 0');
    });

    const importCall = fetchSpy.mock.calls.find(c =>
      String(c[0]).includes('/api/import/customers')
    );
    expect(importCall).toBeDefined();
    const body = JSON.parse(String((importCall![1] as RequestInit).body));
    expect(body.importMeta).toEqual(
      expect.objectContaining({
        fileName: 'shop_customers_export.xlsx',
        totalRows: 6,
        subDinarZeroedCount: 1,
        excludedPlaceholderCount: 1,
      })
    );
    expect(body.customers).toEqual([
      { row: 3, name: 'MOHAMED MASO', phone: '', debt: 0 },
      { row: 4, name: 'MALIKA 3AMTI', phone: '', debt: 435 },
      { row: 5, name: 'DJAKANI JARTI', phone: '', debt: 0 },
      { row: 6, name: 'NASEREDDINE JARI', phone: '', debt: 6920 },
      { row: 7, name: 'BRIBI', phone: '0663268831', debt: 2875 },
      { row: 8, name: 'HICHAM', phone: '0659041164', address: 'حي النصر', debt: 500 },
    ]);
  });
});
