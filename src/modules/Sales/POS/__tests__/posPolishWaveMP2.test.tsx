import React from 'react';
import { act, render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { useDisplaySettings, saveDisplayConfig } from '../../../../shared/utils/displaySettings';
import POSModule from '../index';
import { printerService } from '../../../../core/hardware/printerService';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
    isMuted: false,
    toggleMute: vi.fn().mockReturnValue(true),
  },
}));

vi.mock('../../../../api/client', () => ({
  getApiBase: vi.fn(() => 'http://localhost:3000'),
  getApiToken: vi.fn(() => 'test-token'),
  getAssetUrl: vi.fn((url: string) => url),
  apiFetch: vi.fn(),
  ProductsAPI: { update: vi.fn() },
  CustomersAPI: { fetchAll: vi.fn().mockResolvedValue([]) },
  CartsAPI: { listSuspended: vi.fn().mockResolvedValue({ carts: [] }) },
  ShiftsAPI: {
    getCurrent: vi.fn().mockResolvedValue({
      shift: {
        id: 'shift-mp2',
        cashier: 'Admin',
        openedAt: '2026-12-23T08:00:00Z',
        openingCash: 500000,
      },
    }),
    openShift: vi.fn().mockResolvedValue({}),
    closeShift: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn(),
  useUnsentCount: vi.fn(() => 0),
  getUnsentCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('../../../../db/database', () => ({
  db: {
    outbox: {
      toArray: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  },
}));

vi.mock('../../../../hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isOnline: true, pendingOps: 0 }),
}));

vi.mock('../../../../hooks/useBarcodeScanner', () => ({
  useBarcodeScanner: vi.fn(),
}));

vi.mock('../../../../shared/components/BarcodeScannerModal', () => ({
  BarcodeScannerModal: () => null,
}));

vi.mock('../../../../core/hardware/printerService', () => ({
  printerService: {
    printReceipt: vi.fn().mockResolvedValue({ success: true }),
    openCashDrawer: vi.fn().mockResolvedValue({ success: true }),
  },
}));

describe('M-P2 POS Shortcuts, Focus Hardening & Display Controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('does NOT trigger checkout when Enter is pressed on a focused button or interactive control', () => {
    const handleConfirmSale = vi.fn();
    const setIsCheckoutOpen = vi.fn();

    renderHook(() =>
      usePOSKeyboardShortcuts({
        cartLogicRef: {
          current: {
            cart: [{ cartItemId: 'ci-1', id: 1, name: 'حليب', price: 100, qty: 1 }],
            paymentMethod: 'cash',
            isReturnMode: false,
          } as never,
        },
        activeCartItemIdRef: { current: 'ci-1' },
        isSubmittingRef: { current: false },
        setIsCheckoutOpen,
        setIsHoldOpen: vi.fn(),
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: { current: handleConfirmSale },
        handleHoldSaleRef: { current: vi.fn() },
      })
    );

    const btn = document.createElement('button');
    document.body.appendChild(btn);
    try {
      btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(handleConfirmSale).not.toHaveBeenCalled();
      expect(setIsCheckoutOpen).not.toHaveBeenCalled();
    } finally {
      document.body.removeChild(btn);
    }
  });

  it('deduplicates useDisplaySettings global zoom listeners and reserves bare F11 for POS cash drawer', () => {
    const h1 = renderHook(() => useDisplaySettings());
    const h2 = renderHook(() => useDisplaySettings());
    const h3 = renderHook(() => useDisplaySettings());

    // Single Ctrl+Plus should step zoom by exactly +0.05 (1.0 -> 1.05), NOT +0.15
    fireEvent.keyDown(window, { key: '+', ctrlKey: true });
    expect(h1.result.current.config.zoomFactor).toBe(1.05);

    // When POS screen is mounted, bare F11 must NOT toggle fullscreen; Ctrl+F11 toggles fullscreen
    const posMarker = document.createElement('div');
    posMarker.setAttribute('data-testid', 'pos-screen');
    document.body.appendChild(posMarker);
    try {
      fireEvent.keyDown(window, { key: 'F11' });
      expect(h1.result.current.config.windowMode).toBe('maximized');

      fireEvent.keyDown(window, { key: 'F11', ctrlKey: true });
      expect(h1.result.current.config.windowMode).toBe('fullscreen');
    } finally {
      document.body.removeChild(posMarker);
      h1.unmount();
      h2.unmount();
      h3.unmount();
    }
  });

  it('wires CommandPalette open-cash-drawer event and toggles PosGiantTotalBanner cleanly via displaySettings', async () => {
    render(<POSModule />);

    await waitFor(() => {
      expect(screen.getByTestId('pos-giant-total-banner')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('cart-total-strip')).not.toBeInTheDocument();

    // CommandPalette open-cash-drawer event invokes printerService.openCashDrawer
    window.dispatchEvent(new CustomEvent('open-cash-drawer'));
    await waitFor(() => {
      expect(printerService.openCashDrawer).toHaveBeenCalledTimes(1);
    });

    // Hiding giant total banner via DisplaySettings restores the internal CartPanel total strip
    act(() => {
      saveDisplayConfig({ showGiantTotalBanner: false });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('pos-giant-total-banner')).not.toBeInTheDocument();
      expect(screen.getByTestId('cart-total-strip')).toBeInTheDocument();
    });
  });
});
