import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  loadDisplayConfig,
  saveDisplayConfig,
  applyDisplayConfig,
  useDisplaySettings,
  DEFAULT_DISPLAY_CONFIG,
  MIN_ZOOM,
  MAX_ZOOM,
  type DisplayConfig,
} from '../displaySettings';

describe('displaySettings utility', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    document.documentElement.style.zoom = '';
    delete (window as unknown as { electron?: unknown }).electron;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loadDisplayConfig returns defaults when storage is empty', () => {
    const config = loadDisplayConfig();
    expect(config).toEqual(DEFAULT_DISPLAY_CONFIG);
  });

  it('loadDisplayConfig parses valid config and clamps out-of-range zoom', () => {
    localStorage.setItem(
      'pos_display_config',
      JSON.stringify({
        zoomFactor: 2.5, // should clamp or fallback
        windowMode: 'fullscreen',
        gridDensity: 'compact',
        showProductImages: false,
        modalCompact: true,
      })
    );

    const config = loadDisplayConfig();
    expect(config.windowMode).toBe('fullscreen');
    expect(config.gridDensity).toBe('compact');
    expect(config.showProductImages).toBe(false);
    expect(config.modalCompact).toBe(true);
    // Since 2.5 > MAX_ZOOM, it defaults to DEFAULT_DISPLAY_CONFIG.zoomFactor
    expect(config.zoomFactor).toBe(DEFAULT_DISPLAY_CONFIG.zoomFactor);
  });

  it('saveDisplayConfig writes to storage, applies DOM styles, and dispatches event', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    const updated = saveDisplayConfig({
      zoomFactor: 1.15,
      windowMode: 'maximized',
      gridDensity: 'comfortable',
      modalCompact: true,
    });

    expect(updated.zoomFactor).toBe(1.15);
    expect(document.documentElement.style.zoom).toBe('1.15');
    expect(document.body.classList.contains('pos-modal-compact')).toBe(true);
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'pos_display_changed',
      })
    );
  });

  it('applyDisplayConfig communicates with Electron IPC when available', () => {
    const setZoomFactor = vi.fn();
    const setWindowMode = vi.fn();
    window.electron = {
      setZoomFactor,
      setWindowMode,
    };

    const config: DisplayConfig = {
      zoomFactor: 0.9,
      windowMode: 'fullscreen',
      gridDensity: 'auto',
      showProductImages: true,
      modalCompact: false,
    };

    applyDisplayConfig(config);

    expect(setZoomFactor).toHaveBeenCalledWith(0.9);
    expect(setWindowMode).toHaveBeenCalledWith('fullscreen');
  });

  it('useDisplaySettings hook manages zoom, updateConfig, and resetDefaults', () => {
    const { result } = renderHook(() => useDisplaySettings());

    expect(result.current.config.zoomFactor).toBe(1.0);

    // Zoom in
    act(() => {
      result.current.zoomIn();
    });
    expect(result.current.config.zoomFactor).toBe(1.05);

    // Zoom out twice
    act(() => {
      result.current.zoomOut();
      result.current.zoomOut();
    });
    expect(result.current.config.zoomFactor).toBe(0.95);

    // Update arbitrary field
    act(() => {
      result.current.updateConfig({ gridDensity: 'compact' });
    });
    expect(result.current.config.gridDensity).toBe('compact');

    // Reset defaults
    act(() => {
      result.current.resetDefaults();
    });
    expect(result.current.config).toEqual(DEFAULT_DISPLAY_CONFIG);
  });

  it('clamps zoomFactor within MIN_ZOOM and MAX_ZOOM bounds', () => {
    const { result } = renderHook(() => useDisplaySettings());

    // Try setting zoom too low
    act(() => {
      result.current.updateConfig({ zoomFactor: 0.2 });
    });
    expect(result.current.config.zoomFactor).toBe(MIN_ZOOM);

    // Try setting zoom too high
    act(() => {
      result.current.updateConfig({ zoomFactor: 3.0 });
    });
    expect(result.current.config.zoomFactor).toBe(MAX_ZOOM);
  });
});
