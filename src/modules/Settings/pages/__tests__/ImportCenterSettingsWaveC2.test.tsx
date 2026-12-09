import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import * as XLSX from '@e965/xlsx';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { parseImportPayload, type ImportWorkerRequest } from '../../utils/importFileParser';
import { parseImportFileAsync } from '../../utils/importParserClient';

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

function toXlsxArrayBuffer(wb: XLSX.WorkBook): ArrayBuffer {
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as number[] | Uint8Array;
  const uint8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const copy = new Uint8Array(uint8.byteLength);
  copy.set(uint8);
  return copy.buffer;
}

function buildMultiSheetWorkbookBuffer(): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const sheet1 = XLSX.utils.aoa_to_sheet([
    ['name', 'barcode', 'price', 'cost', 'stock'],
    ['أرز بسمتي', '6130001001', 280, 220, 15],
  ]);
  const sheet2 = XLSX.utils.aoa_to_sheet([
    ['name', 'barcode', 'price', 'cost', 'stock'],
    ['عصير برتقال', '6130002001', 120, 90, 24],
    ['مياه معدنية', '6130002002', 40, 25, 40],
  ]);
  const emptySheet = XLSX.utils.aoa_to_sheet([]);

  XLSX.utils.book_append_sheet(wb, sheet1, 'مواد عامة');
  XLSX.utils.book_append_sheet(wb, sheet2, 'مشروبات');
  XLSX.utils.book_append_sheet(wb, emptySheet, 'ورقة فارغة');

  return toXlsxArrayBuffer(wb);
}

function makeArrayBufferFile(buffer: ArrayBuffer, filename: string, mimeType: string): File {
  const file = new File([buffer], filename, { type: mimeType });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => buffer.slice(0),
      configurable: true,
    });
  }
  return file;
}

