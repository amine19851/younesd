import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import AiSettings from '../AiSettings';
import { useStore } from '../../../../store/useStore';
import { apiFetch } from '../../../../api/client';
import toast from 'react-hot-toast';

import { DEFAULT_SETTINGS } from '../../parseSettings';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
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

describe('AiSettings Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      currentUser: null as never,
      settings: {
        ...DEFAULT_SETTINGS,
        geminiModel: 'gemini-4-hydrogen',
        _secrets: { geminiApiKey_set: true },
      },
      saveSettings: vi.fn().mockResolvedValue({ success: true }),
    });

    vi.mocked(apiFetch).mockImplementation(async (url: string) => {
      if (url === '/api/settings/ai-usage') {
        return { success: true, count: 42, limit: 1500 };
      }
      if (url === '/api/settings/test-gemini') {
        return { success: true, message: 'تم الاتصال بنجاح! النموذج المستخدم: gemini-4-hydrogen' };
      }
      return { success: true };
    });
  });

  const renderComponent = async () => {
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<AiSettings />);
    });
    await waitFor(() => {
      expect(screen.getByText(/42 \/ 1500/i)).toBeInTheDocument();
    });
    return view!;
  };

  it('renders title, key status indicator, and models list', async () => {
    await renderComponent();

    expect(screen.getByText(/محرك الذكاء الاصطناعي والمسح الضوئي/i)).toBeInTheDocument();
    expect(screen.getByText(/المفتاح مثبت ونشط في الخادم/i)).toBeInTheDocument();
    expect(screen.getByText(/Gemini Helium/i)).toBeInTheDocument();
    expect(screen.getByText(/Gemini 4 Hydrogen/i)).toBeInTheDocument();
    expect(screen.getByText(/Gemini 4 Neon/i)).toBeInTheDocument();
    expect(screen.getByText(/Gemini 4 Carbon/i)).toBeInTheDocument();
    expect(screen.getByText(/Gemini 3.5 Flash-Lite/i)).toBeInTheDocument();
  });

  it('allows typing new API key and toggles password visibility', async () => {
    await renderComponent();

    const input = screen.getByTestId('gemini-api-key-input') as HTMLInputElement;
    expect(input.type).toBe('password');

    fireEvent.change(input, { target: { value: 'AIzaSyTestKey12345' } });
    expect(input.value).toBe('AIzaSyTestKey12345');

    const toggleBtn = screen.getByLabelText('إظهار المفتاح');
    fireEvent.click(toggleBtn);
    expect(input.type).toBe('text');

    const hideBtn = screen.getByLabelText('إخفاء المفتاح');
    fireEvent.click(hideBtn);
    expect(input.type).toBe('password');
  });

  it('triggers test connection and shows success banner', async () => {
    await renderComponent();

    const testBtn = screen.getByTestId('test-gemini-btn');
    await act(async () => {
      fireEvent.click(testBtn);
    });

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/settings/test-gemini',
        expect.objectContaining({
          method: 'POST',
        })
      );
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('تم الاتصال بنجاح'));
    });
  });

  it('saves new settings through saveSettings store action', async () => {
    const saveMock = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveMock });

    await renderComponent();

    const input = screen.getByTestId('gemini-api-key-input');
    fireEvent.change(input, { target: { value: 'AIzaSyUpdatedKey' } });

    // Select Gemini 3.5 Flash-Lite
    const liteModelCard = screen.getByText(/Gemini 3.5 Flash-Lite/i);
    fireEvent.click(liteModelCard);

    const submitBtn = screen.getByTestId('save-ai-settings-btn');
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledWith({
        geminiModel: 'gemini-3.5-flash-lite',
        geminiApiKey: 'AIzaSyUpdatedKey',
      });
      expect(toast.success).toHaveBeenCalledWith('تم حفظ إعدادات الذكاء الاصطناعي بنجاح');
    });
  });

  it('clears API key via delete endpoint when confirmed', async () => {
    vi.mocked(apiFetch).mockImplementation(async (url: string) => {
      if (url === '/api/settings/ai-usage') {
        return { success: true, count: 42, limit: 1500 };
      }
      if (url === '/api/settings/secret/geminiApiKey') {
        return { success: true, message: 'deleted' };
      }
      return { success: true };
    });

    await renderComponent();

    const clearBtn = screen.getByTestId('clear-gemini-key-btn');
    fireEvent.click(clearBtn);

    const confirmBtn = await screen.findByTestId('confirm-clear-gemini-key-btn');
    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/settings/secret/geminiApiKey',
        expect.objectContaining({
          method: 'DELETE',
        })
      );
      expect(toast.success).toHaveBeenCalledWith('تم حذف مفتاح الذكاء الاصطناعي بنجاح');
    });
  });

  it('disables edit and clear actions for manager role (read-only)', async () => {
    await act(async () => {
      useStore.setState({
        currentUser: {
          id: 2,
          fullName: 'Manager',
          username: 'mgr',
          role: { name: 'manager', permissions: [] },
        } as never,
      });
    });

    await renderComponent();

    expect(screen.getByTestId('gemini-api-key-input')).toBeDisabled();
    expect(screen.getByTestId('test-gemini-btn')).toBeDisabled();
    expect(screen.getByTestId('save-ai-settings-btn')).toBeDisabled();
    expect(screen.queryByTestId('clear-gemini-key-btn')).not.toBeInTheDocument();
  });

  it('renders and deletes OCR item and supplier aliases', async () => {
    vi.mocked(apiFetch).mockImplementation(async (url: string, opts?: RequestInit) => {
      if (url === '/api/settings/ai-usage') {
        return { success: true, count: 42, limit: 1500 };
      }
      if (url.startsWith('/api/ocr/aliases') && opts?.method === 'DELETE') {
        return { success: true, deletedId: 11 };
      }
      if (url.startsWith('/api/ocr/aliases')) {
        return {
          success: true,
          aliases: [
            {
              id: 11,
              supplier_item_name: 'LAIT CANDIA 1L',
              supplier_id: '',
              internal_product_id: 5,
              product_name: 'حليب كانديا 1 لتر',
            },
          ],
        };
      }
      if (url.startsWith('/api/ocr/supplier-aliases') && opts?.method === 'DELETE') {
        return { success: true, deletedId: 22 };
      }
      if (url.startsWith('/api/ocr/supplier-aliases')) {
        return {
          success: true,
          aliases: [
            {
              id: 22,
              raw_supplier_name: 'SARL CEVITAL',
              internal_supplier_id: '3',
              supplier_name: 'مؤسسة سيفيتال',
            },
          ],
        };
      }
      return { success: true };
    });

    await renderComponent();

    expect(await screen.findByText(/LAIT CANDIA 1L/)).toBeInTheDocument();
    const deleteItemBtn = screen.getByLabelText('حذف البديل LAIT CANDIA 1L');
    await act(async () => {
      fireEvent.click(deleteItemBtn);
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/ocr/aliases/11', { method: 'DELETE' });

    fireEvent.click(screen.getByRole('button', { name: /الموردون/i }));
    expect(await screen.findByText(/SARL CEVITAL/)).toBeInTheDocument();
    const deleteSupBtn = screen.getByLabelText('حذف بديل المورد SARL CEVITAL');
    await act(async () => {
      fireEvent.click(deleteSupBtn);
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/ocr/supplier-aliases/22', { method: 'DELETE' });
  });

  it('saves updated geminiTemperature and geminiPrompt when modified', async () => {
    const saveMock = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveMock });

    await renderComponent();

    fireEvent.change(screen.getByTestId('gemini-temperature-slider'), {
      target: { value: '0.6' },
    });
    fireEvent.change(screen.getByTestId('gemini-prompt-textarea'), {
      target: { value: 'اختصر التحليل في نقاط عملية' },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('save-ai-settings-btn'));
    });

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledWith({
        geminiModel: 'gemini-4-hydrogen',
        geminiTemperature: 0.6,
        geminiPrompt: 'اختصر التحليل في نقاط عملية',
      });
    });
  });

  it('shows .env badge and hides DB clear button when key is configured only via environment', async () => {
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        geminiModel: 'gemini-helium',
        _secrets: { geminiApiKey_set: false, geminiApiKey_env_set: true },
      },
    });

    await renderComponent();

    expect(screen.getByText(/المفتاح نشط من بيئة الخادم \(\.env\)/i)).toBeInTheDocument();
    expect(screen.queryByTestId('clear-gemini-key-btn')).not.toBeInTheDocument();
  });
});
