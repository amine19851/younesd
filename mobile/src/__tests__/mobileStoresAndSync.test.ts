import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();
let secureStoreAvailable = true;

const { mockSecureGetItem, mockSecureSetItem, mockSecureDeleteItem, mockAsyncSetItem } =
  vi.hoisted(() => ({
    mockSecureGetItem: vi.fn<(key: string) => Promise<string | null>>(),
    mockSecureSetItem: vi.fn<(key: string, val: string) => Promise<void>>(),
    mockSecureDeleteItem: vi.fn<(key: string) => Promise<void>>(),
    mockAsyncSetItem: vi.fn<(key: string, val: string) => Promise<void>>(),
  }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memStorage.get(key) ?? null),
    setItem: mockAsyncSetItem,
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
  isAvailableAsync: vi.fn(async () => secureStoreAvailable),
  getItemAsync: mockSecureGetItem,
  setItemAsync: mockSecureSetItem,
  deleteItemAsync: mockSecureDeleteItem,
}));

import { useInventoryStore } from '../store/inventoryStore';
import {
  useCatalogStore,
  CATALOG_META_STORAGE_KEY,
  CATALOG_SHARD_KEY_PREFIX,
  LEGACY_CATALOG_STORAGE_KEY,
  createShardedCatalogStorage,
} from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import {
  pushUnsyncedItems,
  sendLiveBarcodeScan,
  sendPhoneOcrInvoice,
} from '../services/syncService';
import {
  registerSecureStoreDriver,
  saveSecureToken,
  loadSecureToken,
  clearSecureToken,
  SECURE_TOKEN_KEY,
} from '../services/secureTokenStorage';
import { getMobilePalette } from '../constants/palette';

