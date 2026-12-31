import { logger } from './logger';

export type SoundProfileId = 'zebra-laser' | 'crystal-pos' | 'industrial-warehouse';
export type SoundSampleKind = 'add' | 'warning' | 'error' | 'success';

export interface ToneStep {
  freq: number;
  durationSec: number;
  wave: OscillatorType;
  gain: number;
  delaySec?: number;
}

const VALID_SOUND_PROFILES = new Set<SoundProfileId>([
  'zebra-laser',
  'crystal-pos',
  'industrial-warehouse',
]);

const PROFILE_TONES: Record<SoundProfileId, Record<SoundSampleKind, ToneStep[]>> = {
  'zebra-laser': {
    add: [{ freq: 2400, durationSec: 0.115, wave: 'triangle', gain: 0.68 }],
    warning: [
      { freq: 980, durationSec: 0.095, wave: 'triangle', gain: 0.62 },
      { freq: 740, durationSec: 0.125, wave: 'triangle', gain: 0.62, delaySec: 0.12 },
    ],
    error: [
      { freq: 240, durationSec: 0.16, wave: 'sawtooth', gain: 0.62 },
      { freq: 185, durationSec: 0.22, wave: 'sawtooth', gain: 0.66, delaySec: 0.19 },
    ],
    success: [
      { freq: 1046, durationSec: 0.095, wave: 'triangle', gain: 0.56 },
      { freq: 1318, durationSec: 0.105, wave: 'triangle', gain: 0.6, delaySec: 0.1 },
      { freq: 1760, durationSec: 0.18, wave: 'sine', gain: 0.66, delaySec: 0.21 },
    ],
  },
  'crystal-pos': {
    add: [{ freq: 1680, durationSec: 0.11, wave: 'sine', gain: 0.64 }],
    warning: [
      { freq: 780, durationSec: 0.11, wave: 'sine', gain: 0.58 },
      { freq: 620, durationSec: 0.125, wave: 'sine', gain: 0.58, delaySec: 0.13 },
    ],
    error: [
      { freq: 300, durationSec: 0.15, wave: 'square', gain: 0.48 },
      { freq: 220, durationSec: 0.2, wave: 'square', gain: 0.5, delaySec: 0.17 },
    ],
    success: [
      { freq: 880, durationSec: 0.095, wave: 'sine', gain: 0.58 },
      { freq: 1175, durationSec: 0.105, wave: 'sine', gain: 0.6, delaySec: 0.095 },
      { freq: 1568, durationSec: 0.2, wave: 'triangle', gain: 0.65, delaySec: 0.2 },
    ],
  },
  'industrial-warehouse': {
    add: [{ freq: 1950, durationSec: 0.145, wave: 'square', gain: 0.56 }],
    warning: [
      { freq: 1100, durationSec: 0.12, wave: 'square', gain: 0.54 },
      { freq: 820, durationSec: 0.15, wave: 'square', gain: 0.54, delaySec: 0.15 },
    ],
    error: [
      { freq: 210, durationSec: 0.18, wave: 'sawtooth', gain: 0.68 },
      { freq: 165, durationSec: 0.26, wave: 'sawtooth', gain: 0.72, delaySec: 0.22 },
    ],
    success: [
      { freq: 988, durationSec: 0.11, wave: 'square', gain: 0.48 },
      { freq: 1480, durationSec: 0.14, wave: 'triangle', gain: 0.64, delaySec: 0.12 },
      { freq: 1976, durationSec: 0.22, wave: 'triangle', gain: 0.66, delaySec: 0.27 },
    ],
  },
};

export function normalizeSoundProfile(value: unknown): SoundProfileId {
  if (typeof value === 'string' && VALID_SOUND_PROFILES.has(value as SoundProfileId)) {
    return value as SoundProfileId;
  }
  return 'zebra-laser';
}

