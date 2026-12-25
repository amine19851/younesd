import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { loadAsync } from 'expo-font';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import regularAndroidWeight from 'expo-symbols/androidWeights/regular';

/**
 * Unified cross-platform icon registry:
 * - iOS renders native SF Symbols via SymbolView.
 * - Android/Web preload Material Symbols font ONCE globally and render direct <Text> glyphs
 *   with zero per-icon Font.loadAsync() bridge calls or FlatList mount flicker.
 */
const ICON_MAP = {
  scanner: { ios: 'barcode.viewfinder', android: 'barcode_scanner', code: 59148 },
  qr: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner', code: 61958 },
  camera: { ios: 'camera.fill', android: 'photo_camera', code: 58386 },
  warehouse: { ios: 'shippingbox.fill', android: 'warehouse', code: 60344 },
  inventory: { ios: 'cube.box.fill', android: 'inventory_2', code: 57761 },
  review: { ios: 'checklist', android: 'fact_check', code: 61637 },
  receipt: { ios: 'doc.text.viewfinder', android: 'receipt_long', code: 61294 },
  settings: { ios: 'gearshape.fill', android: 'settings', code: 59576 },
  flashOn: { ios: 'bolt.fill', android: 'flashlight_on', code: 61451 },
  flashOff: { ios: 'bolt.slash', android: 'flashlight_off', code: 61450 },
  pause: { ios: 'pause.fill', android: 'pause', code: 57396 },
  play: { ios: 'play.fill', android: 'play_arrow', code: 57399 },
  search: { ios: 'magnifyingglass', android: 'search', code: 59574 },
  delete: { ios: 'trash', android: 'delete', code: 59506 },
  add: { ios: 'plus', android: 'add', code: 57669 },
  remove: { ios: 'minus', android: 'remove', code: 57691 },
  undo: { ios: 'arrow.uturn.backward', android: 'undo', code: 57702 },
  sync: { ios: 'arrow.triangle.2.circlepath', android: 'sync', code: 58919 },
  refresh: { ios: 'arrow.clockwise', android: 'refresh', code: 58837 },
  check: { ios: 'checkmark.circle.fill', android: 'check_circle', code: 59500 },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning', code: 57346 },
  error: { ios: 'xmark.octagon.fill', android: 'error', code: 57344 },
  close: { ios: 'xmark', android: 'close', code: 58829 },
  edit: { ios: 'pencil', android: 'edit', code: 58313 },
  transfer: { ios: 'arrow.left.arrow.right', android: 'swap_horiz', code: 59604 },
  calendar: { ios: 'calendar', android: 'calendar_today', code: 59701 },
  dark: { ios: 'moon.fill', android: 'dark_mode', code: 58652 },
  light: { ios: 'sun.max.fill', android: 'light_mode', code: 58648 },
  wifi: { ios: 'wifi', android: 'wifi', code: 58942 },
  wifiOff: { ios: 'wifi.slash', android: 'wifi_off', code: 58952 },
  keyboard: { ios: 'keyboard', android: 'keyboard', code: 58130 },
  gallery: { ios: 'photo.on.rectangle', android: 'photo_library', code: 58387 },
  tune: { ios: 'slider.horizontal.3', android: 'tune', code: 58409 },
  schedule: { ios: 'clock', android: 'schedule', code: 59573 },
  eye: { ios: 'eye', android: 'visibility', code: 59636 },
  eyeOff: { ios: 'eye.slash', android: 'visibility_off', code: 59637 },
  shop: { ios: 'storefront', android: 'storefront', code: 59922 },
  truck: { ios: 'box.truck', android: 'local_shipping', code: 58712 },
  chevronLeft: { ios: 'chevron.left', android: 'chevron_left', code: 58827 },
  chevronRight: { ios: 'chevron.right', android: 'chevron_right', code: 58828 },
  shield: { ios: 'checkmark.shield.fill', android: 'verified_user', code: 59624 },
  phone: { ios: 'iphone', android: 'smartphone', code: 58156 },
  addBox: { ios: 'plus.square', android: 'add_box', code: 57670 },
  layers: { ios: 'square.stack.3d.up', android: 'layers', code: 58683 },
  bolt: { ios: 'bolt.fill', android: 'bolt', code: 59915 },
  info: { ios: 'info.circle.fill', android: 'info', code: 59534 },
  cloudOff: { ios: 'icloud.slash', android: 'cloud_off', code: 58049 },
  cloudDone: { ios: 'checkmark.icloud', android: 'cloud_done', code: 58047 },
  volumeOn: { ios: 'speaker.wave.2.fill', android: 'volume_up', code: 57424 },
  volumeOff: { ios: 'speaker.slash.fill', android: 'volume_off', code: 57423 },
} as const;

export type AppIconName = keyof typeof ICON_MAP;

interface AppIconProps {
  name: AppIconName;
  size?: number;
  color: string;
  style?: StyleProp<ViewStyle>;
}

let androidIconFontLoaded = false;
let androidIconFontPromise: Promise<void> | null = null;
const fontReadyListeners = new Set<() => void>();

export function preloadAndroidIconFont(): Promise<void> {
  if (Platform.OS === 'ios' || androidIconFontLoaded) {
    return Promise.resolve();
  }
  if (!androidIconFontPromise) {
    androidIconFontPromise = loadAsync({
      [regularAndroidWeight.name]: regularAndroidWeight.font,
    })
      .then(() => {
        androidIconFontLoaded = true;
        fontReadyListeners.forEach(cb => cb());
        fontReadyListeners.clear();
      })
      .catch(() => {
        // Allow retry if font loading transiently failed
        androidIconFontPromise = null;
      });
  }
  return androidIconFontPromise;
}

export function AppIcon({ name, size = 20, color, style }: AppIconProps) {
  const entry = ICON_MAP[name];
  const [fontReady, setFontReady] = useState<boolean>(
    Platform.OS === 'ios' || androidIconFontLoaded
  );

  useEffect(() => {
    if (Platform.OS === 'ios' || androidIconFontLoaded) return;
    const onReady = () => setFontReady(true);
    fontReadyListeners.add(onReady);
    void preloadAndroidIconFont();
    return () => {
      fontReadyListeners.delete(onReady);
    };
  }, []);

  if (Platform.OS === 'ios') {
    return (
      <SymbolView
        name={entry.ios as SFSymbol}
        size={size}
        tintColor={color}
        style={style}
      />
    );
  }

  const boxStyle = [styles.iconBox, { width: size, height: size }, style];
  if (!fontReady) {
    return <View style={boxStyle} />;
  }

  return (
    <View style={boxStyle}>
      <Text
        allowFontScaling={false}
        style={{
          fontFamily: regularAndroidWeight.name,
          color,
          fontSize: size,
          lineHeight: size,
          includeFontPadding: false,
          textAlign: 'center',
        }}
      >
        {String.fromCharCode(entry.code)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  iconBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
