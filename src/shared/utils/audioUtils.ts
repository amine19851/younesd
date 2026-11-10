import { logger } from './logger';
// Web Audio API Sound Generator for POS

export class SoundManager {
  public audioCtx: AudioContext | null = null;
  public volume: number = 0.5;
  public profile: string = 'modern';
  public isMuted: boolean =
    typeof localStorage !== 'undefined' && localStorage.getItem('pos_audio_muted') === 'true';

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
    if (!this.audioCtx) {
      const AudioContextClass =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass();
      }
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      // Resume must be called inside a user gesture, catch errors silently if not
      this.audioCtx.resume().catch(() => {});
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol)); // Clamp volume between 0 and 1
  }

  public playBeep(freq = 800, type: OscillatorType = 'sine', duration = 0.1, vol = 0.1) {
    try {
      this.init();
      if (!this.audioCtx || this.volume <= 0 || this.isMuted) return;

      const oscillator = this.audioCtx.createOscillator();
      const gainNode = this.audioCtx.createGain();

      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, this.audioCtx.currentTime);

      // exponentialRampToValueAtTime fails if the start or end value is exactly 0.
      // So we use a tiny positive value (0.0001) instead of 0.
      const safeVol = Math.max(0.0001, vol * this.volume);
      gainNode.gain.setValueAtTime(safeVol, this.audioCtx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, this.audioCtx.currentTime + duration);

      oscillator.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);

      oscillator.start();
      oscillator.stop(this.audioCtx.currentTime + duration);
    } catch (e) {
      logger.warn('Audio play failed', e);
    }
  }

  // صوت الإضافة للسلة (ناعم واحترافي)
  public playAdd() {
    this.playBeep(1200, 'sine', 0.1, 0.1);
  }

  // صوت الخطأ أو الرصيد غير كافٍ
  public playError() {
    this.playBeep(150, 'sawtooth', 0.3, 0.2);
    setTimeout(() => this.playBeep(150, 'sawtooth', 0.4, 0.2), 150);
  }

  // صوت الحذف من السلة
  public playRemove() {
    this.playBeep(300, 'triangle', 0.15, 0.1);
  }

  public playDelete() {
    this.playRemove();
  }

  // صوت الدفع / النجاح
  public playSuccess() {
    this.playBeep(600, 'sine', 0.1, 0.1);
    setTimeout(() => this.playBeep(800, 'sine', 0.15, 0.1), 100);
    setTimeout(() => this.playBeep(1200, 'sine', 0.2, 0.1), 250);
  }

  public playCheckout() {
    this.playSuccess();
  }
}

export const posSounds = new SoundManager();
