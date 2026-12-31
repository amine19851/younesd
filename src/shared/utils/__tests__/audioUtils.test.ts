import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SoundManager, buildPcmWavDataUri, normalizeSoundProfile } from '../audioUtils';

describe('SoundManager', () => {
  let sm: SoundManager;

  beforeEach(() => {
    localStorage.clear();
    sm = new SoundManager();
    // mock AudioContext
    class MockAudioContext {
      state = 'suspended';
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn().mockReturnValue({
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        frequency: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        type: 'sine',
      });
      createGain = vi.fn().mockReturnValue({
        connect: vi.fn(),
        gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      });
      destination = {};
      currentTime = 0;
    }
    window.AudioContext = MockAudioContext as unknown as typeof AudioContext;
  });

  it('initializes AudioContext', () => {
    sm.init();
    expect(sm.audioCtx).toBeDefined();
    expect(sm.audioCtx?.state).toBe('suspended');
  });

  it('sets volume correctly', () => {
    sm.setVolume(0.8);
    expect(sm.volume).toBe(0.8);
    sm.setVolume(1.5); // clamps to 1
    expect(sm.volume).toBe(1);
    sm.setVolume(-0.5); // clamps to 0
    expect(sm.volume).toBe(0);
  });

  it('playBeep does not throw', () => {
    sm.init();
    expect(() => sm.playBeep()).not.toThrow();
  });

  it('toggles mute status and updates localStorage correctly', () => {
    expect(sm.isMuted).toBe(false);

    const muted = sm.toggleMute();
    expect(muted).toBe(true);
    expect(sm.isMuted).toBe(true);
    expect(localStorage.getItem('pos_audio_muted')).toBe('true');

    const unmuted = sm.toggleMute();
    expect(unmuted).toBe(false);
    expect(sm.isMuted).toBe(false);
    expect(localStorage.getItem('pos_audio_muted')).toBe('false');
  });

  it('does not play sound when muted', () => {
    sm.isMuted = true;
    sm.init();
    const createOscSpy = vi.spyOn(sm.audioCtx!, 'createOscillator');
    sm.playBeep();
    expect(createOscSpy).not.toHaveBeenCalled();
  });

  it('respects barcodeSoundEnabled for playAdd while allowing playTestBeep unless muted', () => {
    sm.init();
    const createOscSpy = vi.spyOn(sm.audioCtx!, 'createOscillator');

    sm.setBarcodeSoundEnabled(false);
    sm.playAdd();
    expect(createOscSpy).not.toHaveBeenCalled();

    sm.playTestBeep();
    expect(createOscSpy).toHaveBeenCalledTimes(1);

    sm.isMuted = true;
    sm.playTestBeep();
    expect(createOscSpy).toHaveBeenCalledTimes(1);
  });

  it('cleans up oscillator and gain nodes safely on onended callback', () => {
    const oscDisconnect = vi.fn();
    const gainDisconnect = vi.fn();
    let capturedOsc: { onended?: () => void } | null = null;

    class DisconnectMockAudioContext {
      state = 'running';
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn().mockImplementation(() => {
        const osc = {
          connect: vi.fn(),
          disconnect: oscDisconnect,
          start: vi.fn(),
          stop: vi.fn(),
          onended: undefined as (() => void) | undefined,
          frequency: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          type: 'sine',
        };
        capturedOsc = osc;
        return osc;
      });
      createGain = vi.fn().mockReturnValue({
        connect: vi.fn(),
        disconnect: gainDisconnect,
        gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      });
      destination = {};
      currentTime = 0;
    }

    window.AudioContext = DisconnectMockAudioContext as unknown as typeof AudioContext;
    const localSm = new SoundManager();
    localSm.playAdd();
    expect(capturedOsc).not.toBeNull();
    capturedOsc!.onended?.();
    expect(oscDisconnect).toHaveBeenCalledTimes(1);
    expect(gainDisconnect).toHaveBeenCalledTimes(1);
  });

  it('AUD-360-1: defaults to zebra-laser (2400Hz) @ 85%, switches profiles, and builds valid 16-bit PCM WAV data URIs', () => {
    expect(sm.profile).toBe('zebra-laser');
    expect(sm.volume).toBe(0.85);
    expect(normalizeSoundProfile('unknown')).toBe('zebra-laser');

    sm.setProfile('crystal-pos');
    expect(sm.profile).toBe('crystal-pos');
    expect(localStorage.getItem('pos_audio_profile')).toBe('crystal-pos');

    sm.setProfile('industrial-warehouse');
    expect(sm.profile).toBe('industrial-warehouse');

    sm.setVolumePercent(75);
    expect(sm.volume).toBe(0.75);

    const wavUri = buildPcmWavDataUri(
      [
        { freq: 2400, durationSec: 0.115, wave: 'triangle', gain: 0.68 },
        { freq: 185, durationSec: 0.12, wave: 'sawtooth', gain: 0.6, delaySec: 0.12 },
      ],
      0.85
    );
    expect(wavUri.startsWith('data:audio/wav;base64,')).toBe(true);
    const decoded = Buffer.from(wavUri.replace('data:audio/wav;base64,', ''), 'base64');
    expect(decoded.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(decoded.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(decoded.length).toBeGreaterThan(20000);
  });

  it('AUD-360-1: falls back to HTMLAudioElement PCM WAV when AudioContext is unavailable', () => {
    const playSpy = vi.fn().mockResolvedValue(undefined);
    const origAudio = globalThis.Audio;
    const origCtx = window.AudioContext;
    try {
      (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
      (globalThis as unknown as { Audio: unknown }).Audio = vi.fn().mockImplementation(function () {
        return { volume: 1, play: playSpy };
      });
      const fallbackSm = new SoundManager();
      fallbackSm.playAdd();
      fallbackSm.playWarning();
      expect(playSpy).toHaveBeenCalledTimes(2);
    } finally {
      window.AudioContext = origCtx;
      globalThis.Audio = origAudio;
    }
  });
});

import { posSounds } from '../audioUtils';
describe('posSounds', () => {
  it('has required methods and does not throw', () => {
    // we just want to execute them to cover functions
    class MockAudioContext {
      state = 'running';
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn().mockReturnValue({
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        frequency: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      });
      createGain = vi.fn().mockReturnValue({
        connect: vi.fn(),
        gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      });
      destination = {};
      currentTime = 0;
    }
    window.AudioContext = MockAudioContext as unknown as typeof AudioContext;
    posSounds.init();
    expect(() => posSounds.playSuccess()).not.toThrow();
    expect(() => posSounds.playError()).not.toThrow();
    expect(() => posSounds.playAdd()).not.toThrow();
    expect(() => posSounds.playRemove()).not.toThrow();
    expect(() => posSounds.playDelete()).not.toThrow();
    expect(() => posSounds.playCheckout()).not.toThrow();
  });
});
