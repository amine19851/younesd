import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useReturn } from '../useReturn';
import { DocumentsAPI, ReturnsAPI } from '../../../../api/client';

vi.mock('../../../../api/client', () => ({
  DocumentsAPI: {
    getById: vi.fn(),
    getAll: vi.fn().mockResolvedValue([]),
  },
  ReturnsAPI: {
    submitReturn: vi.fn(),
  },
}));

describe('useReturn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads sale successfully and calculates quantities', async () => {
    vi.mocked(DocumentsAPI.getById).mockResolvedValue({
      id: 'doc-1',
      details: {
        cart: [
          { id: '1', name: 'Product 1', qty: 5 },
          { id: '2', name: 'Product 2', qty: 2 },
        ],
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    vi.mocked(DocumentsAPI.getAll).mockResolvedValue([
      {
        id: 'ret-1',
        type: 'return',
        details: {
          originalDocId: 'doc-1',
          items: [{ productId: '1', returnQty: 2 }],
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);

    const { result } = renderHook(() => useReturn());

    act(() => {
      result.current.setDocId('doc-1');
    });

    await act(async () => {
      await result.current.loadSale();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.lines).toHaveLength(2);
    expect(result.current.lines[0]!.remaining).toBe(3); // 5 - 2
    expect(result.current.lines[1]!.remaining).toBe(2); // 2 - 0
  });

  it('handles load error', async () => {
    vi.mocked(DocumentsAPI.getById).mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() => useReturn());

    act(() => {
      result.current.setDocId('doc-error');
    });

    await act(async () => {
      await result.current.loadSale();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Network error');
  });

  it('submits return successfully', async () => {
    vi.mocked(DocumentsAPI.getById).mockResolvedValue({
      id: 'doc-1',
      details: { cart: [{ id: '1', name: 'P1', qty: 5 }] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.mocked(ReturnsAPI.submitReturn).mockResolvedValue({ products: [] } as any);

    const { result } = renderHook(() => useReturn());

    act(() => {
      result.current.setDocId('doc-1');
    });

    await act(async () => {
      await result.current.loadSale();
    });

    act(() => {
      result.current.setQty(1, 2);
    });

    expect(result.current.canSubmit).toBe(true);

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.status).toBe('done');
    expect(result.current.result).toEqual({ products: [] });
  });

  it('prevents double submission using synchronous isSubmittingRef', async () => {
    vi.mocked(DocumentsAPI.getById).mockResolvedValue({
      id: 'doc-1',
      details: { cart: [{ id: 1, name: 'P1', qty: 5 }] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    let resolveSubmit: () => void = () => {};
    vi.mocked(ReturnsAPI.submitReturn).mockImplementation(
      () =>
        new Promise(res => {
          resolveSubmit = () => res({ products: [] } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
        })
    );

    const { result } = renderHook(() => useReturn());

    act(() => {
      result.current.setDocId('doc-1');
    });

    await act(async () => {
      await result.current.loadSale();
    });

    act(() => {
      result.current.setQty(1, 2);
    });

    expect(result.current.canSubmit).toBe(true);

    // Call submit twice concurrently
    let p1: Promise<void> | undefined;
    let p2: Promise<void> | undefined;
    act(() => {
      p1 = result.current.submit();
      p2 = result.current.submit();
    });

    expect(ReturnsAPI.submitReturn).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSubmit();
      await Promise.all([p1, p2]);
    });

    expect(ReturnsAPI.submitReturn).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('done');
  });
});
