import { useSettingsStore } from '../store/settingsStore';
import { triggerHaptic } from './haptics';

export type ScanSoundKind = 'success' | 'warning' | 'error';

interface MinimalOscillator {
  type?: string;
  frequency: { setValueAtTime: (freq: number, time: number) => void };
  connect: (dest: unknown) => void;
  start: (time?: number) => void;
  stop: (time?: number) => void;
}

interface MinimalGain {
  gain: {
    setValueAtTime: (val: number, time: number) => void;
    exponentialRampToValueAtTime?: (val: number, time: number) => void;
  };
  connect: (dest: unknown) => void;
}

export interface MinimalAudioContextLike {
  currentTime: number;
  destination: unknown;
  createOscillator: () => MinimalOscillator;
  createGain: () => MinimalGain;
}

type AudioContextFactory = () => MinimalAudioContextLike | null;
type NativePosBeepModule = { play?: (kind: ScanSoundKind) => void };

let testAudioFactory: AudioContextFactory | null | undefined;
let testNativePosBeep: NativePosBeepModule | null | undefined;
let cachedWebAudioCtx: MinimalAudioContextLike | null = null;
let cachedRnModule: {
  Platform?: { OS?: string };
  NativeModules?: { PosBeep?: NativePosBeepModule };
} | null | undefined;

export function setAudioContextFactoryForTests(factory: AudioContextFactory | null | undefined): void {
  testAudioFactory = factory;
  cachedWebAudioCtx = null;
}

export function setNativePosBeepForTests(mod: NativePosBeepModule | null | undefined): void {
  testNativePosBeep = mod;
}

function tryPlayNativeAndroidBeep(kind: ScanSoundKind): boolean {
  if (testNativePosBeep !== undefined) {
    if (typeof testNativePosBeep?.play === 'function') {
      try {
        testNativePosBeep.play(kind);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  try {
    if (cachedRnModule === undefined) {
      // Dynamic require keeps Node/Vitest unit runs free of react-native Flow syntax
      // while Metro statically bundles react-native on Android for 0ms native calls.
      cachedRnModule = require('react-native') as {
        Platform?: { OS?: string };
        NativeModules?: { PosBeep?: NativePosBeepModule };
      };
    }
    if (
      cachedRnModule?.Platform?.OS === 'android' &&
      typeof cachedRnModule?.NativeModules?.PosBeep?.play === 'function'
    ) {
      cachedRnModule.NativeModules.PosBeep.play(kind);
      return true;
    }
  } catch {
    cachedRnModule = null;
  }
  return false;
}

function resolveAudioContext(): MinimalAudioContextLike | null {
  if (testAudioFactory !== undefined) {
    return testAudioFactory ? testAudioFactory() : null;
  }
  if (cachedWebAudioCtx) return cachedWebAudioCtx;
  const g = globalThis as unknown as {
    AudioContext?: new () => MinimalAudioContextLike;
    webkitAudioContext?: new () => MinimalAudioContextLike;
  };
  const Ctor = g.AudioContext || g.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    cachedWebAudioCtx = new Ctor();
    return cachedWebAudioCtx;
  } catch {
    return null;
  }
}

function scheduleBeep(
  ctx: MinimalAudioContextLike,
  startOffsetSec: number,
  freqHz: number,
  durationSec: number,
  type: 'sine' | 'square' | 'triangle' = 'sine'
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const startAt = ctx.currentTime + startOffsetSec;
  osc.type = type;
  osc.frequency.setValueAtTime(freqHz, startAt);
  gain.gain.setValueAtTime(0.18, startAt);
  gain.gain.exponentialRampToValueAtTime?.(0.001, startAt + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + durationSec);
}

/**
 * Zero-dependency synthesized audio feedback for rapid warehouse & POS barcode scanning:
 * - `'success'`: crisp high-pitched double-harmonic confirmation beep (1040Hz, 65ms)
 * - `'warning'`: medium alert tone (560Hz, 90ms) for unknown/ghost barcodes
 * - `'error'`: double low buzz (260Hz x2) for rejected scans / network failures
 * Respects `settingsStore.scanSoundEnabled` and degrades safely with haptic confirmation on
 * runtimes without Web Audio.
 */
export function playScanFeedbackSound(kind: ScanSoundKind): boolean {
  if (!useSettingsStore.getState().scanSoundEnabled) {
    return false;
  }

  if (testAudioFactory === undefined && tryPlayNativeAndroidBeep(kind)) {
    return true;
  }

  const ctx = resolveAudioContext();
  if (ctx) {
    try {
      if (kind === 'success') {
        scheduleBeep(ctx, 0, 1040, 0.065, 'sine');
      } else if (kind === 'warning') {
        scheduleBeep(ctx, 0, 560, 0.09, 'triangle');
      } else {
        scheduleBeep(ctx, 0, 260, 0.08, 'square');
        scheduleBeep(ctx, 0.11, 220, 0.1, 'square');
      }
      return true;
    } catch {
      // Fall back gracefully if audio context is suspended
    }
  }

  // Native fallback without heavy native audio dependencies: synchronized tactile pulse
  triggerHaptic(kind === 'success' ? 'light' : kind === 'warning' ? 'warning' : 'error');
  return true;
}
