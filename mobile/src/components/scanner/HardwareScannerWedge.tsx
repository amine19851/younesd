import React, { useCallback, useEffect, useRef } from 'react';
import { Keyboard, Platform, StyleSheet, TextInput, View } from 'react-native';

export interface HardwareScannerWedgeProps {
  enabled: boolean;
  onScan: (barcode: string) => void;
}

/**
 * Zero-UI Bluetooth / USB OTG HID Barcode Scanner Wedge:
 * Industrial handheld scanners (Zebra, Honeywell, Sunmi, generic Bluetooth HID guns) act as
 * fast hardware keyboards that emit characters rapidly (< 45ms/char) followed by Enter (`\n`).
 * Keeping `showSoftInputOnFocus={false}` prevents the Android virtual keyboard from popping up
 * while allowing instant hands-free scanning alongside or during camera thermal standby.
 */
export function HardwareScannerWedge({ enabled, onScan }: HardwareScannerWedgeProps) {
  const inputRef = useRef<TextInput | null>(null);
  const bufferRef = useRef('');
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushBuffer = useCallback(
    (raw: string) => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      bufferRef.current = '';
      inputRef.current?.clear();
      const cleaned = raw.replace(/[\r\n]+/g, '').trim();
      if (cleaned.length >= 3) {
        onScan(cleaned);
      }
    },
    [onScan]
  );

  useEffect(() => {
    if (!enabled) {
      bufferRef.current = '';
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      return;
    }
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 250);
    const kbSub = Keyboard.addListener('keyboardDidHide', () => {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
    });
    return () => {
      clearTimeout(focusTimer);
      kbSub.remove();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [enabled]);

  if (!enabled || Platform.OS === 'web') {
    return null;
  }

  return (
    <View pointerEvents="none" style={styles.hiddenWrap}>
      <TextInput
        ref={inputRef}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        showSoftInputOnFocus={false}
        autoCorrect={false}
        autoCapitalize="none"
        caretHidden
        blurOnSubmit={false}
        onChangeText={text => {
          bufferRef.current = text;
          if (text.includes('\n') || text.includes('\r')) {
            flushBuffer(text);
            return;
          }
          if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
          // Auto-commit burst if HID scanner is configured without CR/LF suffix
          flushTimerRef.current = setTimeout(() => {
            if (bufferRef.current.trim().length >= 6) {
              flushBuffer(bufferRef.current);
            }
          }, 120);
        }}
        onSubmitEditing={e => {
          flushBuffer(e.nativeEvent.text || bufferRef.current);
        }}
        onBlur={() => {
          if (enabled) {
            setTimeout(() => {
              inputRef.current?.focus();
            }, 150);
          }
        }}
        style={styles.hiddenInput}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hiddenWrap: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    top: -20,
    left: -20,
  },
  hiddenInput: {
    width: 1,
    height: 1,
    padding: 0,
  },
});
