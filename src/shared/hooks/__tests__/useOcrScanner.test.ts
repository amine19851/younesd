// ==========================================
// useOcrScanner Hook Tests
// src/shared/hooks/__tests__/useOcrScanner.test.ts
// ==========================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useOcrScanner } from '../useOcrScanner';

vi.mock('../../notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../utils/imageOptimizer', () => ({
  optimizeOcrImage: vi.fn().mockImplementation((source: string) =>
    Promise.resolve({
      dataUrl: source,
      base64Data: 'sampleBase64',
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      sizeBytes: 1024,
      formattedSize: '1.0 ك.ب',
    })
  ),
}));

describe('useOcrScanner Hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('يبدأ بالحالة الأولية idle وبدون أخطاء', () => {
    const { result } = renderHook(() => useOcrScanner());

    expect(result.current.status).toBe('idle');
    expect(result.current.isProcessing).toBe(false);
    expect(result.current.errorMessage).toBeNull();
    expect(result.current.progressText).toBe('');
  });

  it('يدير دورة المسح بنجاح ويستدعي onSuccess', async () => {
    const { result } = renderHook(() => useOcrScanner());

    const mockApiCall = vi.fn().mockResolvedValue({ success: true, data: 'test' });
    const mockOnSuccess = vi.fn();

    let successResult = false;
    await act(async () => {
      successResult = await result.current.processScan(
        'data:image/jpeg;base64,abc',
        mockApiCall,
        mockOnSuccess
      );
    });

    expect(successResult).toBe(true);
    expect(mockApiCall).toHaveBeenCalledWith('sampleBase64', 'image/jpeg');
    expect(mockOnSuccess).toHaveBeenCalledWith({ success: true, data: 'test' });
    expect(result.current.status).toBe('success');
  });

  it('يتعامل مع أخطاء الاستدعاء ويحدث الحالة إلى error', async () => {
    const { result } = renderHook(() => useOcrScanner());

    const mockApiCall = vi.fn().mockRejectedValue(new Error('فشل الاتصال بالخادم'));
    const mockOnSuccess = vi.fn();

    let successResult = true;
    await act(async () => {
      successResult = await result.current.processScan(
        'data:image/jpeg;base64,abc',
        mockApiCall,
        mockOnSuccess
      );
    });

    expect(successResult).toBe(false);
    expect(mockOnSuccess).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toBe('فشل الاتصال بالخادم');
  });

  it('يقوم بتصفير الحالة عند استدعاء reset', async () => {
    const { result } = renderHook(() => useOcrScanner());

    const mockApiCall = vi.fn().mockRejectedValue(new Error('خطأ'));
    await act(async () => {
      await result.current.processScan('sample', mockApiCall, vi.fn());
    });

    expect(result.current.status).toBe('error');

    act(() => {
      result.current.reset();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.errorMessage).toBeNull();
  });

  it('يمرر خيارات التحسين ويلغي الطلب الجاري عبر AbortSignal عند reset', async () => {
    const { optimizeOcrImage } = await import('../../utils/imageOptimizer');
    const { result } = renderHook(() => useOcrScanner());

    let capturedSignal: AbortSignal | undefined;
    const onSuccess = vi.fn();

    let scanPromise!: Promise<boolean>;
    await act(async () => {
      scanPromise = result.current.processScan(
        'data:image/jpeg;base64,abc',
        (_b64, _mime, signal) => {
          capturedSignal = signal;
          return new Promise(resolve => {
            signal?.addEventListener('abort', () => resolve({ success: true, data: 'late' }), {
              once: true,
            });
          });
        },
        onSuccess,
        { preset: 'receipt' }
      );
      await Promise.resolve();
    });

    expect(optimizeOcrImage).toHaveBeenCalledWith('data:image/jpeg;base64,abc', {
      preset: 'receipt',
    });

    act(() => {
      result.current.reset();
    });

    const settled = await scanPromise;
    expect(settled).toBe(false);
    expect(capturedSignal?.aborted).toBe(true);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
