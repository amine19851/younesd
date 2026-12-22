import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBarcodeScanner, SCAN_TRAILING_ENTER_SWALLOW_MS } from '../useBarcodeScanner';

describe('useBarcodeScanner', () => {
  it('should trigger onScan when a barcode is scanned', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner(onScan, true));

    // Simulate key presses
    const keydownEvent1 = new KeyboardEvent('keydown', { key: '1' });
    const keydownEvent2 = new KeyboardEvent('keydown', { key: '2' });
    const keydownEvent3 = new KeyboardEvent('keydown', { key: '3' });
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter' });

    window.dispatchEvent(keydownEvent1);
    window.dispatchEvent(keydownEvent2);
    window.dispatchEvent(keydownEvent3);
    window.dispatchEvent(enterEvent);

    expect(onScan).toHaveBeenCalledWith('123');
  });

  it('should normalize french azerty characters', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner(onScan, true));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '&' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '"' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '(' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(onScan).toHaveBeenCalledWith('135');
  });

  it('swallows trailing CR+LF Enter within 150ms in capture phase so bubble listeners never see it', () => {
    const onScan = vi.fn();
    const bubbleListener = vi.fn();
    window.addEventListener('keydown', bubbleListener);

    let now = 10_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      renderHook(() => useBarcodeScanner(onScan, true));

      for (const ch of ['6', '1', '3', '0', '0', '1']) {
        now += 8;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, cancelable: true }));
      }
      // First Enter (CR) terminates scan
      now += 8;
      const crEnter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      window.dispatchEvent(crEnter);
      expect(onScan).toHaveBeenCalledTimes(1);
      expect(onScan).toHaveBeenCalledWith('613001');
      expect(crEnter.defaultPrevented).toBe(true);

      // Second trailing Enter (LF) 10ms later must be swallowed in capture phase
      bubbleListener.mockClear();
      now += 10;
      const lfEnter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      window.dispatchEvent(lfEnter);
      expect(lfEnter.defaultPrevented).toBe(true);
      expect(bubbleListener).not.toHaveBeenCalled();

      // A genuine cashier Enter after the swallow window passes normally
      now += SCAN_TRAILING_ENTER_SWALLOW_MS + 50;
      const cashierEnter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      window.dispatchEvent(cashierEnter);
      expect(cashierEnter.defaultPrevented).toBe(false);
      expect(bubbleListener).toHaveBeenCalledTimes(1);
    } finally {
      dateSpy.mockRestore();
      window.removeEventListener('keydown', bubbleListener);
    }
  });
});
