import { useSettingsStore, type MobileSoundProfile } from '../store/settingsStore';
import { triggerHaptic } from './haptics';

export type ScanSoundKind = 'success' | 'warning' | 'error' | 'checkout';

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
    linearRampToValueAtTime?: (val: number, time: number) => void;
    exponentialRampToValueAtTime?: (val: number, time: number) => void;
  };
  connect: (dest: unknown) => void;
}

export interface MinimalAudioContextLike {
  state?: string;
  resume?: () => Promise<void> | void;
  currentTime: number;
  destination: unknown;
  createOscillator: () => MinimalOscillator;
  createGain: () => MinimalGain;
}

type AudioContextFactory = () => MinimalAudioContextLike | null;
type NativePosBeepModule = {
  play?: (kind: ScanSoundKind) => void;
  playWithProfile?: (kind: ScanSoundKind, profile: MobileSoundProfile, volume: number) => void;
};

let testAudioFactory: AudioContextFactory | null | undefined;
let testNativePosBeep: NativePosBeepModule | null | undefined;
let cachedWebAudioCtx: MinimalAudioContextLike | null = null;
let cachedRnModule: {
  Platform?: { OS?: string };
  NativeModules?: { PosBeep?: NativePosBeepModule };
  TurboModuleRegistry?: { get?: (name: string) => NativePosBeepModule | null };
} | null | undefined;

export function setAudioContextFactoryForTests(factory: AudioContextFactory | null | undefined): void {
  testAudioFactory = factory;
  cachedWebAudioCtx = null;
}

export function setNativePosBeepForTests(mod: NativePosBeepModule | null | undefined): void {
  testNativePosBeep = mod;
}

function resolveNativePosBeepModule(): NativePosBeepModule | null {
  if (testNativePosBeep !== undefined) {
    return testNativePosBeep;
  }

  try {
    if (cachedRnModule === undefined) {
      // Dynamic require keeps Node/Vitest unit runs free of react-native Flow syntax
      // while Metro statically bundles react-native on Android for 0ms native calls.
      cachedRnModule = require('react-native') as {
        Platform?: { OS?: string };
        NativeModules?: { PosBeep?: NativePosBeepModule };
        TurboModuleRegistry?: { get?: (name: string) => NativePosBeepModule | null };
      };
    }
    if (cachedRnModule?.Platform?.OS !== 'android') {
      return null;
    }
    return (
      cachedRnModule?.NativeModules?.PosBeep ??
      cachedRnModule?.TurboModuleRegistry?.get?.('PosBeep') ??
      null
    );
  } catch {
    cachedRnModule = null;
    return null;
  }
}

export function isNativeAndroidAudioAvailable(): boolean {
  const mod = resolveNativePosBeepModule();
  return Boolean(mod && (typeof mod.playWithProfile === 'function' || typeof mod.play === 'function'));
}

