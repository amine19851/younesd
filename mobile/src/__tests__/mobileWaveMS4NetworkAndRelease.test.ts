import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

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

import {
  DEFAULT_LAN_PROBE_CONCURRENCY,
  discoverMovedLanServer,
  resetLanDiscoveryStateForTests,
} from '../services/lanDiscovery';
import { useNetworkStatusStore } from '../services/networkMonitor';
import { useSettingsStore } from '../store/settingsStore';

const mobileRoot = path.resolve(__dirname, '../..');

describe('Wave MS-4 — Smart Early-Cancel LAN Discovery, Sync Safety & v1.3.1 (vc6)', () => {
  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    resetLanDiscoveryStateForTests();
    useNetworkStatusStore.setState({
      isConnected: true,
      isInternetReachable: true,
      connectionType: 'wifi',
    });
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.15:3000',
      apiToken: 'tok-ms4',
      deviceId: 'dev-ms4',
      serverFingerprint: 'fp1234567890abcd',
      authError: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('skips LAN probing immediately with 0 fetch calls when offline or on cellular data', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // Offline
    useNetworkStatusStore.setState({
      isConnected: false,
      isInternetReachable: false,
      connectionType: 'none',
    });
    const offlineRes = await discoverMovedLanServer({ ignoreCooldown: true });
    expect(offlineRes).toEqual({ found: false, probedCount: 0 });
    expect(fetchMock).not.toHaveBeenCalled();

    // Cellular (4G/5G) — private LAN 192.168.x.x is unreachable
    useNetworkStatusStore.setState({
      isConnected: true,
      isInternetReachable: true,
      connectionType: 'cellular',
    });
    const cellRes = await discoverMovedLanServer({ ignoreCooldown: true });
    expect(cellRes).toEqual({ found: false, probedCount: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('immediately aborts slow dead-host probes once the real desktop responds', async () => {
    expect(DEFAULT_LAN_PROBE_CONCURRENCY).toBeLessThanOrEqual(12);

    let abortedSignals = 0;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === 'http://192.168.1.16:3000/api/mobile/verify') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            verified: true,
            serverFingerprint: 'fp1234567890abcd',
          }),
        });
      }
      // Simulate dead LAN hosts hanging until aborted
      return new Promise((_, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          abortedSignals += 1;
          reject(new Error('Aborted'));
          return;
        }
        sig?.addEventListener('abort', () => {
          abortedSignals += 1;
          reject(new Error('Aborted'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const started = Date.now();
    const res = await discoverMovedLanServer({
      timeoutMs: 3000, // deliberately long timeout to prove early abort fires immediately
      concurrency: 8,
      maxHosts: 20,
      ignoreCooldown: true,
    });
    const elapsedMs = Date.now() - started;

    expect(res.found).toBe(true);
    expect(res.serverUrl).toBe('http://192.168.1.16:3000');
    expect(elapsedMs).toBeLessThan(800);
    expect(abortedSignals).toBeGreaterThan(0);
  });

  it('hardens syncService push lock (no recursive activePushPromise reset) and Review screen outbox/location guards', () => {
    const syncSrc = fs.readFileSync(path.join(mobileRoot, 'src/services/syncService.ts'), 'utf8');
    expect(syncSrc).toContain('async function executeSinglePushAttempt');
    expect(syncSrc).not.toContain('activePushPromise = null;\n          return pushUnsyncedItems');

    const reviewSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/review.tsx'), 'utf8');
    expect(reviewSrc).toContain('getOutboxStats');
    expect(reviewSrc).toContain("item.location ?? 'shop'");
  });

  it('bumps mobile app version to 1.3.1 and Android versionCode to 6 consistently', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe('1.3.1');
    expect(appJson.expo.android.versionCode).toBe(6);
    expect(pkgJson.version).toBe('1.3.1');
  });
});
