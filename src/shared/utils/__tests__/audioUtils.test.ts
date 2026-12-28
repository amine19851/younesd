import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SoundManager } from '../audioUtils';

describe('SoundManager', () => {
  let sm: SoundManager;

  beforeEach(() => {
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
