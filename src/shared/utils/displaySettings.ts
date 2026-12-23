import { useState, useEffect, useCallback } from 'react';

export type WindowMode = 'maximized' | 'fullscreen' | 'windowed';
export type GridDensity = 'auto' | 'compact' | 'comfortable';
export type GridColumnsOption = 'auto' | 2 | 3 | 4;

export interface DisplayConfig {
  zoomFactor: number; // 0.75 to 1.30, default 1.0
  windowMode: WindowMode;
  gridDensity: GridDensity;
  gridColumns?: GridColumnsOption;
  showProductImages: boolean;
  showGiantTotalBanner?: boolean;
  modalCompact: boolean;
}

export const DEFAULT_DISPLAY_CONFIG: DisplayConfig = {
  zoomFactor: 1.0,
  windowMode: 'maximized',
  gridDensity: 'auto',
  gridColumns: 'auto',
  showProductImages: true,
  showGiantTotalBanner: true,
  modalCompact: false,
};

export const MIN_ZOOM = 0.75;
export const MAX_ZOOM = 1.3;
export const ZOOM_STEP = 0.05;

export const ZOOM_PRESETS = [
  { label: '80% (شاشات صغيرة)', value: 0.8 },
  { label: '90% (لابتوب وتكبير ويندوز)', value: 0.9 },
  { label: '100% (قياسي)', value: 1.0 },
  { label: '115% (شاشات لمس)', value: 1.15 },
];

const STORAGE_KEY = 'pos_display_config';
const EVENT_NAME = 'pos_display_changed';

declare global {
  interface Window {
    electron?: {
      send?: (channel: string, data?: unknown) => void;
      receive?: (channel: string, func: (...args: unknown[]) => void) => void;
      setZoomFactor?: (factor: number) => void;
      getZoomFactor?: () => number;
      setFullscreen?: (isFullscreen: boolean) => void;
      setWindowMode?: (mode: string) => void;
    };
  }
}

/**
 * Loads the current display config from localStorage with fallback to defaults.
 */
export function loadDisplayConfig(): DisplayConfig {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { ...DEFAULT_DISPLAY_CONFIG };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DISPLAY_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      zoomFactor:
        typeof parsed.zoomFactor === 'number' &&
        parsed.zoomFactor >= MIN_ZOOM &&
        parsed.zoomFactor <= MAX_ZOOM
          ? Number(parsed.zoomFactor.toFixed(2))
          : DEFAULT_DISPLAY_CONFIG.zoomFactor,
      windowMode: ['maximized', 'fullscreen', 'windowed'].includes(parsed.windowMode)
        ? (parsed.windowMode as WindowMode)
        : DEFAULT_DISPLAY_CONFIG.windowMode,
      gridDensity: ['auto', 'compact', 'comfortable'].includes(parsed.gridDensity)
        ? (parsed.gridDensity as GridDensity)
        : DEFAULT_DISPLAY_CONFIG.gridDensity,
      gridColumns:
        parsed.gridColumns === 'auto' ||
        parsed.gridColumns === 2 ||
        parsed.gridColumns === 3 ||
        parsed.gridColumns === 4
          ? (parsed.gridColumns as GridColumnsOption)
          : DEFAULT_DISPLAY_CONFIG.gridColumns,
      showProductImages:
        typeof parsed.showProductImages === 'boolean'
          ? parsed.showProductImages
          : DEFAULT_DISPLAY_CONFIG.showProductImages,
      showGiantTotalBanner:
        typeof parsed.showGiantTotalBanner === 'boolean'
          ? parsed.showGiantTotalBanner
          : DEFAULT_DISPLAY_CONFIG.showGiantTotalBanner,
      modalCompact:
        typeof parsed.modalCompact === 'boolean'
          ? parsed.modalCompact
          : DEFAULT_DISPLAY_CONFIG.modalCompact,
    };
  } catch {
    return { ...DEFAULT_DISPLAY_CONFIG };
  }
}

/**
 * Applies the display config directly to DOM and Electron environment.
 */
export function applyDisplayConfig(config: DisplayConfig): void {
  if (typeof document === 'undefined') return;

  const factor = Number(
    Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, config.zoomFactor || 1.0)).toFixed(2)
  );

  // 1. Apply style zoom to document root for web environments (avoiding double-zoom in Electron)
  try {
    const isElectronWithZoom =
      typeof window !== 'undefined' &&
      Boolean(window.electron && typeof window.electron.setZoomFactor === 'function');

    if (isElectronWithZoom) {
      (document.documentElement.style as unknown as { zoom?: string }).zoom = '1';
    } else {
      (document.documentElement.style as unknown as { zoom?: string }).zoom = String(factor);
    }
    document.documentElement.style.setProperty('--pos-ui-zoom', String(factor));
  } catch {
    /* ignore styling errors */
  }

  // 2. Apply modal compact class on body
  try {
    if (config.modalCompact) {
      document.body.classList.add('pos-modal-compact');
    } else {
      document.body.classList.remove('pos-modal-compact');
    }
  } catch {
    /* ignore class list errors */
  }

  // 3. Apply Electron IPC controls if running in desktop environment
  if (typeof window !== 'undefined' && window.electron) {
    try {
      window.electron.setZoomFactor?.(factor);
    } catch {
      /* ignore */
    }

    try {
      window.electron.setWindowMode?.(config.windowMode);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Saves updated display config and broadcasts the change across components.
 */
export function saveDisplayConfig(updates: Partial<DisplayConfig>): DisplayConfig {
  const current = loadDisplayConfig();
  const next: DisplayConfig = {
    ...current,
    ...updates,
    zoomFactor:
      updates.zoomFactor !== undefined
        ? Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, updates.zoomFactor)).toFixed(2))
        : current.zoomFactor,
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage errors */
  }

  applyDisplayConfig(next);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: next }));
  }

  return next;
}

