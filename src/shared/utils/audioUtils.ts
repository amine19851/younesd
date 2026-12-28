import { logger } from './logger';
// Web Audio API Sound Generator for POS

export class SoundManager {
  public audioCtx: AudioContext | null = null;
  public volume: number = 0.85;
  public profile: string = 'modern';
  public barcodeSoundEnabled: boolean = true;
  public isMuted: boolean =
    typeof localStorage !== 'undefined' && localStorage.getItem('pos_audio_muted') === 'true';

  public setBarcodeSoundEnabled(enabled: boolean) {
    this.barcodeSoundEnabled = Boolean(enabled);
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

  public playBeep(freq = 800, type: OscillatorType = 'sine', duration = 0.1, vol = 0.18) {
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
      oscillator.onended = () => {
        try {
          oscillator.disconnect?.();
          gainNode.disconnect?.();
        } catch {
          // Safe cleanup for already-disconnected nodes
        }
      };

      oscillator.start();
      oscillator.stop(this.audioCtx.currentTime + duration);
    } catch (e) {
      logger.warn('Audio play failed', e);
    }
  }

  // صوت الإضافة للسلة / مسح الباركود (واضح واحترافي ويحترم إعداد barcodeSound)
  public playAdd() {
    if (!this.barcodeSoundEnabled) return;
    this.playBeep(1250, 'sine', 0.09, 0.24);
  }

  // تجربة نغمة الباركود من الإعدادات (يعمل طالما الصوت غير مكتوم حتى قبل الحفظ)
  public playTestBeep() {
    this.playBeep(1250, 'sine', 0.1, 0.28);
  }

  // صوت الخطأ أو الرصيد غير كافٍ
  public playError() {
    this.playBeep(150, 'sawtooth', 0.28, 0.28);
    setTimeout(() => this.playBeep(150, 'sawtooth', 0.35, 0.28), 150);
  }

  // صوت الحذف من السلة
  public playRemove() {
    this.playBeep(320, 'triangle', 0.14, 0.18);
  }

  public playDelete() {
    this.playRemove();
  }

  // صوت الدفع / النجاح
  public playSuccess() {
    this.playBeep(620, 'sine', 0.1, 0.2);
    setTimeout(() => this.playBeep(840, 'sine', 0.14, 0.2), 100);
    setTimeout(() => this.playBeep(1260, 'sine', 0.18, 0.2), 240);
  }

  public playCheckout() {
    this.playSuccess();
  }
}

export const posSounds = new SoundManager();
