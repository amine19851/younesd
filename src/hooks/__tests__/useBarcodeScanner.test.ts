import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBarcodeScanner } from '../useBarcodeScanner';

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
});
