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

  it('decodes physical e.code across Belgian/Mac AZERTY (§/!), Arabic ar-DZ, and preserves CODE-128 hyphens', () => {
    const onScan = vi.fn();
    let now = 20_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      renderHook(() => useBarcodeScanner(onScan, true));

      // 1. Belgian/Mac AZERTY: Algerian EAN-13 starting with 61308 ('§' on Digit6, '!' on Digit8)
      const belgianEvents = [
        { key: '§', code: 'Digit6' },
        { key: '&', code: 'Digit1' },
        { key: '"', code: 'Digit3' },
        { key: 'à', code: 'Digit0' },
        { key: '!', code: 'Digit8' },
        { key: 'é', code: 'Digit2' },
      ];
      for (const ev of belgianEvents) {
        now += 6;
        window.dispatchEvent(new KeyboardEvent('keydown', { ...ev, cancelable: true }));
      }
      now += 6;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(onScan).toHaveBeenLastCalledWith('613082');

      // 2. Arabic (ar-DZ) OS layout scanning CODE-128 "DOC-SAL-105" via US-HID scanner
      now += 300;
      const arabicCode128 = [
        { key: 'ي', code: 'KeyD', shiftKey: true },
        { key: 'خ', code: 'KeyO', shiftKey: true },
        { key: 'ؤ', code: 'KeyC', shiftKey: true },
        { key: '-', code: 'Minus', shiftKey: false },
        { key: 'س', code: 'KeyS', shiftKey: true },
        { key: 'ش', code: 'KeyA', shiftKey: true },
        { key: 'م', code: 'KeyL', shiftKey: true },
        { key: '-', code: 'Minus', shiftKey: false },
        { key: '١', code: 'Digit1', shiftKey: false },
        { key: '٠', code: 'Digit0', shiftKey: false },
        { key: '٥', code: 'Digit5', shiftKey: false },
      ];
      for (const ev of arabicCode128) {
        now += 5;
        window.dispatchEvent(new KeyboardEvent('keydown', { ...ev, cancelable: true }));
      }
      now += 5;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(onScan).toHaveBeenLastCalledWith('DOC-SAL-105');

      // 3. Synthetic key-only CODE-128 "SKU-100" MUST NOT corrupt '-' into '6'
      now += 300;
      for (const ch of ['S', 'K', 'U', '-', '1', '0', '0']) {
        now += 5;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, cancelable: true }));
      }
      now += 5;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(onScan).toHaveBeenLastCalledWith('SKU-100');
    } finally {
      dateSpy.mockRestore();
    }
  });

  it('rolls back leaked characters in focused text inputs on scanner burst while ignoring slow human numpad entry', () => {
    const onScan = vi.fn();
    let now = 30_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    const input = document.createElement('input');
    input.value = 'حليب';
    document.body.appendChild(input);

    const select = document.createElement('select');
    document.body.appendChild(select);

    try {
      renderHook(() => useBarcodeScanner(onScan, true));

      // Rapid 13-digit hardware scan while focused in product name input
      const digits = '6130001234567';
      for (let i = 0; i < digits.length; i++) {
        now += 8;
        const ev = new KeyboardEvent('keydown', {
          key: digits[i]!,
          code: `Digit${digits[i]!}`,
          bubbles: true,
          cancelable: true,
        });
        input.dispatchEvent(ev);
        // Simulate browser inserting first 2 chars before burst prevention kicks in
        if (!ev.defaultPrevented) {
          input.value += digits[i]!;
        }
      }
      now += 8;
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );

      expect(onScan).toHaveBeenCalledTimes(1);
      expect(onScan).toHaveBeenCalledWith('6130001234567');
      // Name input MUST be rolled back cleanly to "حليب"
      expect(input.value).toBe('حليب');

      // Slow human numpad entry "150" + Enter inside an input MUST NOT fire onScan
      onScan.mockClear();
      now += 400;
      for (const ch of ['1', '5', '0']) {
        now += 85;
        input.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: ch,
            code: `Numpad${ch}`,
            bubbles: true,
            cancelable: true,
          })
        );
      }
      now += 85;
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      expect(onScan).not.toHaveBeenCalled();

      // Focused <select> prevents burst chars from jumping dropdown selection
      now += 400;
      select.dispatchEvent(
        new KeyboardEvent('keydown', { key: '6', code: 'Digit6', bubbles: true, cancelable: true })
      );
      now += 6;
      const secondSelectEv = new KeyboardEvent('keydown', {
        key: '1',
        code: 'Digit1',
        bubbles: true,
        cancelable: true,
      });
      select.dispatchEvent(secondSelectEv);
      expect(secondSelectEv.defaultPrevented).toBe(true);
    } finally {
      dateSpy.mockRestore();
      input.remove();
      select.remove();
    }
  });
});