describe('ImportCenterSettings - Wave C2 Performance, Worker, Multi-Sheet & Preview Pagination', () => {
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

  it('single-pass Excel extractor preserves long integer barcodes formatted in scientific notation (IMP-08)', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['name', 'barcode', 'price', 'stock'],
      ['سلعة باركود طويل', 'placeholder', 150, 10],
    ]);
    // Inject General-formatted >11 digit numeric cell matching Excel scientific display
    ws['B2'] = { t: 'n', v: 6130001234567, w: '6.13E+12' } as XLSX.CellObject;
    XLSX.utils.book_append_sheet(wb, ws, 'المنتجات');
    const buffer = toXlsxArrayBuffer(wb);

    const parsed = parseImportPayload({
      kind: 'excel',
      buffer,
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
    });

    expect(parsed.sheetNames).toEqual(['المنتجات']);
    expect(parsed.selectedSheet).toBe('المنتجات');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.barcode).toBe('6130001234567');
    expect(parsed.rows[0]?.status).toBe('valid');
  });

  it('discovers multiple Excel sheets, switches active sheet with fresh batchId, and handles empty sheets gracefully', async () => {
    const { container } = render(<ImportCenterSettings />);
    const buffer = buildMultiSheetWorkbookBuffer();
    const xlsxFile = makeArrayBufferFile(
      buffer,
      'multi_sheets.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();
    fireEvent.change(fileInput!, { target: { files: [xlsxFile] } });

    expect(await screen.findByText('أرز بسمتي')).toBeInTheDocument();
    const sheetSelect = screen.getByTestId('import-sheet-select') as HTMLSelectElement;
    expect(sheetSelect).toBeInTheDocument();
    expect(sheetSelect.value).toBe('مواد عامة');
    expect(Array.from(sheetSelect.options).map(o => o.value)).toEqual([
      'مواد عامة',
      'مشروبات',
      'ورقة فارغة',
    ]);

    fireEvent.change(sheetSelect, { target: { value: 'مشروبات' } });
    expect(await screen.findByText('عصير برتقال')).toBeInTheDocument();
    expect(screen.getByText('مياه معدنية')).toBeInTheDocument();
    expect(screen.queryByText('أرز بسمتي')).not.toBeInTheDocument();
    expect(screen.getByText('2 صف صالح')).toBeInTheDocument();

    fireEvent.change(sheetSelect, { target: { value: 'ورقة فارغة' } });
    expect(await screen.findByText('الصفحة المحددة لا تحتوي على صفوف بيانات.')).toBeInTheDocument();
    expect(screen.getByTestId('import-sheet-select')).toBeInTheDocument();
  });

  it('paginates preview table (default 50), supports page-size/error filters, and submits all valid rows across pages', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 120, skipped: 0, errors: [] });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    const lines = ['name,barcode,price,cost,stock'];
    for (let i = 1; i <= 120; i++) {
      lines.push(`منتج ${i},7000${String(i).padStart(4, '0')},100,80,5`);
    }
    for (let e = 1; e <= 5; e++) {
      lines.push(`صنف معطوب ${e},,100,80,5`);
    }
    const csvFile = new File([lines.join('\n')], 'paginated_125.csv', {
      type: 'text/csv;charset=utf-8;',
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
    fireEvent.change(fileInput!, { target: { files: [csvFile] } });

    expect(await screen.findByText('120 صف صالح')).toBeInTheDocument();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(screen.getByText('عرض 1 - 50 من أصل 125 صف')).toBeInTheDocument();
    expect(screen.getByText('صفحة 1 من 3')).toBeInTheDocument();

    // Navigate to page 2
    fireEvent.click(screen.getByTestId('preview-next-page-btn'));
    expect(screen.getByText('عرض 51 - 100 من أصل 125 صف')).toBeInTheDocument();
    expect(screen.getByText('صفحة 2 من 3')).toBeInTheDocument();

    // Change page size to 100 -> resets to page 1 cleanly
    fireEvent.change(screen.getByTestId('preview-page-size-select'), { target: { value: '100' } });
    expect(container.querySelectorAll('tbody tr')).toHaveLength(100);
    expect(screen.getByText('صفحة 1 من 2')).toBeInTheDocument();

    // Filter to errors only -> shows only the 5 broken rows
    fireEvent.click(screen.getByTestId('preview-filter-errors-btn'));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(screen.getAllByText('الباركود مفقود')).toHaveLength(5);

    // Confirm import -> MUST send all 120 valid rows across all pages regardless of current filter/page
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 120 بنجاح! تم تخطي 0');
    });

    const importCall = fetchSpy.mock.calls.find(c => String(c[0]).includes('/api/import/products'));
    expect(importCall).toBeDefined();
    const payloadBody = JSON.parse(String((importCall![1] as RequestInit).body));
    expect(payloadBody.products).toHaveLength(120);
  }, 20000);

  it('executes Web Worker transport with ArrayBuffer transfer and falls back synchronously on Worker error', async () => {
    const buffer = buildMultiSheetWorkbookBuffer();
    const file = makeArrayBufferFile(
      buffer,
      'worker_test.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const terminateSpy = vi.fn();
    let transferredBuffers: Transferable[] | undefined;

    const happyResult = await parseImportFileAsync({
      file,
      kind: 'excel',
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
      createWorker: () => {
        const fakeWorker = {
          onmessage: null as ((ev: MessageEvent) => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          terminate: terminateSpy,
          postMessage(msg: ImportWorkerRequest, transfer?: Transferable[]) {
            transferredBuffers = transfer;
            const parsed = parseImportPayload(msg.payload);
            fakeWorker.onmessage?.({
              data: { id: msg.id, ok: true, result: parsed },
            } as MessageEvent);
          },
        };
        return fakeWorker as unknown as Worker;
      },
    });

    expect(transferredBuffers).toHaveLength(1);
    expect(terminateSpy).toHaveBeenCalledTimes(1);
    expect(happyResult.sheetNames).toEqual(['مواد عامة', 'مشروبات', 'ورقة فارغة']);
    expect(happyResult.rows).toHaveLength(1);

    // Transport error falls back cleanly to synchronous parseImportPayload
    const fallbackResult = await parseImportFileAsync({
      file,
      kind: 'excel',
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
      createWorker: () => {
        const brokenWorker = {
          onmessage: null as ((ev: MessageEvent) => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          terminate: vi.fn(),
          postMessage() {
            brokenWorker.onerror?.(new Event('error'));
          },
        };
        return brokenWorker as unknown as Worker;
      },
    });

    expect(fallbackResult.sheetNames).toEqual(['مواد عامة', 'مشروبات', 'ورقة فارغة']);
    expect(fallbackResult.rows[0]?.name).toBe('أرز بسمتي');

    // Domain validation error from Worker surfaces directly
    await expect(
      parseImportFileAsync({
        file,
        kind: 'excel',
        activeTab: 'products',
        existingBarcodes: [],
        existingPhones: [],
        createWorker: () => {
          const domainErrWorker = {
            onmessage: null as ((ev: MessageEvent) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
            terminate: vi.fn(),
            postMessage(msg: ImportWorkerRequest) {
              domainErrWorker.onmessage?.({
                data: {
                  id: msg.id,
                  ok: false,
                  error: 'ملف Excel فارغ ولا يحتوي على أي صفحة بيانات',
                },
              } as MessageEvent);
            },
          };
          return domainErrWorker as unknown as Worker;
        },
      })
    ).rejects.toThrow('ملف Excel فارغ ولا يحتوي على أي صفحة بيانات');
  });
});
