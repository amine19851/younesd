import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import * as XLSX from '@e965/xlsx';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { parseImportPayload, type ImportWorkerRequest } from '../../utils/importFileParser';
import { parseImportFileAsync } from '../../utils/importParserClient';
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

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array | number[]): ArrayBuffer {
  const uint8 =
    bytes instanceof Uint8Array
      ? bytes
      : bytes instanceof ArrayBuffer
        ? new Uint8Array(bytes)
        : new Uint8Array(bytes);
  const copy = new Uint8Array(uint8.byteLength);
  copy.set(uint8);
  return copy.buffer;
}

function makeExcelFile(bytes: ArrayBuffer | Uint8Array | number[], filename: string): File {
  const buffer = toArrayBuffer(bytes);
  const file = new File([buffer], filename, { type: XLSX_MIME_TYPE });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => buffer.slice(0),
      configurable: true,
    });
  }
  return file;
}

async function uploadFile(container: HTMLElement, file: File) {
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
  expect(fileInput).not.toBeNull();
  fireEvent.change(fileInput!, { target: { files: [file] } });
}

describe('ImportCenterSettings - Wave C3 Official XLSX Templates & Column Mapping (IMP-10)', () => {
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

  it('builds valid round-trippable .xlsx templates for products & customers preserving text codes', () => {
    const productBytes = serializeImportXlsxTemplateBytes('products');
    const productWb = XLSX.read(productBytes, { type: 'array', cellNF: true });
    expect(productWb.SheetNames).toEqual(['المنتجات', 'تعليمات الاستيراد']);
    const productSheet = productWb.Sheets['المنتجات'];
    expect(productSheet?.['B2']?.t).toBe('s');
    expect(productSheet?.['B2']?.z).toBe('@');

    const reparsedProducts = parseImportPayload({
      kind: 'excel',
      buffer: toArrayBuffer(productBytes),
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
    });
    expect(reparsedProducts.rows).toHaveLength(3);
    expect(reparsedProducts.rows.every(r => r.status === 'valid')).toBe(true);
    expect(reparsedProducts.rows[2]).toMatchObject({
      name: 'لحم غنم طازج',
      barcode: '6130001003',
      unitType: 'kilo',
      isScale: true,
      minStock: 3,
    });

    const customerBytes = serializeImportXlsxTemplateBytes('customers');
    const customerWb = XLSX.read(customerBytes, { type: 'array' });
    expect(customerWb.SheetNames).toEqual(['الزبائن', 'تعليمات الاستيراد']);
    const customerSheet = customerWb.Sheets['الزبائن'];
    expect(customerSheet?.['B2']?.t).toBe('s');
    expect(customerSheet?.['B2']?.v).toBe('0550123456');

    const reparsedCustomers = parseImportPayload({
      kind: 'excel',
      buffer: toArrayBuffer(customerBytes),
      activeTab: 'customers',
      existingBarcodes: [],
      existingPhones: [],
    });
    expect(reparsedCustomers.rows).toHaveLength(3);
    expect(reparsedCustomers.rows.every(r => r.status === 'valid')).toBe(true);
    expect(reparsedCustomers.rows[0]).toMatchObject({
      name: 'محمد بن علي',
      phone: '0550123456',
      creditLimit: 20000,
    });
  });

  it('downloads official .xlsx templates from the UI button for both tabs', async () => {
    const capturedBlobs: Blob[] = [];
    vi.spyOn(window.URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      capturedBlobs.push(blob as Blob);
      return `blob:xlsx-${capturedBlobs.length}`;
    });
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    render(<ImportCenterSettings />);

    fireEvent.click(screen.getByTestId('download-products-xlsx-template-btn'));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم تنزيل نموذج Excel (المنتجات) بنجاح');
    });

    fireEvent.click(screen.getByText('استيراد الزبائن'));
    fireEvent.click(screen.getByTestId('download-customers-xlsx-template-btn'));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم تنزيل نموذج Excel (الزبائن) بنجاح');
    });

    expect(capturedBlobs).toHaveLength(2);
    expect(capturedBlobs[0]?.type).toBe(XLSX_MIME_TYPE);
    expect(capturedBlobs[1]?.type).toBe(XLSX_MIME_TYPE);
  });

  it('supports interactive column mapping for unorthodox CSV headers, duplicate warnings, reset & IMP-09 error export', async () => {
    let capturedErrorBlob: Blob | null = null;
    vi.spyOn(window.URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      capturedErrorBlob = blob as Blob;
      return 'blob:mapped-errors';
    });
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    const { container } = render(<ImportCenterSettings />);

    const unorthodoxCsv = [
      'col_title,col_ean,col_sale,col_buy,col_qty,col_min',
      'قهوة أرابيكا,61388001,450,350,25,5',
      '=HYPERLINK("http://bad"),61388002,-10,50,10,2',
    ].join('\n');

    await uploadFile(
      container,
      new File([unorthodoxCsv], 'vendor_custom.csv', { type: 'text/csv;charset=utf-8;' })
    );

    await waitFor(() => {
      expect(screen.getByTestId('import-column-mapper')).toBeInTheDocument();
      expect(screen.getByTestId('column-mapping-missing-required')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('column-map-select-name'), {
      target: { value: 'col_title' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-barcode'), {
      target: { value: 'col_ean' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-price'), {
      target: { value: 'col_sale' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-cost'), {
      target: { value: 'col_buy' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-stock'), {
      target: { value: 'col_qty' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-minStock'), {
      target: { value: 'col_min' },
    });

    await waitFor(() => {
      expect(screen.queryByTestId('column-mapping-missing-required')).not.toBeInTheDocument();
      expect(screen.getByText('قهوة أرابيكا')).toBeInTheDocument();
      expect(screen.getByText('61388001')).toBeInTheDocument();
      expect(screen.getByText('1 صف صالح')).toBeInTheDocument();
    });

    // Export preview errors CSV using mapped column values (IMP-09 formula neutralization preserved)
    fireEvent.click(screen.getByTestId('download-preview-errors-csv-btn'));
    expect(capturedErrorBlob).not.toBeNull();
    const errorCsv = await capturedErrorBlob!.text();
    expect(errorCsv).toContain('"\'=HYPERLINK');
    expect(errorCsv).toContain('61388002');
    expect(errorCsv).toContain('السعر غير صالح');

    // Duplicate column selection triggers warning banner, reset restores auto-detected state
    fireEvent.change(screen.getByTestId('column-map-select-cost'), {
      target: { value: 'col_sale' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('column-mapping-duplicate-warning')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('reset-column-mapping-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('column-mapping-duplicate-warning')).not.toBeInTheDocument();
      expect(screen.getByTestId('column-mapping-missing-required')).toBeInTheDocument();
    });

    // Manual collapse/expand toggle controls dropdown visibility cleanly
    fireEvent.click(screen.getByTestId('toggle-column-mapper-btn'));
    expect(screen.queryByTestId('column-map-select-name')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('toggle-column-mapper-btn'));
    expect(screen.getByTestId('column-map-select-name')).toBeInTheDocument();
  });

  it('preserves long numeric barcodes and leading-zero phone numbers in Excel when mapped to custom column headers', async () => {
    const productWb = XLSX.utils.book_new();
    const productWs = XLSX.utils.aoa_to_sheet([
      ['col_a', 'col_b', 'col_c'],
      ['شاي أخضر فاخر', 6130001234567, 290],
    ]);
    XLSX.utils.book_append_sheet(productWb, productWs, 'Sheet1');
    const productBytes = XLSX.write(productWb, {
      type: 'array',
      bookType: 'xlsx',
    }) as ArrayBuffer;

    const { container } = render(<ImportCenterSettings />);
    await uploadFile(container, makeExcelFile(productBytes, 'custom_excel.xlsx'));

    await waitFor(() => {
      expect(screen.getByTestId('import-column-mapper')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('column-map-select-name'), {
      target: { value: 'col_a' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-barcode'), {
      target: { value: 'col_b' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-price'), {
      target: { value: 'col_c' },
    });

    await waitFor(() => {
      expect(screen.getByText('شاي أخضر فاخر')).toBeInTheDocument();
      expect(screen.getByText('6130001234567')).toBeInTheDocument();
    });

    // Switch to Customers tab and test custom leading-zero phone header in Excel
    fireEvent.click(screen.getByText('استيراد الزبائن'));

    const custWb = XLSX.utils.book_new();
    const custWs = XLSX.utils.aoa_to_sheet([
      ['col_n', 'col_t', 'col_d'],
      ['سمير حداد', '0550112233', 1200],
    ]);
    XLSX.utils.book_append_sheet(custWb, custWs, 'Clients');
    const custBytes = XLSX.write(custWb, {
      type: 'array',
      bookType: 'xlsx',
    }) as ArrayBuffer;

    await uploadFile(container, makeExcelFile(custBytes, 'clients_custom.xlsx'));

    await waitFor(() => {
      expect(screen.getByTestId('column-map-select-phone')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('column-map-select-name'), {
      target: { value: 'col_n' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-phone'), {
      target: { value: 'col_t' },
    });
    fireEvent.change(screen.getByTestId('column-map-select-debt'), {
      target: { value: 'col_d' },
    });

    await waitFor(() => {
      expect(screen.getByText('سمير حداد')).toBeInTheDocument();
      expect(screen.getByText('0550112233')).toBeInTheDocument();
    });
  });

  it('auto-maps real shop headers (الوصف, SansNom1), skips top merged title banners, rejects #N/A formula errors, and parses Arabic-Indic numerals', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['تقرير المخزون اليومي', '', '', '', '', '', ''],
      [
        'تاريخ الإنشاء',
        'الوصف',
        'الكمية',
        'سعر الشراء',
        'سعر البيع',
        'ثمن اسعار البيع',
        'SansNom1',
      ],
      ['2026-12-01', 'حليب ممتاز', '١٥', '١٢٠', '١٥٠٫٥', '2257.5', '0550123456'],
      ['2026-12-01', 'منتج خطأ', '5', '100', 0, '0', '6130009991'],
    ]);
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }];
    // Simulate Excel formula error cell (#N/A has internal numeric code v: 42 in SheetJS)
    ws['E4'] = { t: 'e', v: 42, w: '#N/A' };
    ws['G3'] = { t: 'n', v: 550123456, z: '0000000000' };
    XLSX.utils.book_append_sheet(wb, ws, 'A');

    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const parsed = parseImportPayload({
      kind: 'excel',
      buffer: toArrayBuffer(bytes),
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
    });

    expect(parsed.appliedMapping.name).toBe('الوصف');
    expect(parsed.appliedMapping.barcode).toBe('sansnom1');
    expect(parsed.appliedMapping.price).toBe('سعر البيع');
    expect(parsed.appliedMapping.cost).toBe('سعر الشراء');
    expect(parsed.appliedMapping.stock).toBe('الكمية');
    expect(parsed.detectedHeaders.find(h => h.key === 'sansnom1')?.sampleValue).toBe('0550123456');

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      row: 3,
      name: 'حليب ممتاز',
      barcode: '0550123456',
      cost: 120,
      price: 150.5,
      stock: 15,
      status: 'valid',
    });
    expect(parsed.rows[1]).toMatchObject({
      row: 4,
      name: 'منتج خطأ',
      status: 'error',
      error: 'السعر غير صالح',
    });
  });

  it('detects store barcode collisions across wholesaleBarcode, additionalBarcodes, and packTiers via getAllProductBarcodes & renders header samples in mapper', async () => {
    useStore.setState({
      products: [
        {
          id: 1,
          barcode: '6130001001',
          wholesaleBarcode: '6130001002',
          name: 'منتج حالي',
          category: 'عام',
          shopStock: 10,
          warehouseStock: 0,
          minStock: 5,
          buyPrice: 100,
          sellPrice: 120,
          metadata: {
            additionalBarcodes: ['6130001003'],
            packTiers: [{ barcode: '6130001004', label: 'باكي', units: 6 }],
          },
        },
      ],
    });

    const { container } = render(<ImportCenterSettings />);
    const csv = [
      'الوصف,SansNom1,سعر البيع',
      'تكرار جملة,6130001002,150',
      'تكرار إضافي,6130001003,150',
      'تكرار باكي,6130001004,150',
      'صنف جديد,6130001005,150',
    ].join('\n');

    await uploadFile(
      container,
      new File([csv], 'shop_collision.csv', { type: 'text/csv;charset=utf-8;' })
    );

    await waitFor(() => {
      expect(screen.getByText('1 صف صالح')).toBeInTheDocument();
      expect(screen.getAllByText('الباركود موجود مسبقاً في المتجر')).toHaveLength(3);
    });

    fireEvent.click(screen.getByTestId('toggle-column-mapper-btn'));
    expect(screen.getAllByText('SansNom1 (مثال: 6130001002)').length).toBeGreaterThan(0);
  });

  it('caps DOM error list at 100 rows and falls back cleanly on worker messageerror', async () => {
    const mockErrorEntries = Array.from(
      { length: 150 },
      (_, idx) => `السطر ${idx + 2}: خطأ تجريبي`
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/import/products')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () =>
            JSON.stringify({
              imported: 1,
              skipped: 150,
              errors: mockErrorEntries,
            }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => '[]',
      } as unknown as Response;
    });

    const { container } = render(<ImportCenterSettings />);
    await uploadFile(
      container,
      new File(['name,barcode,price\nصنف سريع,6137771,100\n'], 'fast.csv', {
        type: 'text/csv',
      })
    );
    expect(await screen.findByText('صنف سريع')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));
    const truncatedNotice = await screen.findByTestId('import-errors-truncated-notice');
    expect(truncatedNotice.textContent).toContain('150');
    expect(container.querySelectorAll('ul li')).toHaveLength(100);

    // Worker onmessageerror fallback check
    const terminatedSpy = vi.fn();
    const res = await parseImportFileAsync({
      file: new File(['الوصف,SansNom1,سعر البيع\nماء,613111,30\n'], 'w.csv', { type: 'text/csv' }),
      kind: 'csv',
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
      createWorker: () => {
        const fakeWorker = {
          onmessage: null as ((ev: MessageEvent) => void) | null,
          onmessageerror: null as ((ev: MessageEvent) => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          terminate: terminatedSpy,
          postMessage: (_msg: ImportWorkerRequest) => {
            fakeWorker.onmessageerror?.(new MessageEvent('messageerror'));
          },
        };
        return fakeWorker as unknown as Worker;
      },
    });
    expect(terminatedSpy).toHaveBeenCalledTimes(1);
    expect(res.rows[0]?.name).toBe('ماء');
  });
});
