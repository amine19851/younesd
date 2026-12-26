import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock('expo-router', () => ({
  useFocusEffect: vi.fn(),
}));

import { DEFAULT_CAMERA_MOUNT_DELAY_MS } from '../hooks/useActiveCamera';

const mobileRoot = path.resolve(__dirname, '../..');

describe('Wave MS-1 — Android Camera2 Lifecycle, MLKit Leak Prevention & OOM Hardening', () => {
  it('enables android:largeHeap="true" alongside allowBackup="false" and supportsRtl="true"', () => {
    const pluginSrc = fs.readFileSync(
      path.join(mobileRoot, 'plugins/withAndroidHardening.js'),
      'utf8'
    );
    expect(pluginSrc).toContain("application.$['android:largeHeap'] = 'true'");
    expect(pluginSrc).toContain("application.$['android:allowBackup'] = 'false'");
    expect(pluginSrc).toContain("application.$['android:supportsRtl'] = 'true'");
  });

  it('uses >= 200ms camera mount delay to prevent Android Camera2 HAL teardown races across tabs', () => {
    expect(DEFAULT_CAMERA_MOUNT_DELAY_MS).toBeGreaterThanOrEqual(200);
  });

  it('keeps Scanner CameraView mounted across modal sheets and uses skipProcessing: true for captures', () => {
    const indexSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/index.tsx'), 'utf8');
    expect(indexSrc).toContain('enabled: !showOnboarding && !scanPaused');
    expect(indexSrc).not.toContain('!anySheetOpen || ghostCameraPreviewMode');
    expect(indexSrc).toContain('skipProcessing: true');

    const ocrSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/ocr.tsx'), 'utf8');
    expect(ocrSrc).toContain('skipProcessing: true');
    expect(ocrSrc).not.toContain('skipProcessing: false');
    expect(ocrSrc).toContain('onCameraReady');
    expect(ocrSrc).toMatch(/width:\s*(1280|1600)/);
  });

  it('uses stable barcodeScannerSettings references and stable onBarcodeScanned callback to prevent native recreateCamera()', () => {
    const vfSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerViewfinder.tsx'),
      'utf8'
    );
    expect(vfSrc).toContain('const BARCODE_SCANNER_SETTINGS');
    expect(vfSrc).toContain('barcodeScannerSettings={BARCODE_SCANNER_SETTINGS}');
    expect(vfSrc).toContain('onBarcodeScanned={onBarcodeScanned}');
    expect(vfSrc).not.toContain('onBarcodeScanned={ghostPreviewMode ? undefined');
    expect(vfSrc).toContain('onCameraReady');

    const whCamSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/warehouse/WarehouseCameraModal.tsx'),
      'utf8'
    );
    expect(whCamSrc).toContain('const WAREHOUSE_BARCODE_SCANNER_SETTINGS');
    expect(whCamSrc).toContain('barcodeScannerSettings={WAREHOUSE_BARCODE_SCANNER_SETTINGS}');

    const settingsSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/settings.tsx'), 'utf8');
    expect(settingsSrc).toContain('const QR_BARCODE_SCANNER_SETTINGS');
    expect(settingsSrc).toContain('barcodeScannerSettings={QR_BARCODE_SCANNER_SETTINGS}');
  });
});