let displayShortcutRefCount = 0;

function handleGlobalDisplayKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;

  // Zoom in: Ctrl + '+' or Ctrl + '='
  if (e.ctrlKey && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd')) {
    e.preventDefault();
    const cur = loadDisplayConfig();
    const nextZoom = Math.min(MAX_ZOOM, Number((cur.zoomFactor + ZOOM_STEP).toFixed(2)));
    saveDisplayConfig({ zoomFactor: nextZoom });
    return;
  }

  // Zoom out: Ctrl + '-'
  if (e.ctrlKey && (e.key === '-' || e.code === 'NumpadSubtract')) {
    e.preventDefault();
    const cur = loadDisplayConfig();
    const nextZoom = Math.max(MIN_ZOOM, Number((cur.zoomFactor - ZOOM_STEP).toFixed(2)));
    saveDisplayConfig({ zoomFactor: nextZoom });
    return;
  }

  // Reset zoom: Ctrl + '0'
  if (e.ctrlKey && (e.key === '0' || e.code === 'Numpad0')) {
    e.preventDefault();
    saveDisplayConfig({ zoomFactor: 1.0 });
    return;
  }

  // Toggle fullscreen: Ctrl+F11 everywhere, or bare F11 ONLY outside POS screen
  // (inside POS, bare F11 is reserved for opening the cash drawer).
  if (e.key === 'F11') {
    const isPosMounted =
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[data-testid="pos-screen"]'));
    if (isPosMounted && !e.ctrlKey) {
      return;
    }
    e.preventDefault();
    const currentMode = loadDisplayConfig().windowMode;
    const newMode: WindowMode = currentMode === 'fullscreen' ? 'maximized' : 'fullscreen';
    saveDisplayConfig({ windowMode: newMode });
  }
}

/**
 * React hook to read, update, and react to display & window scaling settings,
 * plus registering deduplicated global keyboard shortcuts:
 * - Ctrl + '+' / '=': Zoom in
 * - Ctrl + '-': Zoom out
 * - Ctrl + '0': Reset zoom (100%)
 * - Ctrl + F11 (or F11 outside POS): Toggle fullscreen
 */
export function useDisplaySettings() {
  const [config, setConfig] = useState<DisplayConfig>(() => loadDisplayConfig());

  // Apply display configuration whenever it changes
  useEffect(() => {
    applyDisplayConfig(config);
  }, [config]);

  // Subscribe to changes from other tabs or settings panels
  useEffect(() => {
    const handleDisplayChange = (e: Event) => {
      const customEvent = e as CustomEvent<DisplayConfig>;
      if (customEvent.detail) {
        setConfig(customEvent.detail);
      } else {
        setConfig(loadDisplayConfig());
      }
    };

    window.addEventListener(EVENT_NAME, handleDisplayChange);
    return () => {
      window.removeEventListener(EVENT_NAME, handleDisplayChange);
    };
  }, []);

  const updateConfig = useCallback((updates: Partial<DisplayConfig>) => {
    const updated = saveDisplayConfig(updates);
    setConfig(updated);
  }, []);

  const resetDefaults = useCallback(() => {
    const reset = saveDisplayConfig({ ...DEFAULT_DISPLAY_CONFIG });
    setConfig(reset);
  }, []);

  const zoomIn = useCallback(() => {
    setConfig(prev => {
      const nextZoom = Math.min(MAX_ZOOM, Number((prev.zoomFactor + ZOOM_STEP).toFixed(2)));
      return saveDisplayConfig({ zoomFactor: nextZoom });
    });
  }, []);

  const zoomOut = useCallback(() => {
    setConfig(prev => {
      const nextZoom = Math.max(MIN_ZOOM, Number((prev.zoomFactor - ZOOM_STEP).toFixed(2)));
      return saveDisplayConfig({ zoomFactor: nextZoom });
    });
  }, []);

  // Deduplicated Global Keyboard shortcuts (single window listener regardless of consumer count)
  useEffect(() => {
    displayShortcutRefCount += 1;
    if (displayShortcutRefCount === 1) {
      window.addEventListener('keydown', handleGlobalDisplayKeyDown);
    }
    return () => {
      displayShortcutRefCount = Math.max(0, displayShortcutRefCount - 1);
      if (displayShortcutRefCount === 0) {
        window.removeEventListener('keydown', handleGlobalDisplayKeyDown);
      }
    };
  }, []);

  return {
    config,
    updateConfig,
    resetDefaults,
    zoomIn,
    zoomOut,
  };
}
