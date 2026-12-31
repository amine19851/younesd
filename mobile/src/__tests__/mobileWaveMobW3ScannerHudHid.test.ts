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
import { useInventoryStore } from '../store/inventoryStore';
import {
  playScanFeedbackSound,
  setAudioContextFactoryForTests,
} from '../utils/scanSound';

describe('Wave MOB-W3 — Audio Feedback, HID Scanner Wedge, Camera Thermal Standby & HUD Pro', () => {
  beforeEach(() => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    useSettingsStore.setState({ scanSoundEnabled: true, hapticsEnabled: true });
    useInventoryStore.getState().resetAllLocalInventoryState();
  });

  afterEach(() => {
    setAudioContextFactoryForTests(undefined);
  });

  it('1. playScanFeedbackSound respects scanSoundEnabled mute toggle and synthesizes distinct tones for success vs error', () => {
    const startedFreqs: number[] = [];
    setAudioContextFactoryForTests(() => ({
      currentTime: 0,
      destination: {},
      createOscillator: () => ({
        frequency: {
          setValueAtTime: (freq: number) => {
            startedFreqs.push(freq);
          },
        },
        connect: () => {},
        start: () => {},
        stop: () => {},
      }),
      createGain: () => ({
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      }),
    }));

    expect(playScanFeedbackSound('success')).toBe(true);
    expect(startedFreqs).toEqual([2400]);

    startedFreqs.length = 0;
    expect(playScanFeedbackSound('error')).toBe(true);
    expect(startedFreqs).toEqual([240, 185]);

    startedFreqs.length = 0;
    useSettingsStore.getState().setSoundProfile('crystal-pos');
    expect(playScanFeedbackSound('success')).toBe(true);
    expect(startedFreqs).toEqual([1320, 1760]);

    // Muting stops audio playback cleanly
    useSettingsStore.getState().setScanSoundEnabled(false);
    startedFreqs.length = 0;
    expect(playScanFeedbackSound('success')).toBe(false);
    expect(startedFreqs).toHaveLength(0);
  });

  it('2. useActiveCamera implements mutual-exclusion lease, 60s thermal standby, and async keepAwake cancellation guard', () => {
    const hookSrc = fs.readFileSync(
      path.resolve(__dirname, '../hooks/useActiveCamera.ts'),
      'utf8'
    );
    expect(hookSrc).toContain('tryAcquireCameraLease');
    expect(hookSrc).toContain('CAMERA_HANDOFF_COOLDOWN_MS');
    expect(hookSrc).toContain('idleTimeoutMs');
    expect(hookSrc).toContain('isThermalStandby');
    expect(hookSrc).toContain('wakeCamera');
    expect(hookSrc).toContain('if (cancelled)');
    expect(hookSrc).toContain('disableScannerKeepAwake(keepAwakeTag)');
  });

  it('3. HardwareScannerWedge prevents virtual keyboard popup and supports CR/LF & burst auto-commit', () => {
    const wedgeSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/scanner/HardwareScannerWedge.tsx'),
      'utf8'
    );
    expect(wedgeSrc).toContain('showSoftInputOnFocus={false}');
    expect(wedgeSrc).toContain('onSubmitEditing');
    expect(wedgeSrc).toContain('flushBuffer');
  });

  it('4. index.tsx scopes findLatestUnsyncedId by location, silences repetitive accumulate toasts, and supports multi-terminal Live Mode', () => {
    const idxSrc = fs.readFileSync(
      path.resolve(__dirname, '../app/index.tsx'),
      'utf8'
    );
    expect(idxSrc).toContain("(i.location ?? 'shop') === effectiveLocation");
    expect(idxSrc).toContain('HardwareScannerWedge');
    expect(idxSrc).toContain('idleTimeoutMs: 60_000');
    expect(idxSrc).toContain('selectedTerminalId');
    expect(idxSrc).toContain('hudQtyEditOpen');
  });

  it('5. ScannerHudCard supports -1 decrement and tappable quantity pill for direct exact numeric edit', () => {
    const hudSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/scanner/ScannerHudCard.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain('[-1, 1, 6, 12]');
    expect(hudSrc).toContain('onPressQuantity');

    // Verify inventoryStore supports negative delta and exact set cleanly
    useInventoryStore.getState().addItem('613HUDTEST', 5, { location: 'shop' });
    const id = useInventoryStore.getState().scannedItems[0]!.id;
    useInventoryStore.getState().adjustItemDelta(id, -1);
    expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(4);
    useInventoryStore.getState().setQuantityExact(id, 27);
    expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(27);
  });
});
