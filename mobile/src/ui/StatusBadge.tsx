import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Radii } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

export type BadgeTone = 'neutral' | 'primary' | 'emerald' | 'amber' | 'danger' | 'sky';

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: AppIconName;
  dot?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function StatusBadge({
  label,
  tone = 'neutral',
  icon,
  dot = false,
  style,
}: StatusBadgeProps) {
  const palette = useAppPalette();

  const map: Record<BadgeTone, { bg: string; border: string; fg: string; dotColor: string }> = {
    neutral: {
      bg: palette.surfaceMuted,
      border: palette.border,
      fg: palette.textSecondary,
      dotColor: palette.textMuted,
    },
    primary: {
      bg: palette.primarySoftBg,
      border: palette.primarySoftBorder,
      fg: palette.primarySoftText,
      dotColor: palette.primary,
    },
    emerald: {
      bg: palette.emeraldSoftBg,
      border: palette.emeraldSoftBorder,
      fg: palette.emeraldSoftText,
      dotColor: palette.emerald,
    },
    amber: {
      bg: palette.amberSoftBg,
      border: palette.amberSoftBorder,
      fg: palette.amberSoftText,
      dotColor: palette.amber,
    },
    danger: {
      bg: palette.dangerSoftBg,
      border: palette.dangerSoftBorder,
      fg: palette.dangerSoftText,
      dotColor: palette.danger,
    },
    sky: {
      bg: palette.skySoftBg,
      border: palette.skySoftBorder,
      fg: palette.skySoftText,
      dotColor: palette.sky,
    },
  };

  const c = map[tone];

  return (
    <View
      style={[
        styles.badge,
        {
          flexDirection: RTL_ROW,
          backgroundColor: c.bg,
          borderColor: c.border,
        },
        style,
      ]}
    >
      {dot ? <View style={[styles.dot, { backgroundColor: c.dotColor }]} /> : null}
      {icon ? <AppIcon name={icon} size={13} color={c.fg} /> : null}
      <AppText variant="micro" style={{ color: c.fg }} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    borderWidth: 1,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
});
