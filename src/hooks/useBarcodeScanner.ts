import { useEffect, useRef } from 'react';
import { decodeScannerBurstBuffer, type ScannerKeySample } from '../shared/utils/normalizeArabic';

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
const EDITABLE_BURST_MAX_AVG_MS = 45;
const EDITABLE_BURST_MIN_LEN = 6;

interface InputSnapshot {
  el: HTMLInputElement | HTMLTextAreaElement;
  value: string;
}

function restoreInputSnapshot(snapshot: InputSnapshot | null): void {
  if (!snapshot) return;
  const { el, value } = snapshot;
  if (!el.isConnected || el.value === value) return;
  try {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } catch {
    // Fallback if synthetic element does not support prototype setter
    try {
      el.value = value;
    } catch {
      /* ignore */
    }
  }
}

export const useBarcodeScanner = (onScan: (barcode: string) => void, enabled = true) => {
  const samplesRef = useRef<ScannerKeySample[]>([]);
  const intervalsRef = useRef<number[]>([]);
  const lastKeyTime = useRef(0);
  const lastScanAtRef = useRef(0);
  const inputSnapshotRef = useRef<InputSnapshot | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const resetBurst = () => {
      samplesRef.current = [];
      intervalsRef.current = [];
      inputSnapshotRef.current = null;
    };

    const notifyScannerBurst = () => {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(BARCODE_SCANNER_BURST_EVENT));
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Defensive guard against incomplete/synthetic events where key is undefined
      if (typeof e.key !== 'string') return;

      // Ignore complex key combinations (allow Shift/AltGr for physical HID symbols)
      if (e.ctrlKey || e.metaKey || (e.altKey && !e.getModifierState?.('AltGraph'))) return;

      // Ignore standalone modifier keys (e.g. Shift pressed between uppercase CODE-128 characters)
      if (e.key === 'Shift' || e.key === 'AltGraph' || e.key === 'CapsLock') return;

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      // Intentionally exclude HTMLSelectElement so native typeahead never mutates dropdowns during scans
      const isTextEditableTarget =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        Boolean(targetEl?.isContentEditable);
      const isDedicatedBarcodeInput = Boolean(targetEl?.dataset?.barcodeInput === 'true');

      const now = Date.now();
      const elapsed = now - lastKeyTime.current;
      lastKeyTime.current = now;

      // If more than 100ms has passed since the last keypress,
      // it's likely a human typing, so clear the burst buffer & snapshot.
      if (elapsed > 100) {
        resetBurst();
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        const scannedCode = decodeScannerBurstBuffer(samplesRef.current);
        const minLen =
          isTextEditableTarget && !isDedicatedBarcodeInput
            ? EDITABLE_BURST_MIN_LEN
            : e.key === 'Tab'
              ? 6
              : 3;

        let isHardwareSpeedBurst = true;
        if (isTextEditableTarget && !isDedicatedBarcodeInput) {
          const ivals = intervalsRef.current;
          const avgInterval =
            ivals.length > 0 ? ivals.reduce((sum, v) => sum + v, 0) / ivals.length : 0;
          const maxInterval = ivals.length > 0 ? Math.max(...ivals) : 0;
          isHardwareSpeedBurst =
            elapsed <= SCAN_BURST_CHAR_MAX_MS &&
            maxInterval <= SCAN_BURST_CHAR_MAX_MS &&
            avgInterval <= EDITABLE_BURST_MAX_AVG_MS;
        }

        const isValidTerminator =
          scannedCode.length >= minLen &&
          isHardwareSpeedBurst &&
          (e.key === 'Enter' || elapsed <= 100);

        if (isValidTerminator) {
          const snapshotToRestore = inputSnapshotRef.current;
          resetBurst();
          lastScanAtRef.current = now;

          // Roll back any 1-2 leaked burst characters inside focused text/number inputs BEFORE onScan
          restoreInputSnapshot(snapshotToRestore);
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
          resetBurst();
          e.preventDefault();
          e.stopPropagation();
        } else {
          resetBurst();
        }
        return;
      }

      // Capture printable characters (length 1) plus GS1-128 FNC1 GroupSeparator
      const isCapturableKey = e.key.length === 1 || e.key === 'GroupSeparator' || e.key === '\x1d';
      if (isCapturableKey) {
        if (
          samplesRef.current.length === 0 &&
          (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
        ) {
          inputSnapshotRef.current = { el: e.target, value: e.target.value };
        }

        const isFastBurstContinuation =
          samplesRef.current.length >= 1 && elapsed <= SCAN_BURST_CHAR_MAX_MS;
        if (samplesRef.current.length >= 1) {
          intervalsRef.current.push(elapsed);
        }

        samplesRef.current.push({
          key: e.key,
          code: typeof e.code === 'string' ? e.code : '',
          shiftKey: Boolean(e.shiftKey),
        });

        if (!isTextEditableTarget && isFastBurstContinuation) {
          // Prevent mid-scan characters (digits, '-', '+', '*', '/') from leaking into
          // bubble-phase cart shortcuts or <select> native typeahead
          if (samplesRef.current.length === 2) {
            notifyScannerBurst();
          }
          e.preventDefault();
          e.stopPropagation();
        } else if (
          isTextEditableTarget &&
          !isDedicatedBarcodeInput &&
          samplesRef.current.length >= 3 &&
          elapsed <= SCAN_BURST_CHAR_MAX_MS
        ) {
          // Check that the previous intervals are also scanner-speed before blocking chars 3..N
          const prevFast = intervalsRef.current.every(v => v <= SCAN_BURST_CHAR_MAX_MS);
          if (prevFast) {
            e.preventDefault();
            e.stopPropagation();
          }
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
