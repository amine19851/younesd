import React, { useEffect, useState } from 'react';
import { Animated as RNAnimated, Pressable, StyleSheet, View } from 'react-native';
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

function cancelAnimation(val: RNAnimated.Value) {
  val.stopAnimation();
}

/**
 * Top-anchored, tap-to-dismiss ToastHost using a permanently mounted RN Animated.View
 * (zero Fabric unmount churn and zero Reanimated/Worklets ShadowTree races during 320ms scan bursts).
 */
export function ToastHost() {
  const palette = useAppPalette();
  const insets = useSafeAreaInsets();
  const toast = useOutboxUiStore(s => s.toast);
  const dismissToast = useOutboxUiStore(s => s.dismissToast);

  const [opacity] = useState(() => new RNAnimated.Value(0));
  const [translateY] = useState(() => new RNAnimated.Value(-16));

  useEffect(() => {
    cancelAnimation(opacity);
    cancelAnimation(translateY);
    if (!toast) {
      opacity.setValue(0);
      translateY.setValue(-16);
      return;
    }
    opacity.setValue(0);
    translateY.setValue(-12);
    RNAnimated.parallel([
      RNAnimated.timing(opacity, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
      RNAnimated.timing(translateY, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();

    const timer = setTimeout(() => {
      dismissToast(toast.id);
    }, toast.durationMs);
    return () => {
      clearTimeout(timer);
      cancelAnimation(opacity);
      cancelAnimation(translateY);
    };
  }, [toast, dismissToast, opacity, translateY]);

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
      <RNAnimated.View
        pointerEvents={toast ? 'auto' : 'none'}
        style={[
          styles.toastWrap,
          {
            opacity,
            transform: [{ translateY }],
          },
        ]}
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
            <AppIcon name={TONE_ICONS[toast.tone]} size={19} color={c.accent} />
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
      </RNAnimated.View>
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
