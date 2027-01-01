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
  pullMobileConfig,
  sendLiveBarcodeScan,
  exchangePairingCode,
} from '../services/syncService';
import {
  classifyMobileAuthFailure,
  resolveOrGenerateDeviceId,
} from '../services/mobileAuthGuard';

describe('Mobile Wave M1-B Auth Guard & Temporary Pairing Exchange', () => {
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
      authError: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('generates a unique per-install deviceId instead of a static collision-prone default', () => {
    const first = resolveOrGenerateDeviceId(null);
    const second = resolveOrGenerateDeviceId(null);
    expect(first).toMatch(/^device-expo-[a-z0-9]+$/i);
    expect(second).toMatch(/^device-expo-[a-z0-9]+$/i);
    expect(first).not.toBe(second);
    expect(resolveOrGenerateDeviceId('device-expo-custom')).toBe('device-expo-custom');
  });

  it('clears stale token on 403 DEVICE_REVOKED across push/pull/config while preserving unsynced field counts', async () => {
    useSettingsStore.getState().setSettings({
      serverUrl: 'http://192.168.1.30:3000',
      apiToken: 'revoked-secret-token',
      deviceId: 'device-expo-revoked',
    });
    useInventoryStore.getState().addItem('613000555', 6);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({
          success: false,
          code: 'DEVICE_REVOKED',
          error: 'Device pairing was revoked',
        }),
      })
    );

    const pushRes = await pushUnsyncedItems();
    expect(pushRes.ok).toBe(false);
    expect(pushRes.authCode).toBe('DEVICE_REVOKED');

    // Token MUST be cleared so device knows it must re-pair, while local counts stay intact!
    expect(useSettingsStore.getState().apiToken).toBeNull();
    expect(useSettingsStore.getState().authError?.status).toBe('revoked');
    expect(useInventoryStore.getState().scannedItems).toHaveLength(1);
    expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(6);
    expect(useInventoryStore.getState().scannedItems[0]?.isSynced).toBe(false);

    // pullMobileConfig and pullCatalog also propagate authError instead of swallowing 403 silently
    useSettingsStore.getState().setSettings({ apiToken: 'revoked-secret-token' });
    await pullMobileConfig();
    expect(useSettingsStore.getState().authError?.status).toBe('revoked');
    expect(useSettingsStore.getState().apiToken).toBeNull();
  });

  it('keeps apiToken and unsynced counts intact on 403 DEVICE_BLOCKED and surfaces reactive alert state', async () => {
    useSettingsStore.getState().setSettings({
      serverUrl: 'http://192.168.1.30:3000',
      apiToken: 'blocked-valid-token',
      deviceId: 'device-expo-blocked',
    });
    useInventoryStore.getState().addItem('613000777', 4);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({
          success: false,
          code: 'DEVICE_BLOCKED',
          error: 'Device is blocked by administrator',
        }),
      })
    );

    const scanRes = await sendLiveBarcodeScan('613000777');
    expect(scanRes.ok).toBe(false);
    expect(useSettingsStore.getState().apiToken).toBe('blocked-valid-token');
    expect(useSettingsStore.getState().authError?.status).toBe('blocked');
    expect(useInventoryStore.getState().scannedItems).toHaveLength(1);
  });

  it('exchanges a temporary pairing code via POST /api/mobile/pair/exchange and stores permanent token in settings', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        device_id: 'device-expo-a1b2',
        device_name: 'جهاز المخزن الجديد',
        token: 'permanent-hmac-backed-token',
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const exRes = await exchangePairingCode({
      serverUrl: 'http://192.168.1.30:3000/',
      pairingCode: 'PAIR-1234-ABCD',
      deviceId: 'device-expo-a1b2',
      deviceName: 'جهاز المخزن الجديد',
    });

    expect(exRes.ok).toBe(true);
    expect(exRes.token).toBe('permanent-hmac-backed-token');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://192.168.1.30:3000/api/mobile/pair/exchange',
      expect.objectContaining({ method: 'POST' })
    );
    expect(useSettingsStore.getState().serverUrl).toBe('http://192.168.1.30:3000');
    expect(useSettingsStore.getState().deviceId).toBe('device-expo-a1b2');
    expect(useSettingsStore.getState().apiToken).toBe('permanent-hmac-backed-token');
    expect(useSettingsStore.getState().authError).toBeNull();
  });

  it('ignores AI_* error codes on 401/403 so missing/invalid Gemini keys never trigger device logout', () => {
    const missingKey = classifyMobileAuthFailure(401, {
      code: 'AI_KEY_MISSING',
      error: 'لم يتم تكوين مفتاح Gemini',
    });
    expect(missingKey.handled).toBe(false);

    const upstreamAuth = classifyMobileAuthFailure(403, {
      code: 'AI_AUTH_ERROR',
      error: 'مفتاح Gemini غير صالح',
    });
    expect(upstreamAuth.handled).toBe(false);
  });
});
