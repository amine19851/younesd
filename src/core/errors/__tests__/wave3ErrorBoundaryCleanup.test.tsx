import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { ErrorBoundary } from '../ErrorBoundary';

function ChunkBoom({ msg }: { msg: string }) {
  throw new Error(msg);
  return null;
}

describe('Wave 3: ErrorBoundary SW & Cache cleanup ordering', () => {
  const originalReload = window.location.reload;
  const originalCaches = window.caches;
  const originalSw = navigator.serviceWorker;

  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: originalReload },
    });
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: originalCaches,
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: originalSw,
    });
  });

  it('awaits all serviceWorker unregister and cache deletion tasks BEFORE invoking window.location.reload()', async () => {
    let resolveUnregister!: (val: boolean) => void;
    let resolveCacheDelete!: (val: boolean) => void;
    const unregisterPromise = new Promise<boolean>(r => {
      resolveUnregister = r;
    });
    const cacheDeletePromise = new Promise<boolean>(r => {
      resolveCacheDelete = r;
    });

    const unregisterSpy = vi.fn().mockReturnValue(unregisterPromise);
    const cacheDeleteSpy = vi.fn().mockReturnValue(cacheDeletePromise);
    const reloadSpy = vi.fn();

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadSpy },
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockResolvedValue([{ unregister: unregisterSpy }]),
      },
    });
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockResolvedValue(['superpos-shell-v1']),
        delete: cacheDeleteSpy,
      },
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { getByText } = render(
        <ErrorBoundary>
          <ChunkBoom msg="Failed to fetch dynamically imported module /assets/pos-chunk.js" />
        </ErrorBoundary>
      );

      // Flush initial microtasks so getRegistrations() and caches.keys() resolve to pending tasks
      await new Promise(r => setTimeout(r, 0));

      expect(unregisterSpy).toHaveBeenCalledTimes(1);
      expect(cacheDeleteSpy).toHaveBeenCalledWith('superpos-shell-v1');
      expect(reloadSpy).not.toHaveBeenCalled();

      // Finish SW unregister, cache delete still pending -> must still wait
      resolveUnregister(true);
      await new Promise(r => setTimeout(r, 0));
      expect(reloadSpy).not.toHaveBeenCalled();

      // Finish cache delete -> reload executes cleanly afterwards
      resolveCacheDelete(true);
      await new Promise(r => setTimeout(r, 0));
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      // Retry button must follow the exact same ordered cleanup path
      reloadSpy.mockClear();
      unregisterSpy.mockResolvedValueOnce(true);
      cacheDeleteSpy.mockResolvedValueOnce(true);

      fireEvent.click(getByText('تحديث وإعادة تحميل التطبيق'));
      await new Promise(r => setTimeout(r, 0));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
