import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';
import { useStore } from '../../../../store/useStore';
import { serializeImportXlsxTemplateBytes } from '../../utils/importXlsxTemplate';
import { parseImportPayload } from '../../utils/importFileParser';

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

function createJsonResponse(payload: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => payload,
  } as Response;
}

async function uploadCsvContent(
  container: HTMLElement,
  csvContent: string,
  filename = 'wavec4_test.csv'
) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([csvContent], filename, { type: 'text/csv;charset=utf-8' });
  Object.defineProperty(file, 'text', {
    value: async () => csvContent,
    configurable: true,
  });
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsText(blob);
  });
}

describe('ImportCenterSettings Wave C4 (Multi-Barcode, Negative Zeroing, Auto-Kilo & Inline Fix)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useStore.setState({
      products: [],
      customers: [],
      currentUser: null,
      settings: { importRoundTo5: true } as never,
    });
  });

  it('merges identical-price multi-barcode rows opt-in, keeps distinct prices separate, parses delimited additionalBarcodes column, and submits additionalBarcodes', async () => {
    const calledUrls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 4, skipped: 0, zeroCostCount: 0 });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,additionalBarcodes,cost,price,stock,warehouseStock,category,unitType',
        'صابون دوف,613001001,,120,180,10,5,عناية,piece',
        'صابون دوف,613001002,,120,180,10,5,عناية,piece',
        'صابون دوف,613001001,,120,180,10,5,عناية,piece',
        'عصير رويبا,613003001,,80,100,12,0,مشروبات,piece',
        'عصير رويبا,613003002,,200,250,12,0,مشروبات,piece',
        'ماء معدني,613002000,"613002001,613002002",20,30,24,0,مشروبات,piece',
      ].join('\n')
    );

    expect(await screen.findByTestId('multi-barcode-detected-hint')).toHaveTextContent(
      'رُصدت 1 مجموعات متطابقة السعر والكمية'
    );
    expect(screen.getByTestId('additional-barcodes-badge-7')).toHaveTextContent('+2 باركود إضافي');

    fireEvent.click(screen.getByTestId('merge-multi-barcode-checkbox'));

    expect(await screen.findByTestId('multi-barcode-merged-summary')).toHaveTextContent(
      'تم دمج 1 مجموعة (+1 باركود إضافي، وإزالة 1 تكرار حرفي)'
    );
    expect(screen.getByTestId('additional-barcodes-badge-2')).toHaveTextContent('+1 باركود إضافي');

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 4 بنجاح! تم تخطي 0');
    });

    const importCallIdx = calledUrls.findIndex(u => u.includes('/api/import/products'));
    expect(importCallIdx).toBeGreaterThanOrEqual(0);
    const body = JSON.parse(String((fetchSpy.mock.calls[importCallIdx]?.[1] as RequestInit).body));
    expect(body.importMeta?.mergedMultiBarcodeGroups).toBe(1);
    expect(body.products).toHaveLength(4);
    expect(body.products[0]).toMatchObject({
      name: 'صابون دوف',
      barcode: '613001001',
      additionalBarcodes: ['613001002'],
    });
    expect(body.products[1].additionalBarcodes).toBeUndefined();
    expect(body.products[2].additionalBarcodes).toBeUndefined();
    expect(body.products[3]).toMatchObject({
      name: 'ماء معدني',
      barcode: '613002000',
      additionalBarcodes: ['613002001', '613002002'],
    });
  });

  it('exports negative-stock audit CSV and opts in to zeroing negative quantities with audit count', async () => {
    let capturedCsvBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      capturedCsvBlob = obj as Blob;
      return 'blob:negative-report';
    });
    URL.revokeObjectURL = vi.fn();

    const calledUrls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 2, skipped: 0, zeroCostCount: 0 });
        }
        return createJsonResponse([]);
      });

    try {
      const { container } = render(<ImportCenterSettings />);

      await uploadCsvContent(
        container,
        [
          'name,barcode,price,cost,stock,warehouseStock',
          'حليب سالب,613004001,120,90,-4,-2',
          'قهوة عادية,613004002,300,240,10,0',
        ].join('\n')
      );

      expect(await screen.findByText('حليب سالب')).toBeInTheDocument();
      const negReportBtn = screen.getByTestId('download-negative-stock-csv-btn');
      fireEvent.click(negReportBtn);

      await waitFor(() => {
        expect(capturedCsvBlob).not.toBeNull();
      });
      const csvText = await readBlobText(capturedCsvBlob!);
      expect(csvText).toContain('حليب سالب');
      expect(csvText).toContain('-4');
      expect(csvText).toContain('-2');

      fireEvent.click(screen.getByTestId('zero-negative-stock-checkbox'));

      expect(await screen.findByText('2 صف صالح')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith('تم استيراد 2 بنجاح! تم تخطي 0');
      });

      const importCallIdx = calledUrls.findIndex(u => u.includes('/api/import/products'));
      const body = JSON.parse(
        String((fetchSpy.mock.calls[importCallIdx]?.[1] as RequestInit).body)
      );
      expect(body.importMeta?.negativeZeroedCount).toBe(1);
      expect(body.products[0]).toMatchObject({
        name: 'حليب سالب',
        stock: 0,
        warehouseStock: 0,
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('auto-detects fractional stock as kilo without misclassifying integer-stock "KG" product names, warns on <5 DA prices, and strips control chars', async () => {
    const calledUrls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 2, skipped: 0, zeroCostCount: 0 });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,price,cost,stock,warehouseStock,unitType',
        '"زيت\u001a سائب",613005001,3,2,2.5,0,piece',
        'MILK 1KG,613005002,100,80,5,0,piece',
      ].join('\n')
    );

    expect(
      await screen.findByText('كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('auto-kilo-fractional-checkbox'));

    expect(await screen.findByText('2 صف صالح')).toBeInTheDocument();
    expect(screen.getByTestId('small-price-roundto5-warning')).toHaveTextContent(
      'تنبيه تسعير (< 5 د.ج): يوجد 1 منتجات'
    );

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 2 بنجاح! تم تخطي 0');
    });

    const importCallIdx = calledUrls.findIndex(u => u.includes('/api/import/products'));
    const body = JSON.parse(String((fetchSpy.mock.calls[importCallIdx]?.[1] as RequestInit).body));
    expect(body.products[0]).toMatchObject({
      name: 'زيت سائب',
      unitType: 'kilo',
      isScale: true,
    });
    expect(body.products[1]).toMatchObject({
      name: 'MILK 1KG',
      unitType: 'piece',
    });
    expect(body.products[1].isScale).toBeUndefined();
  });

  it('supports inline row editing (ECLAIRS BOMBO cost>price recovery) and generates 8-digit non-scale internal barcodes', async () => {
    const calledUrls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api/import/products')) {
          return createJsonResponse({ success: true, imported: 2, skipped: 0, zeroCostCount: 0 });
        }
        return createJsonResponse([]);
      });

    const { container } = render(<ImportCenterSettings />);

    await uploadCsvContent(
      container,
      [
        'name,barcode,price,cost,stock',
        'منتج بلا باركود,,100,70,5',
        'ECLAIRS BOMBO,613006002,20,50,10',
      ].join('\n')
    );

    expect(await screen.findByText('الباركود مفقود')).toBeInTheDocument();
    expect(screen.getByText('سعر البيع أقل من سعر التكلفة')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('generate-barcode-btn-2'));
    await waitFor(() => {
      expect(screen.queryByText('الباركود مفقود')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('edit-preview-row-btn-3'));
    fireEvent.change(screen.getByTestId('inline-edit-price-3'), { target: { value: '70' } });
    fireEvent.click(screen.getByTestId('save-preview-row-btn-3'));

    expect(await screen.findByText('2 صف صالح')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستيراد' }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 2 بنجاح! تم تخطي 0');
    });

    const importCallIdx = calledUrls.findIndex(u => u.includes('/api/import/products'));
    const body = JSON.parse(String((fetchSpy.mock.calls[importCallIdx]?.[1] as RequestInit).body));
    const genBarcode = String(body.products[0].barcode);
    expect(genBarcode).toMatch(/^\d{8}$/);
    expect(genBarcode).not.toMatch(/^2[0-9]\d{11}$/);
    expect(body.products[1]).toMatchObject({
      name: 'ECLAIRS BOMBO',
      price: 70,
      cost: 50,
    });
  });

  it('round-trips additionalBarcodes column through the official XLSX template without losing leading digits', () => {
    const bytes = serializeImportXlsxTemplateBytes('products');
    const parsed = parseImportPayload({
      kind: 'excel',
      buffer: bytes.buffer,
      activeTab: 'products',
      existingBarcodes: [],
      existingPhones: [],
    });

    expect(parsed.appliedMapping.additionalBarcodes).toBe('باركودات إضافية');
    expect(parsed.rows.length).toBeGreaterThanOrEqual(3);
    expect(parsed.rows[0]?.additionalBarcodes).toEqual(['6130001001-ALT']);
  });
});
