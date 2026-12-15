import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';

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

describe('ImportCenterSettings (AF-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    if (!window.URL.createObjectURL) {
      window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    } else {
      vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    }
    if (!window.URL.revokeObjectURL) {
      window.URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});
    }
  });

  // The page refreshes the local store right after a successful import
  // (ProductsAPI.getAll / CustomersAPI.getAll), so a bare "fetch was called once"
  // races with that second, legitimate request. Assert on the import call itself.
  const importCalls = () =>
    vi.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes('/api/import/'));

  const uploadSampleProductsCsv = async () => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeDefined();

    const file = new File(['name,price,barcode\nTest Product,100,12345'], 'products.csv', {
      type: 'text/csv',
    });

    Object.defineProperty(input, 'files', {
      value: [file],
    });

    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText('Test Product')).toBeDefined();
    });
  };

  it('imports via apiFetch with credentials=include and NEVER sends "Bearer null"', async () => {
    render(<ImportCenterSettings />);
    await uploadSampleProductsCsv();

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ imported: 1, skipped: 0, errors: [] }),
    });

    const confirmBtn = screen.getByText('تأكيد الاستيراد');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(importCalls()).toHaveLength(1);
    });

    const [calledUrl, calledInit] = importCalls()[0]!;
    expect(calledUrl).toContain('/api/import/products');
    expect(calledInit?.method).toBe('POST');
    expect(calledInit?.credentials).toBe('include');

    const headers = calledInit?.headers as Record<string, string>;
    expect(headers).toBeDefined();
    // AF-01: Must NEVER contain the literal string "Bearer null"
    expect(headers['Authorization']).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain('Bearer null');

    expect(toast.success).toHaveBeenCalledWith('تم استيراد 1 بنجاح! تم تخطي 0');
  });

  it('includes valid Bearer token when younes_api_token is set in localStorage', async () => {
    localStorage.setItem('younes_api_token', 'token-abc-123');

    render(<ImportCenterSettings />);
    await uploadSampleProductsCsv();

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ imported: 1, skipped: 0, errors: [] }),
    });

    const confirmBtn = screen.getByText('تأكيد الاستيراد');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(importCalls()).toHaveLength(1);
    });

    const [, calledInit] = importCalls()[0]!;
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer token-abc-123');
  });

  it('handles server errors and surfaces error message via toast.error', async () => {
    render(<ImportCenterSettings />);
    await uploadSampleProductsCsv();

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ error: 'الملف يحتوي على حقول مكررة' }),
    });

    const confirmBtn = screen.getByText('تأكيد الاستيراد');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('الملف يحتوي على حقول مكررة');
    });
  });

  it('rejects files larger than 10MB, renders customer-specific preview columns, and forwards optional CSV fields', async () => {
    render(<ImportCenterSettings />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const oversizedFile = new File(['x'.repeat(100)], 'huge.csv', { type: 'text/csv' });
    Object.defineProperty(oversizedFile, 'size', {
      value: 11 * 1024 * 1024,
      configurable: true,
    });
    Object.defineProperty(input, 'files', {
      value: [oversizedFile],
      configurable: true,
    });
    fireEvent.change(input);

    expect(toast.error).toHaveBeenCalledWith('حجم الملف يتجاوز الحد الأقصى المسموح به (10MB)');
    expect(screen.queryByText('معاينة البيانات (Dry-Run)')).toBeNull();

    // Switch to customers tab
    const customersTabBtn = screen.getByRole('button', { name: /استيراد الزبائن/i });
    fireEvent.click(customersTabBtn);

    const customerCsv = new File(
      ['الاسم,رقم الهاتف,العنوان\nأحمد علي,0555123456,الجزائر'],
      'customers.csv',
      { type: 'text/csv' }
    );
    const inputAfterSwitch = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(inputAfterSwitch, 'files', {
      value: [customerCsv],
      configurable: true,
    });
    fireEvent.change(inputAfterSwitch);

    await waitFor(() => {
      expect(screen.getByText('أحمد علي')).toBeDefined();
    });
    expect(screen.getByText('رقم الهاتف')).toBeDefined();
    expect(screen.getByText('العنوان')).toBeDefined();
    expect(screen.queryByText('الباركود')).toBeNull();

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ imported: 1, skipped: 0, errors: [] }),
    });

    fireEvent.click(screen.getByText('تأكيد الاستيراد'));

    await waitFor(() => {
      expect(importCalls()).toHaveLength(1);
    });
    const [calledUrl, calledInit] = importCalls()[0]!;
    expect(calledUrl).toContain('/api/import/customers');
    expect(JSON.parse(calledInit?.body as string)).toEqual({
      customers: [{ row: 2, name: 'أحمد علي', phone: '0555123456', address: 'الجزائر' }],
      importBatchId: expect.stringMatching(/^IMP-/),
      importMeta: expect.objectContaining({
        fileName: 'customers.csv',
        totalRows: 1,
      }),
    });
    expect((calledInit?.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^IMP-.*:chunk:0$/
    );
  });

  it('chunks large imports (> 500 rows) sequentially with a shared importBatchId and resumes idempotently after partial failure', async () => {
    render(<ImportCenterSettings />);

    // Build 1050 customer rows -> expects 3 chunks (500, 500, 50)
    const rows = Array.from({ length: 1050 }, (_, idx) => `زبون ${idx + 1},`);
    const largeCsv = new File([`الاسم,رقم الهاتف\n${rows.join('\n')}`], 'large_customers.csv', {
      type: 'text/csv',
    });

    fireEvent.click(screen.getByRole('button', { name: /استيراد الزبائن/i }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [largeCsv], configurable: true });
    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText('1050 صف صالح')).toBeInTheDocument();
    });

    const chunkCalls: Array<{ count: number; importBatchId: string; idemKey: string }> = [];
    global.fetch = vi.fn().mockImplementation(async (url, init) => {
      if (!String(url).includes('/api/import/')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify([]),
        };
      }
      const parsed = JSON.parse(String(init?.body || '{}'));
      const headers = (init?.headers || {}) as Record<string, string>;
      chunkCalls.push({
        count: parsed.customers.length,
        importBatchId: parsed.importBatchId,
        idemKey: headers['Idempotency-Key'] || '',
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({ imported: parsed.customers.length, skipped: 0, errors: [] }),
      };
    });

    fireEvent.click(screen.getByText('تأكيد الاستيراد'));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 1050 بنجاح! تم تخطي 0');
    });

    // 3 POST chunks (+ optional store refresh calls if any)
    expect(chunkCalls).toHaveLength(3);
    expect(chunkCalls.map(c => c.count)).toEqual([500, 500, 50]);
    const sharedBatchId = chunkCalls[0]!.importBatchId;
    expect(sharedBatchId).toMatch(/^IMP-/);
    expect(chunkCalls.every(c => c.importBatchId === sharedBatchId)).toBe(true);
    expect(chunkCalls.map(c => c.idemKey)).toEqual([
      `${sharedBatchId}:chunk:0`,
      `${sharedBatchId}:chunk:1`,
      `${sharedBatchId}:chunk:2`,
    ]);

    // Second scenario: 600 products fails on chunk 1, then retry reuses exact same batchId & keys
    fireEvent.click(screen.getByRole('button', { name: /استيراد المنتجات/i }));
    const prodRows = Array.from(
      { length: 600 },
      (_, idx) => `منتج ${idx + 1},B-${100000 + idx},120`
    );
    const prodCsv = new File([`الاسم,الباركود,السعر\n${prodRows.join('\n')}`], 'prods600.csv', {
      type: 'text/csv',
    });
    const prodInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(prodInput, 'files', { value: [prodCsv], configurable: true });
    fireEvent.change(prodInput);

    await waitFor(() => {
      expect(screen.getByText('600 صف صالح')).toBeInTheDocument();
    });

    let callNum = 0;
    const retryMeta: Array<{ batchId: string; idemKey: string }> = [];
    global.fetch = vi.fn().mockImplementation(async (url, init) => {
      if (String(url).includes('/api/products') && !String(url).includes('/api/import/')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify([]),
        };
      }
      callNum++;
      const parsed = JSON.parse(String(init?.body || '{}'));
      const headers = (init?.headers || {}) as Record<string, string>;
      retryMeta.push({
        batchId: parsed.importBatchId,
        idemKey: headers['Idempotency-Key'] || '',
      });
      if (callNum === 2) {
        return {
          ok: false,
          status: 500,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify({ error: 'انقطاع مؤقت' }),
        };
      }
      if (callNum === 3) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () =>
            JSON.stringify({
              duplicate: true,
              imported: 0,
              previousImported: 500,
              skipped: 0,
              errors: [],
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({ imported: parsed.products.length, skipped: 0, errors: [] }),
      };
    });

    fireEvent.click(screen.getByText('تأكيد الاستيراد'));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('توقف الاستيراد عند الدفعة 2 من 2')
      );
    });

    // Retry without re-uploading file -> MUST preserve batchId and replay chunk 0 then commit chunk 1
    fireEvent.click(screen.getByText('تأكيد الاستيراد'));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم استيراد 600 بنجاح! تم تخطي 0');
    });

    expect(retryMeta).toHaveLength(4);
    expect(retryMeta[2]).toEqual(retryMeta[0]);
    expect(retryMeta[3]).toEqual(retryMeta[1]);
  }, 25000);

  it('triggers download when download template button is clicked', () => {
    render(<ImportCenterSettings />);

    const downloadBtn = screen.getByTestId('download-products-template-btn');
    expect(downloadBtn).toBeInTheDocument();

    fireEvent.click(downloadBtn);

    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('تم تنزيل نموذج المنتجات بنجاح');
  });
});