function tryPlayNativeAndroidBeep(
  kind: ScanSoundKind,
  profile: MobileSoundProfile,
  volumeRatio: number
): boolean {
  const mod = resolveNativePosBeepModule();
  if (!mod) return false;
  try {
    if (typeof mod.playWithProfile === 'function') {
      mod.playWithProfile(kind, profile, volumeRatio);
      return true;
    }
    if (typeof mod.play === 'function') {
      mod.play(kind);
      return true;
    }
  } catch {
    return false;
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

interface WebToneStep {
  offsetSec: number;
  freqHz: number;
  durationSec: number;
  type: 'sine' | 'square' | 'triangle' | 'sawtooth';
  gain: number;
}

const WEB_PROFILE_TONES: Record<MobileSoundProfile, Record<ScanSoundKind, WebToneStep[]>> = {
  'zebra-laser': {
    success: [{ offsetSec: 0, freqHz: 2400, durationSec: 0.115, type: 'triangle', gain: 0.68 }],
    warning: [
      { offsetSec: 0, freqHz: 980, durationSec: 0.095, type: 'triangle', gain: 0.62 },
      { offsetSec: 0.12, freqHz: 740, durationSec: 0.125, type: 'triangle', gain: 0.62 },
    ],
    error: [
      { offsetSec: 0, freqHz: 240, durationSec: 0.16, type: 'sawtooth', gain: 0.62 },
      { offsetSec: 0.19, freqHz: 185, durationSec: 0.22, type: 'sawtooth', gain: 0.66 },
    ],
    checkout: [
      { offsetSec: 0, freqHz: 1046, durationSec: 0.095, type: 'triangle', gain: 0.56 },
      { offsetSec: 0.1, freqHz: 1318, durationSec: 0.105, type: 'triangle', gain: 0.6 },
      { offsetSec: 0.21, freqHz: 1760, durationSec: 0.18, type: 'sine', gain: 0.65 },
    ],
  },
  'crystal-pos': {
    success: [
      { offsetSec: 0, freqHz: 1320, durationSec: 0.075, type: 'sine', gain: 0.6 },
      { offsetSec: 0.08, freqHz: 1760, durationSec: 0.1, type: 'triangle', gain: 0.62 },
    ],
    warning: [
      { offsetSec: 0, freqHz: 780, durationSec: 0.11, type: 'sine', gain: 0.58 },
      { offsetSec: 0.13, freqHz: 620, durationSec: 0.125, type: 'sine', gain: 0.58 },
    ],
    error: [
      { offsetSec: 0, freqHz: 300, durationSec: 0.15, type: 'square', gain: 0.48 },
      { offsetSec: 0.17, freqHz: 220, durationSec: 0.2, type: 'square', gain: 0.5 },
    ],
    checkout: [
      { offsetSec: 0, freqHz: 880, durationSec: 0.095, type: 'sine', gain: 0.58 },
      { offsetSec: 0.095, freqHz: 1175, durationSec: 0.105, type: 'sine', gain: 0.6 },
      { offsetSec: 0.2, freqHz: 1568, durationSec: 0.2, type: 'triangle', gain: 0.65 },
    ],
  },
  'industrial-warehouse': {
    success: [{ offsetSec: 0, freqHz: 1950, durationSec: 0.145, type: 'square', gain: 0.56 }],
    warning: [
      { offsetSec: 0, freqHz: 1100, durationSec: 0.12, type: 'square', gain: 0.54 },
      { offsetSec: 0.15, freqHz: 820, durationSec: 0.15, type: 'square', gain: 0.54 },
    ],
    error: [
      { offsetSec: 0, freqHz: 210, durationSec: 0.18, type: 'sawtooth', gain: 0.68 },
      { offsetSec: 0.22, freqHz: 165, durationSec: 0.26, type: 'sawtooth', gain: 0.72 },
    ],
    checkout: [
      { offsetSec: 0, freqHz: 988, durationSec: 0.11, type: 'square', gain: 0.48 },
      { offsetSec: 0.12, freqHz: 1480, durationSec: 0.14, type: 'triangle', gain: 0.64 },
      { offsetSec: 0.27, freqHz: 1976, durationSec: 0.22, type: 'triangle', gain: 0.66 },
    ],
  },
};

function scheduleBeep(
  ctx: MinimalAudioContextLike,
  step: WebToneStep,
  volumeRatio: number
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const startAt = ctx.currentTime + step.offsetSec;
  const plateauEnd = startAt + step.durationSec * 0.78;
  const peak = Math.max(0.05, Math.min(0.92, step.gain * volumeRatio));
  osc.type = step.type;
  osc.frequency.setValueAtTime(step.freqHz, startAt);
  gain.gain.setValueAtTime(peak, startAt);
  gain.gain.linearRampToValueAtTime?.(peak, plateauEnd);
  gain.gain.exponentialRampToValueAtTime?.(0.001, startAt + step.durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + step.durationSec);
}

/**
 * Hardware-clear audio feedback for supermarket barcode scanning, warehouse actions, OCR & sync:
 * - Android native: 16-bit 44.1kHz PCM AudioTrack (`PosBeepModule`) with 20ms DAC wake-up pre-roll.
 * - Web / fallback: sustained-plateau Web Audio synthesis across 3 selectable profiles (`zebra-laser` default).
 * Respects `settingsStore.scanSoundEnabled`, `soundProfile`, and `soundVolume`.
 */
export function playScanFeedbackSound(
  kind: ScanSoundKind,
  options?: { ignoreDisabled?: boolean; profileOverride?: MobileSoundProfile; volumeOverride?: number }
): boolean {
  const settings = useSettingsStore.getState();
  if (!options?.ignoreDisabled && !settings.scanSoundEnabled) {
    return false;
  }

  const profile: MobileSoundProfile = options?.profileOverride ?? settings.soundProfile ?? 'zebra-laser';
  const rawVol = options?.volumeOverride ?? settings.soundVolume ?? 85;
  const volumeRatio = Math.max(0.15, Math.min(1, rawVol > 1 ? rawVol / 100 : rawVol));

  if (testAudioFactory === undefined && tryPlayNativeAndroidBeep(kind, profile, volumeRatio)) {
    return true;
  }

  const ctx = resolveAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void Promise.resolve(ctx.resume()).catch(() => {});
      }
      const steps = WEB_PROFILE_TONES[profile]?.[kind] ?? WEB_PROFILE_TONES['zebra-laser'][kind];
      for (const step of steps) {
        scheduleBeep(ctx, step, volumeRatio);
      }
      return true;
    } catch {
      // Fall back gracefully if audio context is suspended
    }
  }

  // Fallback without native audio: synchronized tactile pulse
  triggerHaptic(
    kind === 'success' || kind === 'checkout' ? 'light' : kind === 'warning' ? 'warning' : 'error'
  );
  return true;
}
