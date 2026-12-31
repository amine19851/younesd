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

import { useSettingsStore } from '../store/settingsStore';
import { uploadMobileProductPhoto } from '../services/syncService';
import {
  playScanFeedbackSound,
  setAudioContextFactoryForTests,
  setNativePosBeepForTests,
} from '../utils/scanSound';

describe('Wave 5 — Native Android 0ms PosBeep & Walk-Aisle Product Photo Upload', () => {
  beforeEach(() => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-wave5',
      deviceId: 'dev-wave5',
      scanSoundEnabled: true,
      hapticsEnabled: true,
      authError: null,
      epochMismatch: null,
    });
  });

  afterEach(() => {
    setAudioContextFactoryForTests(undefined);
    setNativePosBeepForTests(undefined);
    vi.unstubAllGlobals();
  });

  it('1. dispatches playScanFeedbackSound to NativeModules.PosBeep when available and honors scanSoundEnabled', () => {
    const playMock = vi.fn();
    setAudioContextFactoryForTests(undefined);
    setNativePosBeepForTests({ play: playMock });

    expect(playScanFeedbackSound('success')).toBe(true);
    expect(playScanFeedbackSound('warning')).toBe(true);
    expect(playScanFeedbackSound('error')).toBe(true);
    expect(playMock.mock.calls).toEqual([['success'], ['warning'], ['error']]);

    useSettingsStore.getState().setScanSoundEnabled(false);
    playMock.mockClear();
    expect(playScanFeedbackSound('success')).toBe(false);
    expect(playMock).not.toHaveBeenCalled();
  });

  it('2. uploadMobileProductPhoto posts base64 image with device headers and returns WebP imageUrl', async () => {
    let calledUrl = '';
    let sentHeaders: Record<string, string> = {};
    let sentBody: Record<string, unknown> = {};

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calledUrl = url;
        sentHeaders = (init?.headers ?? {}) as Record<string, string>;
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            productId: 42,
            imageUrl: '/uploads/prod-1234567890abcdef.webp',
          }),
        };
      })
    );

    const res = await uploadMobileProductPhoto({
      productId: 42,
      imageBase64: '/9j/4AAQSkZJRg==',
      mimeType: 'image/jpeg',
    });

    expect(res.ok).toBe(true);
    expect(res.imageUrl).toBe('/uploads/prod-1234567890abcdef.webp');
    expect(calledUrl).toBe('http://192.168.1.50:3000/api/mobile/products/42/photo');
    expect(sentHeaders['x-device-id']).toBe('dev-wave5');
    expect(sentHeaders['x-device-token']).toBe('tok-wave5');
    expect(sentBody).toEqual({
      imageBase64: '/9j/4AAQSkZJRg==',
      mimeType: 'image/jpeg',
    });
  });

  it('3. WarehouseLookupTab and warehouse.tsx expose the walk-aisle photo capture button cleanly', () => {
    const tabSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/warehouse/WarehouseLookupTab.tsx'),
      'utf8'
    );
    const screenSrc = fs.readFileSync(
      path.resolve(__dirname, '../app/warehouse.tsx'),
      'utf8'
    );
    expect(tabSrc).toContain('تصوير وتحديث صورة المنتج');
    expect(tabSrc).toContain('onCaptureProductPhoto');
    expect(screenSrc).toContain('uploadMobileProductPhoto');
    expect(screenSrc).toContain('ImagePicker.launchCameraAsync');
  });

  it('4. AUD-360-1: PosBeepModule uses AudioTrack 16-bit 44.1kHz PCM with 20ms DAC pre-roll, @Keep, playWithProfile, and 5-screen coverage', () => {
    const hardening = require(path.resolve(__dirname, '../../plugins/withAndroidHardening.js')) as {
      buildPosBeepModuleKotlin: (pkg?: string) => string;
      buildPosBeepPackageKotlin: (pkg?: string) => string;
    };
    const kt = hardening.buildPosBeepModuleKotlin('com.younespos.mobile');
    expect(kt).toContain('AudioTrack.Builder()');
    expect(kt).toContain('SAMPLE_RATE = 44100');
    expect(kt).toContain('PRE_ROLL_SEC = 0.020');
    expect(kt).toContain('@Keep');
    expect(kt).toContain('fun playWithProfile(');
    expect(kt).toContain('2400.0');

    const pkgKt = hardening.buildPosBeepPackageKotlin('com.younespos.mobile');
    expect(pkgKt).toContain('@Keep');

    const profilePlayMock = vi.fn();
    setAudioContextFactoryForTests(undefined);
    setNativePosBeepForTests({ play: vi.fn(), playWithProfile: profilePlayMock });
    useSettingsStore.getState().setSoundProfile('zebra-laser');
    useSettingsStore.getState().setSoundVolume(85);
    expect(playScanFeedbackSound('checkout')).toBe(true);
    expect(profilePlayMock).toHaveBeenCalledWith('checkout', 'zebra-laser', 0.85);

    const ocrSrc = fs.readFileSync(path.resolve(__dirname, '../app/ocr.tsx'), 'utf8');
    const reviewSrc = fs.readFileSync(path.resolve(__dirname, '../app/review.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve(__dirname, '../app/settings.tsx'), 'utf8');
    expect(ocrSrc).toContain('playScanFeedbackSound');
    expect(reviewSrc).toContain('playScanFeedbackSound');
    expect(settingsSrc).toContain('playScanFeedbackSound');
    expect(settingsSrc).toContain('setSoundProfile');
    expect(settingsSrc).toContain('setSoundVolume');
  });
});
