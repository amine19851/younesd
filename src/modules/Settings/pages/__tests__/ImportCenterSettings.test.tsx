import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import ImportCenterSettings from '../ImportCenterSettings';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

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
  });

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
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    const [calledUrl, calledInit] = vi.mocked(global.fetch).mock.calls[0]!;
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
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    const [, calledInit] = vi.mocked(global.fetch).mock.calls[0]!;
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
      text: async () => JSON.stringify({ error: 'صيغة الملف غير صالحة' }),
    });

    const confirmBtn = screen.getByText('تأكيد الاستيراد');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('صيغة الملف غير صالحة');
    });
  });

  it('rejects files larger than 5MB, renders customer-specific preview columns, and forwards optional CSV fields', async () => {
    render(<ImportCenterSettings />);

    // 1. Over-sized CSV (> 5MB) should be rejected before parsing
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const hugeFile = new File(['name,price,barcode\nX,10,1'], 'huge.csv', { type: 'text/csv' });
    Object.defineProperty(hugeFile, 'size', { value: 6 * 1024 * 1024 });
    Object.defineProperty(input, 'files', { value: [hugeFile], configurable: true });
    fireEvent.change(input);

    expect(toast.error).toHaveBeenCalledWith('حجم الملف يتجاوز الحد الأقصى المسموح به (5MB)');

    // 2. Switch to customers tab and verify headers + payload shape (no phantom barcode/price UI)
    fireEvent.click(screen.getByText('استيراد الزبائن'));
    const customerCsv = new File(
      ['name,phone,address\nأحمد علي,0555123456,الجزائر'],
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
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    const [calledUrl, calledInit] = vi.mocked(global.fetch).mock.calls[0]!;
    expect(calledUrl).toContain('/api/import/customers');
    expect(JSON.parse(calledInit?.body as string)).toEqual({
      customers: [{ row: 2, name: 'أحمد علي', phone: '0555123456', address: 'الجزائر' }],
    });
  });
});
