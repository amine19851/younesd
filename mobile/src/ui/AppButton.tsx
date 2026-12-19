import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Radii, TouchTarget } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { triggerHaptic, type HapticKind } from '../utils/haptics';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

export type AppButtonVariant = 'primary' | 'secondary' | 'emerald' | 'danger' | 'soft' | 'ghost';

interface AppButtonProps {
  label: string;
  onPress: () => void;
  variant?: AppButtonVariant;
  icon?: AppIconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  compact?: boolean;
  haptic?: HapticKind | false;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function AppButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  fullWidth = false,
  compact = false,
  haptic = 'light',
  style,
  accessibilityLabel,
}: AppButtonProps) {
  const palette = useAppPalette();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const isDisabled = disabled || loading;

  const visualMap: Record<
    AppButtonVariant,
    { bg: string; border: string; text: string }
  > = {
    primary: { bg: palette.primary, border: palette.primary, text: '#ffffff' },
    emerald: { bg: palette.emerald, border: palette.emerald, text: '#ffffff' },
    danger: { bg: palette.danger, border: palette.danger, text: '#ffffff' },
    secondary: { bg: palette.surface, border: palette.borderStrong, text: palette.text },
    soft: {
      bg: palette.primarySoftBg,
      border: palette.primarySoftBorder,
      text: palette.primarySoftText,
    },
    ghost: { bg: 'transparent', border: 'transparent', text: palette.textSecondary },
  };

  const colors = visualMap[variant];

  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      disabled={isDisabled}
      onPressIn={() => {
        if (!isDisabled) {
          scale.set(withSpring(0.97, { damping: 18, stiffness: 320 }));
        }
      }}
      onPressOut={() => {
        scale.set(withSpring(1, { damping: 18, stiffness: 320 }));
      }}
      onPress={() => {
        if (isDisabled) return;
        if (haptic !== false) triggerHaptic(haptic);
        onPress();
      }}
      style={[
        styles.base,
        {
          flexDirection: RTL_ROW,
          minHeight: compact ? TouchTarget.min : TouchTarget.comfortable,
          paddingHorizontal: compact ? 12 : 16,
          backgroundColor: colors.bg,
          borderColor: colors.border,
          opacity: isDisabled ? 0.55 : 1,
        },
        fullWidth && styles.fullWidth,
        animatedStyle,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.text} />
      ) : (
        <>
          {icon ? <AppIcon name={icon} size={compact ? 17 : 19} color={colors.text} /> : null}
          <AppText
            variant={compact ? 'captionBold' : 'bodyBold'}
            align="center"
            style={{ color: colors.text }}
            numberOfLines={1}
          >
            {label}
          </AppText>
        </>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  fullWidth: {
    width: '100%',
  },
});