function sampleWave(phase: number, wave: OscillatorType): number {
  const s = Math.sin(phase);
  if (wave === 'square') return s >= 0 ? 0.72 : -0.72;
  if (wave === 'triangle') return (2 / Math.PI) * Math.asin(s);
  if (wave === 'sawtooth') {
    const cycle = (phase / (2 * Math.PI)) % 1;
    return 2 * (cycle - Math.floor(cycle + 0.5));
  }
  return s;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

/**
 * Generates an in-memory 16-bit 44.1kHz Mono PCM WAV Data URI with a 20ms DAC wake-up pre-roll
 * and sustained plateau envelope so Windows WASAPI / Realtek drivers never swallow short beeps.
 */
export function buildPcmWavDataUri(steps: ToneStep[], masterVolume = 0.85): string {
  const sampleRate = 44100;
  const preRollSec = 0.02;
  const totalSec =
    preRollSec +
    steps.reduce((maxEnd, s) => Math.max(maxEnd, (s.delaySec ?? 0) + s.durationSec), 0.08) +
    0.02;
  const numSamples = Math.max(1, Math.ceil(totalSec * sampleRate));
  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const safeMaster = Math.max(0, Math.min(1, masterVolume));
  const mix = new Float32Array(numSamples);

  for (const step of steps) {
    const startSample = Math.floor((preRollSec + (step.delaySec ?? 0)) * sampleRate);
    const stepSamples = Math.max(1, Math.floor(step.durationSec * sampleRate));
    const attackSamples = Math.max(1, Math.floor(0.006 * sampleRate));
    const releaseStart = Math.floor(stepSamples * 0.78);
    const amp = Math.min(0.92, Math.max(0.05, step.gain * safeMaster));
    const twoPiF = 2 * Math.PI * step.freq;

    for (let i = 0; i < stepSamples; i++) {
      const idx = startSample + i;
      if (idx >= numSamples) break;
      let env = 1;
      if (i < attackSamples) {
        env = i / attackSamples;
      } else if (i > releaseStart) {
        const tailLen = Math.max(1, stepSamples - releaseStart);
        env = Math.max(0, 1 - (i - releaseStart) / tailLen);
      }
      const phase = (twoPiF * i) / sampleRate;
      const val = sampleWave(phase, step.wave) * amp * env;
      mix[idx] = Math.max(-0.98, Math.min(0.98, mix[idx]! + val));
    }
  }

  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, Math.round(mix[i]! * 32767), true);
  }

  const base64 = bytesToBase64(new Uint8Array(buffer));
  return `data:audio/wav;base64,${base64}`;
}

// Hybrid Web Audio API + In-Memory PCM WAV Sound Manager for POS
export class SoundManager {
  public audioCtx: AudioContext | null = null;
  public volume: number = 0.85;
  public profile: SoundProfileId = 'zebra-laser';
  public barcodeSoundEnabled: boolean = true;
  public isMuted: boolean =
    typeof localStorage !== 'undefined' && localStorage.getItem('pos_audio_muted') === 'true';

  private gestureUnlockBound = false;
  private wavCache = new Map<string, string>();

  constructor() {
    this.hydrateStoredPrefs();
    this.bindGestureUnlocker();
  }

  private hydrateStoredPrefs() {
    try {
      if (typeof localStorage === 'undefined') return;
      const storedProfile = localStorage.getItem('pos_audio_profile');
      if (storedProfile) {
        this.profile = normalizeSoundProfile(storedProfile);
      }
      const storedVol = localStorage.getItem('pos_audio_volume');
      if (storedVol !== null && storedVol.trim() !== '') {
        const num = Number(storedVol);
        if (Number.isFinite(num)) {
          this.volume = Math.max(0, Math.min(1, num > 1 ? num / 100 : num));
        }
      }
    } catch {
      /* ignore localStorage access failures */
    }
  }

  private bindGestureUnlocker() {
    if (this.gestureUnlockBound || typeof window === 'undefined') return;
    if (typeof window.addEventListener !== 'function') return;
    this.gestureUnlockBound = true;
    const unlock = () => {
      try {
        this.init();
      } catch {
        /* ignore unlock error */
      }
      try {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      } catch {
        /* ignore */
      }
    };
    try {
      window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
      window.addEventListener('keydown', unlock, { capture: true, passive: true });
    } catch {
      /* ignore */
    }
  }

  public setBarcodeSoundEnabled(enabled: boolean) {
    this.barcodeSoundEnabled = Boolean(enabled);
  }

