import React, { useEffect, useMemo, useState } from 'react';
import {
  Animated as RNAnimated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Radii, Space, TouchTarget } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon } from './AppIcon';
import { AppText } from './AppText';

interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  scrollable?: boolean;
  maxHeightPct?: `${number}%`;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Crash-proof Interactive Bottom Sheet built on React Native's native-driver Animated + PanResponder:
 * - Zero nested modal root gesture containers (eliminates Fabric C++ view-hierarchy crashes).
 * - Zero worklet thread callback hops across native UI runtimes.
 * - Cancels prior animations (`cancelAnimation(translateY)` helper via `.stopAnimation()`) and checks `finished` before invoking `onClose`.
 * - Tracks Android soft-keyboard height directly via Keyboard listeners so hardware Back dismissal never leaves a stuck bottom gap.
 */
function cancelAnimation(val: RNAnimated.Value) {
  val.stopAnimation();
}

export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  scrollable = true,
  maxHeightPct = '88%',
  contentStyle,
}: BottomSheetProps) {
  const palette = useAppPalette();
  const insets = useSafeAreaInsets();
  const [translateY] = useState(() => new RNAnimated.Value(60));
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);

  useEffect(() => {
    cancelAnimation(translateY);
    if (visible) {
      translateY.setValue(60);
      RNAnimated.spring(translateY, {
        toValue: 0,
        damping: 22,
        stiffness: 260,
        mass: 0.9,
        useNativeDriver: true,
      }).start();
    } else {
      translateY.setValue(60);
    }
    return () => {
      cancelAnimation(translateY);
    };
  }, [visible, translateY]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !visible) {
      return;
    }
    const showSub = Keyboard.addListener('keyboardDidShow', e => {
      const h = e?.endCoordinates?.height ?? 0;
      setAndroidKeyboardHeight(h > 0 ? h : 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      setAndroidKeyboardHeight(0);
    };
  }, [visible]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gestureState) =>
          gestureState.dy > 6 && Math.abs(gestureState.dy) > Math.abs(gestureState.dx),
        onPanResponderMove: (_, gestureState) => {
          if (gestureState.dy > 0) {
            translateY.setValue(gestureState.dy);
          }
        },
        onPanResponderRelease: (_, gestureState) => {
          if (gestureState.dy > 90 || gestureState.vy > 0.85) {
            RNAnimated.timing(translateY, {
              toValue: 420,
              duration: 180,
              useNativeDriver: true,
            }).start(({ finished }) => {
              if (finished) {
                onClose();
              }
            });
          } else {
            RNAnimated.spring(translateY, {
              toValue: 0,
              damping: 20,
              stiffness: 280,
              mass: 0.9,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          RNAnimated.spring(translateY, {
            toValue: 0,
            damping: 20,
            stiffness: 280,
            mass: 0.9,
            useNativeDriver: true,
          }).start();
        },
      }),
    [onClose, translateY]
  );

  const effectiveBottomInset =
    Platform.OS === 'android'
      ? Math.max(insets.bottom, Space.md) + androidKeyboardHeight
      : Math.max(insets.bottom, Space.md);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.backdrop, { backgroundColor: palette.overlay }]}
        >
          <Pressable style={styles.backdropTap} onPress={onClose} />
          <RNAnimated.View
            style={[
              styles.sheet,
              {
                maxHeight: maxHeightPct,
                backgroundColor: palette.surface,
                borderColor: palette.border,
                paddingBottom: effectiveBottomInset,
                transform: [{ translateY }],
              },
            ]}
          >
            <View style={styles.dragArea} {...panResponder.panHandlers}>
              <View style={[styles.handle, { backgroundColor: palette.borderStrong }]} />
              <View style={[styles.headerRow, { flexDirection: RTL_ROW }]}>
                <View style={styles.titleCol}>
                  <AppText variant="section" numberOfLines={1}>
                    {title}
                  </AppText>
                  {subtitle ? (
                    <AppText variant="caption" tone="muted" numberOfLines={2}>
                      {subtitle}
                    </AppText>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="إغلاق"
                  onPress={onClose}
                  style={[styles.closeBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <AppIcon name="close" size={18} color={palette.textSecondary} />
                </Pressable>
              </View>
            </View>

            {scrollable ? (
              <ScrollView
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[styles.scrollInner, contentStyle]}
              >
                {children}
              </ScrollView>
            ) : (
              <View style={[styles.scrollInner, contentStyle]}>{children}</View>
            )}

            {footer ? (
              <View style={[styles.footer, { borderTopColor: palette.border }]}>{footer}</View>
            ) : null}
          </RNAnimated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropTap: {
    flex: 1,
  },
  sheet: {
    borderTopLeftRadius: Radii.xl + 4,
    borderTopRightRadius: Radii.xl + 4,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  dragArea: {
    paddingTop: 10,
    paddingHorizontal: Space.md,
    paddingBottom: 10,
  },
  handle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  },
  headerRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleCol: {
    flex: 1,
    gap: 2,
  },
  closeBtn: {
    width: TouchTarget.min - 4,
    height: TouchTarget.min - 4,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollInner: {
    paddingHorizontal: Space.md,
    paddingBottom: Space.sm,
    gap: Space.sm,
  },
  footer: {
    paddingHorizontal: Space.md,
    paddingTop: Space.sm,
    borderTopWidth: 1,
  },
});
