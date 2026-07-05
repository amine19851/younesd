import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useReport } from '../useReport';
import { AppError } from '../../api/client';

describe('useReport', () => {
  it('handles successful fetch', async () => {
    const mockData = { test: 1 };
    const fetcher = vi.fn().mockResolvedValue(mockData);

    const { result } = renderHook(() =>
      useReport(fetcher, { from: '2023-01-01', to: '2023-01-31' })
    );

    // Initially loading
    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeNull();

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.data).toEqual(mockData);
    expect(result.current.error).toBeNull();
  });

  it('handles AppError properly', async () => {
    const fetcher = vi.fn().mockRejectedValue(new AppError('Custom Error', 400));

    const { result } = renderHook(() =>
      useReport(fetcher, { from: '2023-01-01', to: '2023-01-31' })
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.error).toBe('Custom Error');
    expect(result.current.data).toBeNull();
  });
});