  public setProfile(profile: unknown) {
    const next = normalizeSoundProfile(profile);
    this.profile = next;
    this.wavCache.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pos_audio_profile', next);
      }
    } catch {
      /* ignore */
    }
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pos_audio_muted', String(this.isMuted));
      }
    } catch {
      // Safe fallback if localStorage is disabled or full
    }
    return this.isMuted;
  }

  public init() {
    if (!this.audioCtx && typeof window !== 'undefined') {
      const AudioContextClass =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass();
      }
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      // Resume must be called inside a user gesture, catch errors silently if not
      if (typeof this.audioCtx.resume === 'function') {
        Promise.resolve(this.audioCtx.resume()).catch(() => {});
      }
    }
  }

  public setVolume(vol: number) {
    const safe = Number.isFinite(vol) ? vol : 0.85;
    this.volume = Math.max(0, Math.min(1, safe));
    this.wavCache.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pos_audio_volume', String(this.volume));
      }
    } catch {
      /* ignore */
    }
  }

  public setVolumePercent(percent: number) {
    const safe = Number.isFinite(percent) ? percent / 100 : 0.85;
    this.setVolume(safe);
  }

  private playWavFallback(steps: ToneStep[], cacheKey?: string) {
    try {
      if (typeof Audio !== 'function') return;
      const key = cacheKey ? `${this.profile}:${Math.round(this.volume * 100)}:${cacheKey}` : null;
      let uri = key ? this.wavCache.get(key) : undefined;
      if (!uri) {
        uri = buildPcmWavDataUri(steps, this.volume);
        if (key) this.wavCache.set(key, uri);
      }
      const el = new Audio(uri);
      el.volume = Math.max(0, Math.min(1, this.volume));
      const playRes = el.play?.();
      if (playRes && typeof playRes.catch === 'function') {
        playRes.catch(() => {});
      }
    } catch {
      /* non-fatal fallback */
    }
  }

  private scheduleOscillatorStep(
    ctx: AudioContext,
    freq: number,
    type: OscillatorType,
    duration: number,
    vol: number,
    offsetSec = 0
  ) {
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    const startTime = ctx.currentTime + Math.max(0, offsetSec);
    const safeVol = Math.max(0.0001, Math.min(0.95, vol * this.volume));
    const plateauEnd = startTime + duration * 0.78;

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(freq, startTime);

    // Sustained plateau envelope (78% full loudness before release) so Windows WASAPI never swallows it
    gainNode.gain.setValueAtTime(safeVol, startTime);
    if (typeof gainNode.gain.linearRampToValueAtTime === 'function') {
      gainNode.gain.linearRampToValueAtTime(safeVol, plateauEnd);
    } else {
      gainNode.gain.setValueAtTime(safeVol, plateauEnd);
    }
    gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    oscillator.onended = () => {
      try {
        oscillator.disconnect?.();
        gainNode.disconnect?.();
      } catch {
        // Safe cleanup for already-disconnected nodes
      }
    };

    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.01);
  }

  public playBeep(freq = 2400, type: OscillatorType = 'triangle', duration = 0.115, vol = 0.65) {
    try {
      this.init();
      if (this.volume <= 0 || this.isMuted) return;

      if (!this.audioCtx) {
        this.playWavFallback([{ freq, durationSec: duration, wave: type, gain: vol }]);
        return;
      }

      const wasSuspended = this.audioCtx.state === 'suspended';
      this.scheduleOscillatorStep(this.audioCtx, freq, type, duration, vol, 0);

      // If WebAudio resume rejects (strict autoplay), emit the in-memory PCM WAV fallback
      if (wasSuspended && typeof this.audioCtx.resume === 'function') {
        Promise.resolve(this.audioCtx.resume()).catch(() => {
          this.playWavFallback([{ freq, durationSec: duration, wave: type, gain: vol }]);
        });
      }
    } catch (e) {
      logger.warn('Audio play failed', e);
      this.playWavFallback([{ freq, durationSec: duration, wave: type, gain: vol }]);
    }
  }

  private playSteps(steps: ToneStep[], sampleKey?: SoundSampleKind) {
    if (this.volume <= 0 || this.isMuted) return;
    this.init();

    if (!this.audioCtx) {
      this.playWavFallback(steps, sampleKey);
      return;
    }

    const wasSuspended = this.audioCtx.state === 'suspended';
    try {
      for (const step of steps) {
        this.scheduleOscillatorStep(
          this.audioCtx,
          step.freq,
          step.wave,
          step.durationSec,
          step.gain,
          step.delaySec ?? 0
        );
      }
      if (wasSuspended && typeof this.audioCtx.resume === 'function') {
        Promise.resolve(this.audioCtx.resume()).catch(() => {
          this.playWavFallback(steps, sampleKey);
        });
      }
    } catch (e) {
      logger.warn('Audio sequence play failed', e);
      this.playWavFallback(steps, sampleKey);
    }
  }

  public playSample(kind: SoundSampleKind) {
    const steps = PROFILE_TONES[this.profile]?.[kind] ?? PROFILE_TONES['zebra-laser'][kind];
    this.playSteps(steps, kind);
  }

  // صوت الإضافة للسلة / مسح الباركود (واضح واحترافي ويحترم إعداد barcodeSound)
  public playAdd() {
    if (!this.barcodeSoundEnabled) return;
    this.playSample('add');
  }

  // تجربة نغمة الباركود من الإعدادات (يعمل طالما الصوت غير مكتوم حتى قبل الحفظ)
  public playTestBeep() {
    this.playSample('add');
  }

  // صوت تنبيه أو صنف جديد
  public playWarning() {
    this.playSample('warning');
  }

  // صوت الخطأ أو الرصيد غير كافٍ
  public playError() {
    this.playSample('error');
  }

  // صوت الحذف من السلة
  public playRemove() {
    this.playBeep(360, 'triangle', 0.14, 0.45);
  }

  public playDelete() {
    this.playRemove();
  }

  // صوت الدفع / النجاح
  public playSuccess() {
    this.playSample('success');
  }

  public playCheckout() {
    this.playSuccess();
  }
}

export const posSounds = new SoundManager();
