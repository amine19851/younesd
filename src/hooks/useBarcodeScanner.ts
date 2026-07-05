import { useEffect, useRef } from 'react';

// AZERTY / French layout normalization map for barcode scanners
const normalizeChar = (char: string) => {
  const map: Record<string, string> = {
    '&': '1',
    é: '2',
    É: '2',
    '"': '3',
    "'": '4',
    '(': '5',
    '-': '6',
    è: '7',
    È: '7',
    _: '8',
    ç: '9',
    Ç: '9',
    à: '0',
    À: '0',
  };
  return map[char] || char;
};

export const useBarcodeScanner = (onScan: (barcode: string) => void, enabled = true) => {
  const buffer = useRef('');
  const lastKeyTime = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Defensive guard against incomplete/synthetic events where key is undefined
      if (typeof e.key !== 'string') return;

      // Ignore complex key combinations
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = Date.now();
      const elapsed = now - lastKeyTime.current;
      lastKeyTime.current = now;

      // If more than 50ms has passed since the last keypress,
      // it's likely a human typing, so clear the buffer.
      // We set a threshold of 100ms to be safe for slightly slower scanners.
      if (elapsed > 100) {
        buffer.current = '';
      }

      if (e.key === 'Enter') {
        if (buffer.current.length >= 3) {
          // It's a fast sequence of characters followed by Enter => Barcode Scanner!
          const scannedCode = buffer.current;
          buffer.current = '';

          // Execute callback
          onScan(scannedCode);

          // Stop propagation so the Enter key doesn't trigger anything else
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Only capture visible characters (length 1)
      if (e.key && e.key.length === 1) {
        buffer.current += normalizeChar(e.key);
      }
    };

    // Use capture phase (true) so we intercept it before inputs can swallow the Enter key event
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onScan, enabled]);
};
