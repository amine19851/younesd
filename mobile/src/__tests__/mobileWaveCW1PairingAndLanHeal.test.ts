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
    getAllKeys: vi.fn(async () => Array.from(asyncStore.keys())),
    multiRemove: vi.fn(async (keys: string[]) => {
      keys.forEach(k => asyncStore.delete(k));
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

import {
  isPairingQrString,
  normalizeServerOriginUrl,
  parseMobileQrPayload,
} from '../utils/pairingQr';
import {
  buildOrderedProbeOctets,
  discoverMovedLanServer,
  extractPrivateLanSubnet,
  resetLanDiscoveryStateForTests,
} from '../services/lanDiscovery';
import { useSettingsStore } from '../store/settingsStore';

describe('Wave CW-1 — Smart QR Parsing & Zero-Touch LAN DHCP Auto-Heal', () => {
  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    resetLanDiscoveryStateForTests();
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.15:3000',
      apiToken: 'tok-cw1-secret',
      deviceId: 'dev-cw1-phone',
      serverFingerprint: 'abcdef0123456789',
      authError: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects /download-app APK QR codes so they NEVER corrupt serverUrl', () => {
    const res = parseMobileQrPayload('http://192.168.1.50:3000/download-app');
    expect(res.kind).toBe('rejected');
    if (res.kind === 'rejected') {
      expect(res.reason).toBe('apk_download_qr');
    }
  });

  it('normalizes URL-only QR payloads strictly to origin and rejects public HTTP URLs', () => {
    expect(normalizeServerOriginUrl('http://192.168.1.50:3000/api/health?x=1')).toBe(
      'http://192.168.1.50:3000'
    );

    const lanUrl = parseMobileQrPayload('http://192.168.1.50:3000/some/path');
    expect(lanUrl).toEqual({ kind: 'server_url_only', serverUrl: 'http://192.168.1.50:3000' });

    const pubHttp = parseMobileQrPayload('http://shop.example.com:3000');
    expect(pubHttp.kind).toBe('rejected');
    if (pubHttp.kind === 'rejected') {
      expect(pubHttp.reason).toBe('insecure_url');
    }
  });

  it('detects pairing v2 QR payloads for universal viewfinder interception', () => {
    const payload = JSON.stringify({
      type: 'younespos-mobile-pairing-v2',
      serverUrl: 'http://192.168.1.40:3000/extra',
      deviceId: 'device-expo-abc123',
      deviceName: 'هاتف المستودع',
      pairingCode: 'PAIR-AB12-CD3456',
    });
    expect(isPairingQrString(payload)).toBe(true);
    expect(isPairingQrString('6130001234567')).toBe(false);

    const parsed = parseMobileQrPayload(payload);
    expect(parsed).toEqual({
      kind: 'pairing_v2',
      serverUrl: 'http://192.168.1.40:3000',
      deviceId: 'device-expo-abc123',
      deviceName: 'هاتف المستودع',
      pairingCode: 'PAIR-AB12-CD3456',
    });
  });

  it('extracts private RFC1918 LAN subnet only and orders nearby octets first', () => {
    expect(extractPrivateLanSubnet('http://192.168.1.15:3000')).toEqual({
      subnetPrefix: '192.168.1',
      port: 3000,
      currentHostOctet: 15,
    });
    expect(extractPrivateLanSubnet('https://shop.example.com')).toBeNull();
    expect(extractPrivateLanSubnet('http://8.8.8.8:3000')).toBeNull();

    const octets = buildOrderedProbeOctets(15, 10);
    expect(octets).not.toContain(15);
    expect(octets[0]).toBe(16);
    expect(octets[1]).toBe(14);
  });

  it('auto-discovers moved PC LAN IP matching token + serverFingerprint and updates settingsStore', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input === 'http://192.168.1.18:3000/api/mobile/verify') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            verified: true,
            serverFingerprint: 'wrong-server-fp00',
          }),
        } as unknown as Response;
      }
      if (input === 'http://192.168.1.22:3000/api/mobile/verify') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            verified: true,
            serverFingerprint: 'abcdef0123456789',
          }),
        } as unknown as Response;
      }
      throw new Error('ECONNREFUSED');
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await discoverMovedLanServer({
      timeoutMs: 250,
      concurrency: 12,
      maxHosts: 30,
      ignoreCooldown: true,
    });

    expect(res.found).toBe(true);
    expect(res.serverUrl).toBe('http://192.168.1.22:3000');
    expect(useSettingsStore.getState().serverUrl).toBe('http://192.168.1.22:3000');
  });
});
