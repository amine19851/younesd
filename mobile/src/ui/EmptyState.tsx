import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Radii, Space } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { AppButton } from './AppButton';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

interface EmptyStateProps {
  icon: AppIconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  const palette = useAppPalette();

  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
        ]}
      >
        <AppIcon name={icon} size={28} color={palette.primary} />
      </View>
      <AppText variant="section" align="center">
        {title}
      </AppText>
      {description ? (
        <AppText variant="caption" tone="muted" align="center" style={styles.desc}>
          {description}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <AppButton label={actionLabel} onPress={onAction} variant="soft" compact style={styles.btn} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingVertical: Space.xxl,
    paddingHorizontal: Space.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space.xs,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: Radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  desc: {
    maxWidth: 280,
  },
  btn: {
    marginTop: Space.xs,
  },
});
