import { useEffect, useRef } from 'react';
import { normalizeAzertyBarcodeChar } from '../shared/utils/normalizeArabic';

/**
 * Duration (ms) after a confirmed barcode scan during which an empty trailing
 * Enter/Tab key (from CR+LF or Tab-suffixed scanners) is swallowed in capture phase
 * so it cannot accidentally trigger cart checkout or focus jumps.
 */
export const SCAN_TRAILING_ENTER_SWALLOW_MS = 150;

/**
 * Custom window event dispatched whenever a high-speed hardware barcode scanner
 * burst or finalized scan is detected, allowing global keyboard shortcuts (such as
 * multiplier digit latching) to immediately clear any first-character bleed.
 */
const BARCODE_SCANNER_BURST_EVENT = 'superpos:barcode-scanner-burst';

const SCAN_BURST_CHAR_MAX_MS = 65;

export const useBarcodeScanner = (onScan: (barcode: string) => void, enabled = true) => {
  const buffer = useRef('');
  const lastKeyTime = useRef(0);
  const lastScanAtRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const notifyScannerBurst = () => {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(BARCODE_SCANNER_BURST_EVENT));
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Defensive guard against incomplete/synthetic events where key is undefined
      if (typeof e.key !== 'string') return;

      // Ignore complex key combinations
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const isEditableTarget =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        Boolean(targetEl?.isContentEditable);

      const now = Date.now();
      const elapsed = now - lastKeyTime.current;
      lastKeyTime.current = now;

      // If more than 100ms has passed since the last keypress,
      // it's likely a human typing, so clear the buffer.
      if (elapsed > 100) {
        buffer.current = '';
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        const minLen = e.key === 'Tab' ? 6 : 3;
        const isValidTerminator =
          e.key === 'Enter'
            ? buffer.current.length >= minLen
            : buffer.current.length >= minLen && elapsed <= 100;

        if (isValidTerminator) {
          // Fast sequence of characters followed by Enter/Tab => Hardware Barcode Scanner!
          const scannedCode = buffer.current;
          buffer.current = '';
          lastScanAtRef.current = now;
          notifyScannerBurst();

          // Execute callback
          onScan(scannedCode);

          // Stop propagation so the Enter/Tab key doesn't trigger anything else
          e.preventDefault();
          e.stopPropagation();
        } else if (
          lastScanAtRef.current > 0 &&
          now - lastScanAtRef.current <= SCAN_TRAILING_ENTER_SWALLOW_MS
        ) {
          // Layer 1 CR+LF / trailing Tab guard: swallow duplicate terminator immediately after scan
          lastScanAtRef.current = 0;
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Only capture visible characters (length 1)
      if (e.key && e.key.length === 1) {
        const isFastBurstContinuation =
          buffer.current.length >= 1 && elapsed <= SCAN_BURST_CHAR_MAX_MS;
        buffer.current += normalizeAzertyBarcodeChar(e.key);

        if (!isEditableTarget && isFastBurstContinuation) {
          // Prevent mid-scan characters (digits, '-', '+', '*', '/') from leaking into
          // bubble-phase cart shortcuts (multiplier latch, qty +/-, quick search)
          if (buffer.current.length === 2) {
            notifyScannerBurst();
          }
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    // Use capture phase (true) so we intercept it before inputs or bubble listeners see it
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onScan, enabled]);
};
