import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React, { Suspense } from 'react';
import { lazyWithRetry } from '../lazyWithRetry';

describe('lazyWithRetry', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    sessionStorage.clear();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        reload: vi.fn(),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('renders successfully on valid import', async () => {
    const DummyComponent: React.FC = () => <div>مكون تجريبي ناجح</div>;
    const LazyComponent = lazyWithRetry(async () => ({ default: DummyComponent }), 'test-success');

    render(
      <Suspense fallback={<div>جاري التحميل...</div>}>
        <LazyComponent />
      </Suspense>
    );

    expect(await screen.findByText('مكون تجريبي ناجح')).toBeTruthy();
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it('triggers reload and unregisters service workers on chunk loading failure', async () => {
    const mockUnregister = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockResolvedValue([{ unregister: mockUnregister }]),
      },
    });

    const mockDelete = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockResolvedValue(['workbox-precache-v2']),
        delete: mockDelete,
      },
    });

    const chunkError = new TypeError(
      'Failed to fetch dynamically imported module: http://127.0.0.1:3000/assets/POS-EQC6i6XE.js'
    );
    const FailingComponent = lazyWithRetry(async () => {
      throw chunkError;
    }, 'test-chunk');

    render(
      <Suspense fallback={<div>جاري التحديث...</div>}>
        <FailingComponent />
      </Suspense>
    );

    // Allow promise handlers to resolve
    await new Promise(r => setTimeout(r, 50));

    expect(window.location.reload).toHaveBeenCalledTimes(1);
    expect(mockUnregister).toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith('workbox-precache-v2');
  });
});
