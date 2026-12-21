import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asyncStore = new Map<string, string>();
const secureStore = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => asyncStore.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      asyncStore.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      asyncStore.delete(k);
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (k: string) => secureStore.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => {
    secureStore.set(k, v);
  }),
  deleteItemAsync: vi.fn(async (k: string) => {
    secureStore.delete(k);
  }),
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: vi.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })),
    addEventListener: vi.fn(() => () => {}),
  },
}));

import { fetchActivePosTerminals } from '../services/syncService';
import { useSettingsStore } from '../store/settingsStore';

const mobileRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(mobileRoot, '..');

describe('Wave BD-1..BD-4 — Unified YounesPOS Brand Identity, Mobile UX Polish & v1.3.2 (vc7)', () => {
  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.25:3000',
      apiToken: 'tok-bd4-test',
      deviceId: 'dev-bd4-test',
      serverFingerprint: 'fp-bd4-99887766',
      authError: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[BD-1] ships complete unified brand assets for mobile + desktop and removes unused Expo template files', () => {
    const requiredMobileAssets = [
      'assets/images/icon.png',
      'assets/images/brand-mark.png',
      'assets/images/android-icon-foreground.png',
      'assets/images/android-icon-background.png',
      'assets/images/android-icon-monochrome.png',
      'assets/images/splash-icon.png',
      'assets/images/favicon.png',
    ];
    for (const rel of requiredMobileAssets) {
      const full = path.join(mobileRoot, rel);
      expect(fs.existsSync(full), `missing mobile brand asset: ${rel}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(500);
    }

    const requiredDesktopAssets = [
      'public/favicon.svg',
      'public/icons/icon-192.png',
      'public/icons/icon-512.png',
      'public/icons/icon.ico',
    ];
    for (const rel of requiredDesktopAssets) {
      const full = path.join(repoRoot, rel);
      expect(fs.existsSync(full), `missing desktop brand asset: ${rel}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(500);
    }

    const removedExpoBoilerplate = [
      'assets/images/expo-logo.png',
      'assets/images/react-logo.png',
      'assets/images/logo-glow.png',
      'assets/images/tutorial-web.png',
      'src/components/hint-row.tsx',
      'src/components/web-badge.tsx',
      'src/components/external-link.tsx',
    ];
    for (const rel of removedExpoBoilerplate) {
      expect(fs.existsSync(path.join(mobileRoot, rel)), `stale template file still exists: ${rel}`).toBe(false);
    }

    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    expect(appJson.expo.ios.icon).toBe('./assets/images/icon.png');
    expect(appJson.expo.android.adaptiveIcon.backgroundColor).toBe('#1E1B4B');
    const splashPlugin = appJson.expo.plugins.find(
      (entry: unknown) => Array.isArray(entry) && entry[0] === 'expo-splash-screen'
    );
    expect(splashPlugin?.[1]?.backgroundColor).toBe('#0F172A');
    expect(splashPlugin?.[1]?.imageWidth).toBe(156);
  });

  it('[BD-2] wires unified BrandMark into both Mobile and Desktop shells with no stale v1.1.1 label', () => {
    const mobileBrandMark = fs.readFileSync(path.join(mobileRoot, 'src/ui/BrandMark.tsx'), 'utf8');
    expect(mobileBrandMark).toContain('brand-mark.png');
    expect(fs.readFileSync(path.join(mobileRoot, 'src/ui/index.ts'), 'utf8')).toContain('BrandMark');

    const animatedSplash = fs.readFileSync(
      path.join(mobileRoot, 'src/components/animated-icon.tsx'),
      'utf8'
    );
    expect(animatedSplash).toContain('#0F172A');
    expect(animatedSplash).toContain('BrandMark');

    const pairingCard = fs.readFileSync(
      path.join(mobileRoot, 'src/components/onboarding/WelcomePairingCard.tsx'),
      'utf8'
    );
    expect(pairingCard).toContain('BrandMark');

    const scannerHeader = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerTopHeader.tsx'),
      'utf8'
    );
    expect(scannerHeader).toContain('BrandMark');

    const webTabs = fs.readFileSync(path.join(mobileRoot, 'src/components/app-tabs.web.tsx'), 'utf8');
    expect(webTabs).not.toContain('v1.1.1');
    expect(webTabs).toContain('BrandMark');

    const desktopBrandMark = fs.readFileSync(path.join(repoRoot, 'src/components/BrandMark.tsx'), 'utf8');
    expect(desktopBrandMark).toContain('gradientUnits="userSpaceOnUse"');
    expect(desktopBrandMark).toContain('useId');

    const desktopLayout = fs.readFileSync(path.join(repoRoot, 'src/components/Layout.tsx'), 'utf8');
    const desktopPinLogin = fs.readFileSync(path.join(repoRoot, 'src/components/PinLogin.tsx'), 'utf8');
    expect(desktopLayout).toContain('BrandMark');
    expect(desktopPinLogin).toContain('BrandMark');
  });

  it('[BD-3] fetchActivePosTerminals fetches POS readiness with auth headers and enforces 403 revocation guard', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        terminals: [
          {
            terminalId: 'pos-1',
            label: 'الصندوق الرئيسي',
            view: 'pos',
            hasBlockingModal: false,
            lastSeenAt: Date.now(),
          },
          {
            terminalId: 'pos-2',
            label: 'صندوق 2',
            view: 'pos',
            hasBlockingModal: true,
            lastSeenAt: Date.now(),
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchActivePosTerminals();
    expect(res.ok).toBe(true);
    expect(res.terminals).toHaveLength(2);
    expect(res.terminals[0].label).toBe('الصندوق الرئيسي');
    expect(res.terminals[1].hasBlockingModal).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://192.168.1.25:3000/api/mobile/pos-terminals',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer tok-bd4-test',
          'x-device-token': 'tok-bd4-test',
          'x-device-id': 'dev-bd4-test',
        }),
      })
    );

    // Verify 403 DEVICE_REVOKED clears token cleanly via auth guard
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({
        success: false,
        code: 'DEVICE_REVOKED',
        error: 'Device revoked',
      }),
    });

    const revoked = await fetchActivePosTerminals();
    expect(revoked.ok).toBe(false);
    expect(revoked.terminals).toEqual([]);
    expect(useSettingsStore.getState().apiToken).toBeNull();
    expect(useSettingsStore.getState().authError?.code).toBe('DEVICE_REVOKED');
  });

  it('[BD-3] enforces OCR badge, SystemUI dark bg sync, RTL filter chips, Pull-to-Refresh, diagnostics card, and zero Android KAV height regressions', () => {
    const appTabs = fs.readFileSync(path.join(mobileRoot, 'src/components/app-tabs.tsx'), 'utf8');
    expect(appTabs).toContain('ocrPendingCount');

    const rootLayout = fs.readFileSync(path.join(mobileRoot, 'src/app/_layout.tsx'), 'utf8');
    expect(rootLayout).toContain('SystemUI.setBackgroundColorAsync');

    const reviewScreen = fs.readFileSync(path.join(mobileRoot, 'src/app/review.tsx'), 'utf8');
    expect(reviewScreen).toContain('filterChipsRow');
    expect(reviewScreen).toContain('RefreshControl');

    const whReceiving = fs.readFileSync(
      path.join(mobileRoot, 'src/components/warehouse/WarehouseReceivingTab.tsx'),
      'utf8'
    );
    expect(whReceiving).toContain('RefreshControl');

    const whExpiry = fs.readFileSync(
      path.join(mobileRoot, 'src/components/warehouse/WarehouseTransferAndExpiryTabs.tsx'),
      'utf8'
    );
    expect(whExpiry).toContain('RefreshControl');

    const settingsScreen = fs.readFileSync(path.join(mobileRoot, 'src/app/settings.tsx'), 'utf8');
    expect(settingsScreen).toContain('BrandMark');
    expect(settingsScreen).toContain('SQLite Offline Engine');
    expect(settingsScreen).toContain('Server Fingerprint:');

    const kavFiles = [
      'src/app/ocr.tsx',
      'src/app/settings.tsx',
      'src/components/warehouse/WarehouseReceivingTab.tsx',
      'src/components/warehouse/WarehouseTransferAndExpiryTabs.tsx',
    ];
    for (const rel of kavFiles) {
      const content = fs.readFileSync(path.join(mobileRoot, rel), 'utf8');
      expect(content, `${rel} must not use Android KeyboardAvoidingView behavior="height"`).not.toContain(
        ": 'height'"
      );
      expect(content).toContain(": undefined");
    }
  });

  it('[BD-4] bumps mobile release metadata consistently to v1.3.2 (Android versionCode 7)', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe('1.3.2');
    expect(pkgJson.version).toBe('1.3.2');
    expect(appJson.expo.android.versionCode).toBe(7);
  });
});
