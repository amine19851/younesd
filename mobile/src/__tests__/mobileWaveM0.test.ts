import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memStorage.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      memStorage.delete(key);
    }),
    clear: vi.fn(async () => {
      memStorage.clear();
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  isAvailableAsync: vi.fn(async () => true),
  getItemAsync: vi.fn(async (key: string) => secureStoreVault.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, val: string) => {
    secureStoreVault.set(key, val);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreVault.delete(key);
  }),
}));

import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import {
  pushUnsyncedItems,
  verifyDeviceConnection,
  pullMobileConfig,
  sendPhoneOcrInvoice,
} from '../services/syncService';
import { formatDzdCents, parseManualQuantity } from '../utils/money';

describe('Mobile Wave M0 Critical Fixes Suite', () => {
  beforeEach(() => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    useInventoryStore.setState({ scannedItems: [] });
    useCatalogStore.setState({
      productsByBarcode: {},
      lastUpdated: null,
      syncCursorSince: null,
      lastSyncMode: null,
      isLoading: false,
    });
    useSettingsStore.setState({
      serverUrl: null,
      apiToken: null,
      deviceId: null,
      scaleConfig: null,
      isHydrated: false,
      securePersistWarning: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('formats Algerian Dinars as whole dinars per ADR-D1 and parses 0/decimal manual quantities', () => {
    expect(formatDzdCents(125000)).toBe('1 250 د.ج');
    expect(formatDzdCents(0)).toBe('0 د.ج');
    expect(formatDzdCents(1999)).toBe('20 د.ج');
    expect(formatDzdCents(undefined)).toBe('');

    expect(parseManualQuantity('0')).toBe(0);
    expect(parseManualQuantity('1.250')).toBe(1.25);
    expect(parseManualQuantity('2,5')).toBe(2.5);
    expect(parseManualQuantity('-1')).toBeNull();
    expect(parseManualQuantity('abc')).toBeNull();
  });

  it('prevents losing a scan added while pushUnsyncedItems HTTP request is in flight', async () => {
    useSettingsStore.getState().setSettings({
      serverUrl: 'http://192.168.1.20:3000',
      apiToken: 'tok-race',
      deviceId: 'dev-race',
    });
    useInventoryStore.getState().addItem('613000900', 3);

    let resolveFetch!: (val: { ok: boolean }) => void;
    const mockFetch = vi.fn(
      () =>
        new Promise<{ ok: boolean }>(resolve => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', mockFetch);

    const pushPromise = pushUnsyncedItems();
    // Simulate cashier scanning 1 extra unit BEFORE HTTP response returns
    useInventoryStore.getState().addItem('613000900', 1);
    resolveFetch({ ok: true });

    const res = await pushPromise;
    expect(res.ok).toBe(true);
    const item = useInventoryStore.getState().scannedItems[0]!;
    expect(item.quantity).toBe(4);
    expect(item.isSynced).toBe(false);
  });

  it('verifies device credentials strictly via GET /api/mobile/verify (never /health)', async () => {
    const invalidUrl = await verifyDeviceConnection({
      serverUrl: '192.168.1.10:3000',
      apiToken: 'tok',
      deviceId: 'dev-1',
    });
    expect(invalidUrl.ok).toBe(false);
    expect(invalidUrl.verified).toBe(false);

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, verified: true, device: { device_name: 'هاتف المحل' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ success: false, verified: false }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ success: false, verified: false }),
      });
    vi.stubGlobal('fetch', mockFetch);

    const ok = await verifyDeviceConnection({
      serverUrl: 'http://192.168.1.10:3000',
      apiToken: 'good-tok',
      deviceId: 'dev-1',
    });
    expect(ok.ok).toBe(true);
    expect(ok.verified).toBe(true);
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe('http://192.168.1.10:3000/api/mobile/verify');

    const bad401 = await verifyDeviceConnection({
      serverUrl: 'http://192.168.1.10:3000',
      apiToken: 'wrong-tok',
      deviceId: 'dev-1',
    });
    expect(bad401.ok).toBe(false);
    expect(bad401.status).toBe(401);

    const blocked403 = await verifyDeviceConnection({
      serverUrl: 'http://192.168.1.10:3000',
      apiToken: 'tok',
      deviceId: 'blocked-dev',
    });
    expect(blocked403.ok).toBe(false);
    expect(blocked403.status).toBe(403);
  });

  it('pulls store scale config from GET /api/mobile/config and applies priceDivisor + pack totalPriceCents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          config: {
            weightPrefixes: ['21'],
            pricePrefixes: ['23'],
            validateChecksum: false,
            priceDivisor: 100,
            currency: 'DZD',
            wholeDinarsOnly: true,
          },
        }),
      })
    );

    const cfg = await pullMobileConfig({
      serverUrl: 'http://192.168.1.10:3000',
      apiToken: 'tok',
      deviceId: 'dev-1',
    });
    expect(cfg?.priceDivisor).toBe(100);
    expect(useSettingsStore.getState().scaleConfig?.pricePrefixes).toEqual(['23']);

    useCatalogStore.getState().setProducts([
      {
        id: 201,
        barcode: '00555',
        name: 'لحم مفروم',
        sellPriceCents: 180000,
        packTiers: [{ barcode: '999006', label: 'علبة 6', units: 6, unitPriceCents: 55000 }],
      },
    ]);

    // 23 + 00555 + 90000 (cents when priceDivisor=100 -> 900 DZD -> 0.5 kg)
    const priceResolved = useCatalogStore.getState().resolveScannedBarcode('2300555900000', {
      weightPrefixes: ['21'],
      pricePrefixes: ['23'],
      priceDivisor: 100,
    });
    expect(priceResolved?.qty).toBe(0.5);
    expect(priceResolved?.totalPriceCents).toBe(90000);

    const packResolved = useCatalogStore.getState().resolveScannedBarcode('999006');
    expect(packResolved?.totalPriceCents).toBe(330000);
  });

  it('advances syncCursorSince to serverTime when delta pull returns deletions only', async () => {
    useCatalogStore.setState({
      productsByBarcode: {
        'OLD-1': { id: 1, barcode: 'OLD-1', name: 'قديم', sellPriceCents: 1000 },
      },
      syncCursorSince: '2026-12-01 10:00:00',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          serverTime: '2026-12-15 12:00:00',
          hasMore: false,
          nextCursor: { since: '2026-12-01 10:00:00', lastId: 0 },
          data: {
            products: [],
            deletedIds: [1],
            deletedBarcodes: ['OLD-1'],
          },
        }),
      })
    );

    const res = await useCatalogStore
      .getState()
      .pullCatalog('http://192.168.1.10:3000', 'tok', 'dev-1');
    expect(res.success).toBe(true);
    expect(useCatalogStore.getState().findProduct('OLD-1')).toBeUndefined();
    expect(useCatalogStore.getState().syncCursorSince).toBe('2026-12-15 12:00:00');
  });

  it('handles HTTP 413 and returns draftId from POST /api/phone/ocr', async () => {
    useSettingsStore.getState().setSettings({
      serverUrl: 'http://192.168.1.10:3000',
      apiToken: 'tok-ocr',
      deviceId: 'dev-ocr',
    });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 413, json: async () => ({}) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            draftId: 77,
            items: { meta: { supplierName: 'مورد س' }, products: [{ name: 'سكر' }] },
          }),
        })
    );

    const tooBig = await sendPhoneOcrInvoice({ imageBase64: 'AAA=' });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.message).toContain('كبير جداً');

    const ok = await sendPhoneOcrInvoice({ imageBase64: 'AAA=' });
    expect(ok.ok).toBe(true);
    expect(ok.draftId).toBe(77);
    expect(ok.message).toContain('#77');
  });

  it('configures native Android cleartext LAN via expo-build-properties, hardening plugin, and SDK 57 AsyncStorage 2.2.0', () => {
    const mobileRoot = path.resolve(__dirname, '..', '..');
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));

    expect(appJson.expo.name).toBe('YounesPOS Mobile');
    expect(appJson.expo.android.usesCleartextTraffic).toBeUndefined();
    expect(pkgJson.dependencies['@react-native-async-storage/async-storage']).toBe('2.2.0');

    const plugins = appJson.expo.plugins as unknown[];
    const buildProps = plugins.find(
      p => Array.isArray(p) && p[0] === 'expo-build-properties'
    ) as [string, { android?: { usesCleartextTraffic?: boolean } }] | undefined;
    expect(buildProps?.[1]?.android?.usesCleartextTraffic).toBe(true);
    expect(plugins).toContain('./plugins/withAndroidHardening');
    expect(appJson.expo.ios?.infoPlist?.NSAppTransportSecurity?.NSAllowsLocalNetworking).toBe(true);
  });
});
