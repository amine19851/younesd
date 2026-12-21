import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Radii, Space } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { useOutboxUiStore, type ToastTone } from '../store/outboxUiStore';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

const TONE_ICONS: Record<ToastTone, AppIconName> = {
  info: 'info',
  success: 'check',
  warning: 'warning',
  danger: 'error',
};

/**
 * Top-anchored, tap-to-dismiss ToastHost using a single persistent Animated.View
 * (zero Reanimated entering/exiting layout unmount animations) so rapid 320ms
 * barcode scans never trigger Fabric C++ ShadowTree races and never cover bottom action docks.
 */
export function ToastHost() {
  const palette = useAppPalette();
  const insets = useSafeAreaInsets();
  const toast = useOutboxUiStore(s => s.toast);
  const dismissToast = useOutboxUiStore(s => s.dismissToast);

  const opacity = useSharedValue(0);
  const translateY = useSharedValue(-16);

  useEffect(() => {
    cancelAnimation(opacity);
    cancelAnimation(translateY);
    if (!toast) {
      opacity.set(0);
      translateY.set(-16);
      return;
    }
    opacity.set(0);
    translateY.set(-12);
    opacity.set(withTiming(1, { duration: 150 }));
    translateY.set(withTiming(0, { duration: 160 }));

    const timer = setTimeout(() => {
      dismissToast(toast.id);
    }, toast.durationMs);
    return () => clearTimeout(timer);
  }, [toast, dismissToast, opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const toneColors: Record<ToastTone, { bg: string; border: string; fg: string; accent: string }> = {
    info: {
      bg: palette.surfaceElevated,
      border: palette.primarySoftBorder,
      fg: palette.text,
      accent: palette.primary,
    },
    success: {
      bg: palette.emeraldSoftBg,
      border: palette.emeraldSoftBorder,
      fg: palette.emeraldSoftText,
      accent: palette.emerald,
    },
    warning: {
      bg: palette.amberSoftBg,
      border: palette.amberSoftBorder,
      fg: palette.amberSoftText,
      accent: palette.amber,
    },
    danger: {
      bg: palette.dangerSoftBg,
      border: palette.dangerSoftBorder,
      fg: palette.dangerSoftText,
      accent: palette.danger,
    },
  };

  const activeTone: ToastTone = toast?.tone ?? 'info';
  const c = toneColors[activeTone];

  return (
    <View
      pointerEvents={toast ? 'box-none' : 'none'}
      style={[styles.host, { top: Math.max(insets.top, 8) + 8 }]}
    >
      <Animated.View
        pointerEvents={toast ? 'auto' : 'none'}
        style={[styles.toastWrap, animStyle]}
      >
        {toast ? (
          <Pressable
            accessibilityRole="alert"
            onPress={() => dismissToast(toast.id)}
            style={[
              styles.toast,
              {
                flexDirection: RTL_ROW,
                backgroundColor: c.bg,
                borderColor: c.border,
                shadowColor: palette.shadowColor,
              },
            ]}
          >
            <AppIcon name={TONE_ICONS[activeTone]} size={19} color={c.accent} />
            <AppText variant="captionBold" style={[styles.msg, { color: c.fg }]} numberOfLines={2}>
              {toast.message}
            </AppText>
            {toast.actionLabel && toast.onAction ? (
              <Pressable
                onPress={() => {
                  const fn = toast.onAction;
                  dismissToast(toast.id);
                  fn?.();
                }}
                style={[styles.actionBtn, { backgroundColor: c.accent }]}
              >
                <AppText variant="micro" tone="inverse">
                  {toast.actionLabel}
                </AppText>
              </Pressable>
            ) : null}
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: Space.md,
    right: Space.md,
    zIndex: 999,
    alignItems: 'center',
  },
  toastWrap: {
    width: '100%',
  },
  toast: {
    width: '100%',
    borderRadius: Radii.md + 2,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
    gap: 10,
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  msg: {
    flex: 1,
  },
  actionBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: Radii.sm,
  },
});
