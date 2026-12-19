import React from 'react';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';

const ICON_MAP = {
  scanner: { ios: 'barcode.viewfinder', android: 'barcode_scanner' },
  qr: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner' },
  camera: { ios: 'camera.fill', android: 'photo_camera' },
  warehouse: { ios: 'shippingbox.fill', android: 'warehouse' },
  inventory: { ios: 'cube.box.fill', android: 'inventory_2' },
  review: { ios: 'checklist', android: 'fact_check' },
  receipt: { ios: 'doc.text.viewfinder', android: 'receipt_long' },
  settings: { ios: 'gearshape.fill', android: 'settings' },
  flashOn: { ios: 'bolt.fill', android: 'flashlight_on' },
  flashOff: { ios: 'bolt.slash', android: 'flashlight_off' },
  pause: { ios: 'pause.fill', android: 'pause' },
  play: { ios: 'play.fill', android: 'play_arrow' },
  search: { ios: 'magnifyingglass', android: 'search' },
  delete: { ios: 'trash', android: 'delete' },
  add: { ios: 'plus', android: 'add' },
  remove: { ios: 'minus', android: 'remove' },
  undo: { ios: 'arrow.uturn.backward', android: 'undo' },
  sync: { ios: 'arrow.triangle.2.circlepath', android: 'sync' },
  refresh: { ios: 'arrow.clockwise', android: 'refresh' },
  check: { ios: 'checkmark.circle.fill', android: 'check_circle' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning' },
  error: { ios: 'xmark.octagon.fill', android: 'error' },
  close: { ios: 'xmark', android: 'close' },
  edit: { ios: 'pencil', android: 'edit' },
  transfer: { ios: 'arrow.left.arrow.right', android: 'swap_horiz' },
  calendar: { ios: 'calendar', android: 'calendar_today' },
  dark: { ios: 'moon.fill', android: 'dark_mode' },
  light: { ios: 'sun.max.fill', android: 'light_mode' },
  wifi: { ios: 'wifi', android: 'wifi' },
  wifiOff: { ios: 'wifi.slash', android: 'wifi_off' },
  keyboard: { ios: 'keyboard', android: 'keyboard' },
  gallery: { ios: 'photo.on.rectangle', android: 'photo_library' },
  tune: { ios: 'slider.horizontal.3', android: 'tune' },
  schedule: { ios: 'clock', android: 'schedule' },
  eye: { ios: 'eye', android: 'visibility' },
  eyeOff: { ios: 'eye.slash', android: 'visibility_off' },
  shop: { ios: 'storefront', android: 'storefront' },
  truck: { ios: 'box.truck', android: 'local_shipping' },
  chevronLeft: { ios: 'chevron.left', android: 'chevron_left' },
  chevronRight: { ios: 'chevron.right', android: 'chevron_right' },
  shield: { ios: 'checkmark.shield.fill', android: 'verified_user' },
  phone: { ios: 'iphone', android: 'smartphone' },
  addBox: { ios: 'plus.square', android: 'add_box' },
  layers: { ios: 'square.stack.3d.up', android: 'layers' },
  bolt: { ios: 'bolt.fill', android: 'bolt' },
  info: { ios: 'info.circle.fill', android: 'info' },
  cloudOff: { ios: 'icloud.slash', android: 'cloud_off' },
  cloudDone: { ios: 'checkmark.icloud', android: 'cloud_done' },
} as const;

export type AppIconName = keyof typeof ICON_MAP;

interface AppIconProps {
  name: AppIconName;
  size?: number;
  color: string;
  style?: StyleProp<ViewStyle>;
}

export function AppIcon({ name, size = 20, color, style }: AppIconProps) {
  const entry = ICON_MAP[name];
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
  return (
    <SymbolView
      name={{
        ios: entry.ios as SFSymbol,
        android: entry.android as never,
        web: entry.android as never,
      }}
      size={size}
      tintColor={color}
      style={style}
    />
  );
}