describe('Mobile App Stores & SyncService Suite (Wave 5)', () => {
  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    secureStoreAvailable = true;
    registerSecureStoreDriver(null);
    vi.restoreAllMocks();
    mockAsyncSetItem.mockImplementation(async (key: string, val: string) => {
      memStorage.set(key, val);
    });
    mockAsyncSetItem.mockClear();
    mockSecureGetItem.mockImplementation(async (key: string) => secureStoreVault.get(key) ?? null);
    mockSecureSetItem.mockImplementation(async (key: string, val: string) => {
      secureStoreVault.set(key, val);
    });
    mockSecureDeleteItem.mockImplementation(async (key: string) => {
      secureStoreVault.delete(key);
    });
    await clearSecureToken();
    useInventoryStore.setState({ scannedItems: [] });
    useCatalogStore.setState({
      productsByBarcode: {},
      lastUpdated: null,
      syncCursorSince: null,
      lastSyncMode: null,
      isLoading: false,
    });
    useSettingsStore.setState({ serverUrl: null, apiToken: null, deviceId: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('useInventoryStore', () => {
    it('adds new scanned items and increments quantity on repeated unsynced scans', () => {
      const store = useInventoryStore.getState();
      store.addItem('6130001001', 2);
      store.addItem('6130001001', 3);

      const items = useInventoryStore.getState().scannedItems;
      expect(items).toHaveLength(1);
      expect(items[0]?.barcode).toBe('6130001001');
      expect(items[0]?.quantity).toBe(5);
      expect(items[0]?.isSynced).toBe(false);
    });

    it('updates item quantity and removes item when quantity drops to zero or negative', () => {
      const store = useInventoryStore.getState();
      store.addItem('6130001002', 4);
      const id = useInventoryStore.getState().scannedItems[0]!.id;

      useInventoryStore.getState().updateQuantity(id, 10);
      expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(10);

      useInventoryStore.getState().updateQuantity(id, 0);
      expect(useInventoryStore.getState().scannedItems).toHaveLength(0);
    });

    it('removes items explicitly and clears only synced items', () => {
      const store = useInventoryStore.getState();
      store.addItem('AAA', 1);
      store.addItem('BBB', 2);
      store.addItem('CCC', 3);

      const items = useInventoryStore.getState().scannedItems;
      useInventoryStore.getState().markAsSynced([items[0]!.id]);
      useInventoryStore.getState().removeItem(items[1]!.id);
      useInventoryStore.getState().clearSyncedItems();

      const remaining = useInventoryStore.getState().scannedItems;
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.barcode).toBe('CCC');
    });

    it('re-queues a previously synced item with fresh event id when quantity is edited', () => {
      const store = useInventoryStore.getState();
      store.addItem('613000999', 2);
      const originalId = useInventoryStore.getState().scannedItems[0]!.id;
      store.markAsSynced([originalId]);

      useInventoryStore.getState().updateQuantity(originalId, 5);
      const updated = useInventoryStore.getState().scannedItems[0]!;
      expect(updated.quantity).toBe(5);
      expect(updated.isSynced).toBe(false);
      expect(updated.id).not.toBe(originalId);
    });
  });

  describe('useCatalogStore', () => {
    it('indexes products by trimmed barcode and retrieves them in O(1)', () => {
      useCatalogStore.getState().setProducts([
        {
          id: 1,
          barcode: ' 613000111 ',
          wholesaleBarcode: ' 613000112 ',
          additionalBarcodes: [' 613000113 ', '613000114'],
          name: 'حليب كانديا',
          sellPriceCents: 15000,
          category: 'ألبان',
        },
      ]);

      const found = useCatalogStore.getState().findProduct('613000111');
      expect(found?.name).toBe('حليب كانديا');
      expect(found?.sellPriceCents).toBe(15000);
      expect(useCatalogStore.getState().findProduct('613000112')?.name).toBe('حليب كانديا');
      expect(useCatalogStore.getState().findProduct('613000113')?.name).toBe('حليب كانديا');
      expect(useCatalogStore.getState().findProduct('613000114')?.name).toBe('حليب كانديا');
      expect(useCatalogStore.getState().findProduct('UNKNOWN')).toBeUndefined();
    });

    it('evicts stale secondary barcodes when updating an existing product via setProducts', () => {
      const store = useCatalogStore.getState();
      store.setProducts([
        {
          id: 5,
          barcode: '613000500',
          wholesaleBarcode: '613000501',
          additionalBarcodes: ['613000502'],
          name: 'عصير',
          sellPriceCents: 12000,
        },
      ]);
      expect(useCatalogStore.getState().findProduct('613000501')).toBeDefined();
      expect(useCatalogStore.getState().findProduct('613000502')).toBeDefined();

      // Remove wholesaleBarcode & additionalBarcodes on updated product
      useCatalogStore.getState().setProducts([
        {
          id: 5,
          barcode: '613000500',
          name: 'عصير محدث',
          sellPriceCents: 14000,
        },
      ]);
      expect(useCatalogStore.getState().findProduct('613000500')?.name).toBe('عصير محدث');
      expect(useCatalogStore.getState().findProduct('613000501')).toBeUndefined();
      expect(useCatalogStore.getState().findProduct('613000502')).toBeUndefined();
    });

    it('pulls catalog from /api/mobile/pull with auth headers and handles failures gracefully', async () => {
      const noCfg = await useCatalogStore.getState().pullCatalog('', '', 'dev-1');
      expect(noCfg.success).toBe(false);

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            products: [
              { id: 10, barcode: '613999', name: 'زيت إيليو', sellPriceCents: 65000 },
            ],
          },
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000/', 'tok-abc', 'dev-mobile-1');

      expect(res).toEqual({ success: true, count: 1 });
      expect(mockFetch).toHaveBeenCalledWith(
        'http://192.168.1.5:3000/api/mobile/pull?limit=2000',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Bearer tok-abc',
            'x-device-token': 'tok-abc',
            'x-device-id': 'dev-mobile-1',
          }),
        })
      );
      expect(useCatalogStore.getState().findProduct('613999')?.name).toBe('زيت إيليو');

      mockFetch.mockResolvedValueOnce({ ok: false, status: 401 });
      const failRes = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'bad-tok', 'dev-1');
      expect(failRes.success).toBe(false);
      expect(failRes.error).toContain('401');
    });

    it('[F-14] paginates across multiple /api/mobile/pull pages when hasMore is true', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            hasMore: true,
            nextCursor: { since: '2026-11-19 10:00:00', lastId: 2 },
            data: {
              products: [{ id: 1, barcode: 'PAGE1-01', name: 'منتج صفحة 1', sellPriceCents: 1000 }],
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            hasMore: false,
            nextCursor: { since: '2026-11-19 10:01:00', lastId: 3 },
            data: {
              products: [{ id: 2, barcode: 'PAGE2-01', name: 'منتج صفحة 2', sellPriceCents: 2000 }],
            },
          }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const res = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-mobile-1');

      expect(res).toEqual({ success: true, count: 2 });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(useCatalogStore.getState().findProduct('PAGE1-01')?.name).toBe('منتج صفحة 1');
      expect(useCatalogStore.getState().findProduct('PAGE2-01')?.name).toBe('منتج صفحة 2');
    });

    it('[W3] replaces stale deleted products and paginates with empty updated_at cursor using last_id', async () => {
      useCatalogStore.getState().setProducts([
        { id: 99, barcode: 'STALE-DEL-99', name: 'منتج قديم محذوف', sellPriceCents: 500 },
      ]);
      expect(useCatalogStore.getState().findProduct('STALE-DEL-99')).toBeDefined();

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            hasMore: true,
            nextCursor: { since: '', lastId: 101 },
            data: {
              products: [{ id: 101, barcode: 'LIVE-01', name: 'منتج حالي 1', sellPriceCents: 1500 }],
              deletedIds: [99],
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            hasMore: false,
            nextCursor: { since: '', lastId: 102 },
            data: {
              products: [{ id: 102, barcode: 'LIVE-02', name: 'منتج حالي 2', sellPriceCents: 2500 }],
            },
          }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const res = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-mobile-1');

      expect(res).toEqual({ success: true, count: 2 });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(String(mockFetch.mock.calls[1]?.[0])).toContain('last_id=101');
      expect(useCatalogStore.getState().findProduct('STALE-DEL-99')).toBeUndefined();
      expect(useCatalogStore.getState().findProduct('LIVE-01')?.name).toBe('منتج حالي 1');
      expect(useCatalogStore.getState().findProduct('LIVE-02')?.name).toBe('منتج حالي 2');
    });

    it('[P2-MOB-01] performs delta pull via server-timestamp syncCursorSince, merges updates, and prunes deletions', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            serverTime: '2026-12-07 10:00:00',
            hasMore: false,
            nextCursor: { since: '2026-12-07 09:59:00', lastId: 2 },
            data: {
              products: [
                {
                  id: 1,
                  barcode: 'P1-BC',
                  name: 'حليب قديم',
                  sellPriceCents: 12000,
                  updated_at: '2026-12-07 09:58:00',
                },
                {
                  id: 2,
                  barcode: 'P2-BC',
                  name: 'قهوة قديمة',
                  sellPriceCents: 45000,
                  updated_at: '2026-12-07 09:59:00',
                },
              ],
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            serverTime: '2026-12-07 10:05:00',
            hasMore: false,
            nextCursor: { since: '2026-12-07 10:04:00', lastId: 3 },
            data: {
              products: [
                {
                  id: 2,
                  barcode: 'P2-BC',
                  name: 'قهوة محدثة',
                  sellPriceCents: 48000,
                  updated_at: '2026-12-07 10:03:00',
                },
                {
                  id: 3,
                  barcode: 'P3-BC',
                  name: 'شاي جديد',
                  sellPriceCents: 22000,
                  updated_at: '2026-12-07 10:04:00',
                },
              ],
              deletedIds: [1],
              deletedBarcodes: ['P1-BC'],
            },
          }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const firstRes = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-mobile-1');
      expect(firstRes).toEqual({ success: true, count: 2 });
      expect(useCatalogStore.getState().lastSyncMode).toBe('full');
      expect(useCatalogStore.getState().syncCursorSince).toBe('2026-12-07 09:59:00');
      expect(String(mockFetch.mock.calls[0]?.[0])).not.toContain('since=');

      const secondRes = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-mobile-1');
      expect(secondRes).toEqual({ success: true, count: 2 });
      expect(useCatalogStore.getState().lastSyncMode).toBe('delta');
      expect(useCatalogStore.getState().syncCursorSince).toBe('2026-12-07 10:04:00');

      const secondUrl = new URL(String(mockFetch.mock.calls[1]?.[0]));
      expect(secondUrl.searchParams.get('since')).toBe('2026-12-07 09:59:00');
      expect(useCatalogStore.getState().findProduct('P1-BC')).toBeUndefined();
      expect(useCatalogStore.getState().findProduct('P2-BC')?.name).toBe('قهوة محدثة');
      expect(useCatalogStore.getState().findProduct('P2-BC')?.sellPriceCents).toBe(48000);
      expect(useCatalogStore.getState().findProduct('P3-BC')?.name).toBe('شاي جديد');
    });

    it('[P2-MOB-01] forces full catalog replacement when fullSync: true is passed despite existing cursor', async () => {
      useCatalogStore.setState({
        productsByBarcode: {
          'ORPHAN-1': { id: 99, barcode: 'ORPHAN-1', name: 'منتج يتيم', sellPriceCents: 1000 },
        },
        syncCursorSince: '2026-12-07 10:00:00',
        lastUpdated: '2026-12-07T10:00:00.000Z',
      });

      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          serverTime: '2026-12-07 11:00:00',
          hasMore: false,
          nextCursor: { since: '2026-12-07 10:59:00', lastId: 5 },
          data: {
            products: [
              { id: 5, barcode: 'FRESH-5', name: 'منتج رسمي', sellPriceCents: 5000 },
            ],
          },
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-mobile-1', { fullSync: true });

      expect(res).toEqual({ success: true, count: 1 });
      const callUrl = new URL(String(mockFetch.mock.calls[0]?.[0]));
      expect(callUrl.searchParams.has('since')).toBe(false);
      expect(useCatalogStore.getState().lastSyncMode).toBe('full');
      expect(useCatalogStore.getState().syncCursorSince).toBe('2026-12-07 10:59:00');
      expect(useCatalogStore.getState().findProduct('ORPHAN-1')).toBeUndefined();
      expect(useCatalogStore.getState().findProduct('FRESH-5')?.name).toBe('منتج رسمي');
    });

    it('[P2-MOB-01] configures expo-camera plugin in mobile/app.json, EAS APK profile in mobile/eas.json, and ADR-MOBILE-BUILD-01', () => {
      const mobileRoot = path.resolve(__dirname, '..', '..');
      const repoRoot = path.resolve(mobileRoot, '..');
      const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
      const plugins = appJson.expo?.plugins || [];
      const cameraPlugin = plugins.find(
        (p: unknown) =>
          p === 'expo-camera' || (Array.isArray(p) && p[0] === 'expo-camera')
      );
      expect(cameraPlugin).toBeDefined();
      if (Array.isArray(cameraPlugin)) {
        expect(cameraPlugin[1]?.recordAudioAndroid).toBe(false);
      }

      const easJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8'));
      expect(easJson.build?.preview?.android?.buildType).toBe('apk');
      expect(easJson.build?.production?.android?.buildType).toBe('app-bundle');

      const decisions = fs.readFileSync(
        path.join(repoRoot, 'PROJECT_REFERENCE', '11_DECISIONS.md'),
        'utf8'
      );
      expect(decisions).toContain('ADR-MOBILE-BUILD-01');
    });
  });

  describe('syncService (pushUnsyncedItems & sendLiveBarcodeScan)', () => {
    it('pushes unsynced counts to /api/mobile/push and marks them as synced', async () => {
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'mobile-secret-tok',
        deviceId: 'scanner-1',
      });
      useInventoryStore.getState().addItem('123456', 7);

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal('fetch', mockFetch);

      await pushUnsyncedItems();

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'http://192.168.1.10:3000/api/mobile/push',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer mobile-secret-tok',
            'x-device-token': 'mobile-secret-tok',
          }),
        })
      );
      expect(useInventoryStore.getState().scannedItems[0]?.isSynced).toBe(true);
    });

    it('[F-02] preserves item.timestamp in created_at when pushing offline scans later', async () => {
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'mobile-secret-tok',
        deviceId: 'scanner-1',
      });
      const oldScanIso = '2026-11-19T10:00:00.000Z';
      useInventoryStore.setState({
        scannedItems: [
          {
            id: 'scan-old-1',
            barcode: '123456',
            quantity: 3,
            timestamp: oldScanIso,
            isSynced: false,
          },
        ],
      });

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal('fetch', mockFetch);

      await pushUnsyncedItems();

      const bodyArg = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
      expect(bodyArg.events[0].created_at).toBe(Math.floor(Date.parse(oldScanIso) / 1000));
    });

    it('returns explicit failure result on HTTP error or unconfigured state without marking synced', async () => {
      const unconfigured = await pushUnsyncedItems();
      expect(unconfigured.ok).toBe(false);
      expect(unconfigured.error).toBeTruthy();

      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'mobile-secret-tok',
        deviceId: 'scanner-1',
      });
      useInventoryStore.getState().addItem('123456', 4);

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
      const failRes = await pushUnsyncedItems();
      expect(failRes.ok).toBe(false);
      expect(failRes.syncedCount).toBe(0);
      expect(failRes.error).toContain('503');
      expect(useInventoryStore.getState().scannedItems[0]?.isSynced).toBe(false);
    });

    it('chunks pushUnsyncedItems into batches of 500 and preserves partial progress on batch failure', async () => {
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'mobile-batch-tok',
        deviceId: 'scanner-batch',
      });

      const items = Array.from({ length: 502 }, (_, idx) => ({
        id: `scan-batch-${idx}`,
        barcode: `BC-${idx}`,
        quantity: 1,
        timestamp: '2026-12-07T00:00:00.000Z',
        isSynced: false,
      }));
      useInventoryStore.setState({ scannedItems: items });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: false, status: 502 });
      vi.stubGlobal('fetch', mockFetch);

      const partialFail = await pushUnsyncedItems();
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body)).events).toHaveLength(500);
      expect(JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body)).events).toHaveLength(2);
      expect(partialFail.ok).toBe(false);
      expect(partialFail.syncedCount).toBe(500);
      expect(useInventoryStore.getState().scannedItems.filter(i => i.isSynced)).toHaveLength(500);

      // Retry pushes only the remaining 2 items
      mockFetch.mockResolvedValueOnce({ ok: true });
      const retrySuccess = await pushUnsyncedItems();
      expect(retrySuccess).toEqual({ ok: true, syncedCount: 2 });
      expect(JSON.parse(String(mockFetch.mock.calls[2]?.[1]?.body)).events).toHaveLength(2);
      expect(useInventoryStore.getState().scannedItems.every(i => i.isSynced)).toBe(true);
    });

    it('sends live barcode scans and handles found, unknown, unconfigured and network error states', async () => {
      const emptyScan = await sendLiveBarcodeScan('   ');
      expect(emptyScan.ok).toBe(false);

      const unconfigured = await sendLiveBarcodeScan('613001');
      expect(unconfigured.ok).toBe(false);

      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'tok-live',
        deviceId: 'scanner-live',
      });

      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, product: { name: 'قهوة أروما' } }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const foundRes = await sendLiveBarcodeScan('613001');
      expect(foundRes.ok).toBe(true);
      expect(foundRes.found).toBe(true);
      expect(foundRes.productName).toBe('قهوة أروما');
      expect(mockFetch).toHaveBeenCalledWith(
        'http://192.168.1.10:3000/api/mobile/live-scan',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer tok-live',
            'x-device-token': 'tok-live',
            'x-device-id': 'scanner-live',
          }),
        })
      );
      const liveScanBody = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
      expect(liveScanBody).toEqual({
        device_id: 'scanner-live',
        barcode: '613001',
      });
      expect(liveScanBody.token).toBeUndefined();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      });
      const unknownRes = await sendLiveBarcodeScan('999000');
      expect(unknownRes.ok).toBe(true);
      expect(unknownRes.found).toBe(false);

      mockFetch.mockRejectedValueOnce(new Error('Network down'));
      const errRes = await sendLiveBarcodeScan('613001');
      expect(errRes.ok).toBe(false);
    });

    it('sends phone OCR invoice image or text with unified x-device-id and x-device-token headers', async () => {
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'tok-ocr',
        deviceId: 'phone-ocr-1',
      });

      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          items: {
            meta: { supplierName: 'مؤسسة الفجر' },
            products: [{ name: 'سكر', qty: 10 }],
          },
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await sendPhoneOcrInvoice({ imageBase64: 'AAA=' });
      expect(res.ok).toBe(true);
      expect(res.productCount).toBe(1);
      expect(res.supplierName).toBe('مؤسسة الفجر');
      expect(mockFetch).toHaveBeenCalledWith(
        'http://192.168.1.10:3000/api/phone/ocr',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer tok-ocr',
            'x-device-token': 'tok-ocr',
            'x-device-id': 'phone-ocr-1',
          }),
        })
      );
    });

    it('[MOB-03] passes AbortSignal to fetch and fails cleanly when request times out', async () => {
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.10:3000',
        apiToken: 'tok-timeout',
        deviceId: 'scanner-timeout',
      });
      useInventoryStore.getState().addItem('123456', 2);

      vi.useFakeTimers();
      try {
        const mockFetch = vi.fn((_url: string, init?: RequestInit) => {
          expect(init?.signal).toBeDefined();
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          });
        });
        vi.stubGlobal('fetch', mockFetch);

        const pushPromise = pushUnsyncedItems();
        await vi.advanceTimersByTimeAsync(15_001);
        const result = await pushPromise;

        expect(result.ok).toBe(false);
        expect(result.error).toContain('Timeout');
        expect(useInventoryStore.getState().scannedItems[0]?.isSynced).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('useSettingsStore', () => {
    it('tracks configuration completeness properly', () => {
      expect(useSettingsStore.getState().isConfigured()).toBe(false);
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.15:3000',
        apiToken: 'tok',
      });
      expect(useSettingsStore.getState().isConfigured()).toBe(true);
      useSettingsStore.getState().clearSettings();
      expect(useSettingsStore.getState().isConfigured()).toBe(false);
    });

    it('[F-14] never writes apiToken into plaintext AsyncStorage and hydrates from SecureStoreDriver', async () => {
      const vault = new Map<string, string>();
      registerSecureStoreDriver({
        getItemAsync: async k => vault.get(k) ?? null,
        setItemAsync: async (k, v) => {
          vault.set(k, v);
        },
        deleteItemAsync: async k => {
          vault.delete(k);
        },
      });

      try {
        useSettingsStore.getState().setSettings({
          serverUrl: 'http://192.168.1.99:3000',
          apiToken: 'super-secret-device-tok',
          deviceId: 'scanner-sec-1',
        });
        await Promise.resolve();

        const rawAsync = memStorage.get('pos-settings-storage') || '';
        expect(rawAsync).not.toContain('super-secret-device-tok');
        expect(rawAsync).toContain('http://192.168.1.99:3000');

        // Simulate app restart with cleared Zustand token memory
        useSettingsStore.setState({ apiToken: null });
        const hydrated = await useSettingsStore.getState().hydrateSecureToken();
        expect(hydrated).toBe('super-secret-device-tok');
        expect(useSettingsStore.getState().apiToken).toBe('super-secret-device-tok');

        useSettingsStore.getState().clearSettings();
        await Promise.resolve();
        expect(vault.size).toBe(0);
      } finally {
        registerSecureStoreDriver(null);
      }
    });

    it('[Wave 8] persists and hydrates apiToken natively via expo-secure-store and migrates legacy AsyncStorage token', async () => {
      // 1. Direct persistence via expo-secure-store without custom test driver
      useSettingsStore.getState().setSettings({
        serverUrl: 'http://192.168.1.50:3000',
        apiToken: 'expo-keystore-token-123',
        deviceId: 'scanner-native-1',
      });
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(secureStoreVault.get(SECURE_TOKEN_KEY)).toBe('expo-keystore-token-123');
      const storedSettings = memStorage.get('pos-settings-storage') || '';
      expect(storedSettings).not.toContain('expo-keystore-token-123');

      // Simulate cold app restart
      useSettingsStore.setState({ apiToken: null });
      const loaded = await useSettingsStore.getState().hydrateSecureToken();
      expect(loaded).toBe('expo-keystore-token-123');
      expect(useSettingsStore.getState().apiToken).toBe('expo-keystore-token-123');

      useSettingsStore.getState().clearSettings();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(secureStoreVault.has(SECURE_TOKEN_KEY)).toBe(false);

      // 2. Legacy upgrade migration: scrub old plaintext apiToken out of AsyncStorage into SecureStore
      useSettingsStore.setState({ apiToken: null });
      await new Promise(resolve => setTimeout(resolve, 10));
      memStorage.set(
        'pos-settings-storage',
        JSON.stringify({
          state: {
            serverUrl: 'http://192.168.1.55:3000',
            apiToken: 'legacy-plaintext-tok',
            deviceId: 'scanner-legacy',
          },
          version: 0,
        })
      );
      const migrated = await useSettingsStore.getState().hydrateSecureToken();
      expect(migrated).toBe('legacy-plaintext-tok');
      expect(secureStoreVault.get(SECURE_TOKEN_KEY)).toBe('legacy-plaintext-tok');
      const cleanedAsync = JSON.parse(memStorage.get('pos-settings-storage') || '{}');
      expect(cleanedAsync.state.apiToken).toBeUndefined();
      expect(cleanedAsync.state.serverUrl).toBe('http://192.168.1.55:3000');
    });

    it('[R-04] handles native expo-secure-store Keystore errors gracefully without throwing', async () => {
      mockSecureGetItem.mockRejectedValueOnce(new Error('Keystore invalidated'));
      const hydratedOnError = await useSettingsStore.getState().hydrateSecureToken();
      expect(hydratedOnError).toBeNull();
      expect(mockSecureDeleteItem).toHaveBeenCalled();

      mockSecureSetItem.mockRejectedValueOnce(new Error('Keystore locked'));
      await expect(saveSecureToken('mem-fallback-tok')).resolves.toBeUndefined();

      mockSecureGetItem.mockRejectedValueOnce(new Error('Keystore locked'));
      const loadedFallback = await loadSecureToken();
      expect(loadedFallback).toBe('mem-fallback-tok');
    });
  });

  describe('Mobile Theme Palette & Dark Mode Harmony (Wave 12)', () => {
    it('provides high-contrast semantic tokens for both light and dark modes', () => {
      const light = getMobilePalette('light');
      const dark = getMobilePalette('dark');
      const fallback = getMobilePalette('unspecified');

      expect(light.isDark).toBe(false);
      expect(light.bg).toBe('#f8fafc');
      expect(light.surface).toBe('#ffffff');
      expect(light.text).toBe('#0f172a');

      expect(dark.isDark).toBe(true);
      expect(dark.bg).toBe('#09090b');
      expect(dark.surface).toBe('#18181b');
      expect(dark.text).toBe('#f4f4f5');
      expect(dark.bg).not.toBe(dark.text);

      expect(fallback.isDark).toBe(false);
    });
  });

  describe('Wave A: Mobile Offline Scale & Pack Barcode Resolution', () => {
    it('resolves EAN-13 scale weight/price, wholesaleBarcode, and custom packTiers offline', () => {
      useCatalogStore.getState().setProducts([
        {
          id: 101,
          barcode: '00123',
          name: 'جبن أبيض ميزان',
          sellPriceCents: 120000,
          category: 'أجبان',
        },
        {
          id: 102,
          barcode: '61380001',
          wholesaleBarcode: '61380012',
          unitsPerPack: 12,
          name: 'ماء معدني 1.5 لتر',
          sellPriceCents: 4000,
          wholesalePriceCents: 3500,
          packTiers: [
            { barcode: '61380006', label: 'ربطة 6', units: 6, unitPriceCents: 3800 },
          ],
          category: 'مشروبات',
        },
      ]);

      const store = useCatalogStore.getState();

      // 1. Weight prefix 21, PLU 00123, 00500g = 0.5 kg
      const scaleWeight = store.resolveScannedBarcode('2100123005000');
      expect(scaleWeight?.product.id).toBe(101);
      expect(scaleWeight?.isScale).toBe(true);
      expect(scaleWeight?.qty).toBe(0.5);

      // 2. Price prefix 22, PLU 00123, 00600 DZD = 0.5 kg (600 / 1200)
      const scalePrice = store.resolveScannedBarcode('2200123006000');
      expect(scalePrice?.product.id).toBe(101);
      expect(scalePrice?.isScale).toBe(true);
      expect(scalePrice?.qty).toBe(0.5);
      expect(scalePrice?.totalPriceCents).toBe(60000);

      // 3. Wholesale carton barcode -> qty = unitsPerPack (12)
      const packWholesale = store.resolveScannedBarcode('61380012');
      expect(packWholesale?.product.id).toBe(102);
      expect(packWholesale?.qty).toBe(12);
      expect(packWholesale?.packLabel).toBe('كرتون ×12');

      // 4. Custom packTier -> qty = 6, label = ربطة 6
      const pack6 = store.resolveScannedBarcode('61380006');
      expect(pack6?.product.id).toBe(102);
      expect(pack6?.qty).toBe(6);
      expect(pack6?.packLabel).toBe('ربطة 6');
    });
  });

  describe('Scale P0: Normalized Sharded AsyncStorage Persistence', () => {
    it('stores deduplicated canonical products across bounded shards and only writes dirty shards on delta sync', async () => {
      const initialProducts = Array.from({ length: 40 }, (_, i) => ({
        id: i + 1,
        barcode: `613100${String(i + 1).padStart(4, '0')}`,
        wholesaleBarcode: `613200${String(i + 1).padStart(4, '0')}`,
        additionalBarcodes: [`613300${String(i + 1).padStart(4, '0')}`],
        name: `صنف شريحة ${i + 1}`,
        sellPriceCents: 10000 + i * 100,
        updated_at: '2026-12-09 10:00:00',
      }));

      useCatalogStore.getState().setProducts(initialProducts);
      await vi.waitFor(() => {
        const metaRaw = memStorage.get(CATALOG_META_STORAGE_KEY);
        expect(metaRaw).toBeDefined();
        const meta = JSON.parse(metaRaw!) as { activeShards?: number[] };
        expect((meta.activeShards ?? []).length).toBeGreaterThan(1);
      });

      // Single-key monolithic blob is not used
      expect(memStorage.has(LEGACY_CATALOG_STORAGE_KEY)).toBe(false);

      const shardKeys = Array.from(memStorage.keys()).filter(k =>
        k.startsWith(CATALOG_SHARD_KEY_PREFIX)
      );
      expect(shardKeys.length).toBeGreaterThan(1);

      // Verify each product appears once in shard storage rather than duplicated across 3 barcode keys
      let totalPersistedProducts = 0;
      for (const key of shardKeys) {
        const chunk = JSON.parse(memStorage.get(key) || '[]') as Array<{ id: number }>;
        totalPersistedProducts += chunk.length;
      }
      expect(totalPersistedProducts).toBe(40);

      // Delta sync modifying only product id=1 must write only meta + 1 dirty shard
      mockAsyncSetItem.mockClear();

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            success: true,
            serverTime: '2026-12-09 10:05:00',
            hasMore: false,
            nextCursor: { since: '2026-12-09 10:04:00', lastId: 1 },
            data: {
              products: [
                {
                  id: 1,
                  barcode: '6131000001',
                  wholesaleBarcode: '6132000001',
                  additionalBarcodes: ['6133000001'],
                  name: 'صنف شريحة 1 محدث',
                  sellPriceCents: 19900,
                  updated_at: '2026-12-09 10:04:00',
                },
              ],
            },
          }),
        })
      );

      useCatalogStore.setState({ syncCursorSince: '2026-12-09 10:00:00' });
      const pullRes = await useCatalogStore
        .getState()
        .pullCatalog('http://192.168.1.5:3000', 'tok-abc', 'dev-1');
      expect(pullRes).toEqual({ success: true, count: 1 });

      await vi.waitFor(() => {
        const writtenShardCalls = mockAsyncSetItem.mock.calls.filter(([k]) =>
          k.startsWith(CATALOG_SHARD_KEY_PREFIX)
        );
        expect(writtenShardCalls.length).toBe(1);
      });
    });

    it('migrates legacy single-key AsyncStorage catalog data and hydrates v2 sharded storage', async () => {
      // Flush pending persist writes triggered by beforeEach store reset before seeding legacy storage
      await new Promise(resolve => setTimeout(resolve, 0));
      memStorage.clear();

      const storage = createShardedCatalogStorage();
      const legacySnapshot = {
        state: {
          productsByBarcode: {
            '777001': {
              id: 777,
              barcode: '777001',
              additionalBarcodes: ['777002'],
              name: 'منتج قديم مهاجر',
              sellPriceCents: 25000,
            },
            '777002': {
              id: 777,
              barcode: '777001',
              additionalBarcodes: ['777002'],
              name: 'منتج قديم مهاجر',
              sellPriceCents: 25000,
            },
          },
          lastUpdated: '2026-12-01T10:00:00.000Z',
          syncCursorSince: '2026-12-01 09:59:00',
          lastSyncMode: 'full',
        },
        version: 0,
      };

      memStorage.set(LEGACY_CATALOG_STORAGE_KEY, JSON.stringify(legacySnapshot));

      const hydratedRaw = await storage.getItem(LEGACY_CATALOG_STORAGE_KEY);
      expect(hydratedRaw).not.toBeNull();
      const hydrated = JSON.parse(hydratedRaw!) as {
        state: { productsByBarcode: Record<string, { name: string }> };
      };
      expect(hydrated.state.productsByBarcode['777002']?.name).toBe('منتج قديم مهاجر');

      // Writing back migrates to v2 shards and deletes the legacy monolithic key
      await storage.setItem(LEGACY_CATALOG_STORAGE_KEY, hydratedRaw!);
      expect(memStorage.has(LEGACY_CATALOG_STORAGE_KEY)).toBe(false);
      expect(memStorage.has(CATALOG_META_STORAGE_KEY)).toBe(true);

      const roundTrippedRaw = await storage.getItem(LEGACY_CATALOG_STORAGE_KEY);
      const roundTripped = JSON.parse(roundTrippedRaw!) as {
        state: { productsByBarcode: Record<string, { name: string }> };
      };
      expect(roundTripped.state.productsByBarcode['777001']?.name).toBe('منتج قديم مهاجر');
      expect(roundTripped.state.productsByBarcode['777002']?.name).toBe('منتج قديم مهاجر');
    });
  });
});
