import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { Radii, Space } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';

export type AppCardVariant = 'default' | 'elevated' | 'muted' | 'primary' | 'danger' | 'amber';

interface AppCardProps extends ViewProps {
  variant?: AppCardVariant;
  padded?: boolean;
  accentColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function AppCard({
  variant = 'default',
  padded = true,
  accentColor,
  style,
  children,
  ...rest
}: AppCardProps) {
  const palette = useAppPalette();

  const colors: Record<AppCardVariant, { bg: string; border: string; elevated?: boolean }> = {
    default: { bg: palette.surface, border: palette.border },
    elevated: { bg: palette.surfaceElevated, border: palette.border, elevated: true },
    muted: { bg: palette.surfaceMuted, border: palette.border },
    primary: { bg: palette.primarySoftBg, border: palette.primarySoftBorder },
    danger: { bg: palette.dangerSoftBg, border: palette.dangerSoftBorder },
    amber: { bg: palette.amberSoftBg, border: palette.amberSoftBorder },
  };

  const c = colors[variant];

  return (
    <View
      style={[
        styles.card,
        padded && styles.padded,
        {
          backgroundColor: c.bg,
          borderColor: c.border,
          shadowColor: palette.shadowColor,
          ...(accentColor
            ? {
                borderStartWidth: 4,
                borderStartColor: accentColor,
              }
            : {}),
        },
        c.elevated && (palette.isDark ? styles.shadowDark : styles.shadowLight),
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radii.lg,
    borderWidth: 1,
  },
  padded: {
    padding: Space.sm + 2,
  },
  shadowLight: {
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  shadowDark: {
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
});
