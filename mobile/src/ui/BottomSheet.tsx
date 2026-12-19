import React, { useEffect } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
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
 * Interactive Bottom Sheet wrapped in its own GestureHandlerRootView so pan-to-dismiss
 * works reliably inside Android Modal Dialog windows, with solid high-contrast surfaces
 * and KeyboardAvoidingView + ScrollView so soft keyboards never cover action buttons.
 */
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
  const translateY = useSharedValue(60);

  useEffect(() => {
    if (visible) {
      translateY.set(60);
      translateY.set(withSpring(0, { damping: 22, stiffness: 260 }));
    }
  }, [visible, translateY]);

  const panGesture = Gesture.Pan()
    .onUpdate(e => {
      if (e.translationY > 0) {
        translateY.set(e.translationY);
      }
    })
    .onEnd(e => {
      if (e.translationY > 90 || e.velocityY > 650) {
        translateY.set(
          withTiming(400, { duration: 180 }, () => {
            runOnJS(onClose)();
          })
        );
      } else {
        translateY.set(withSpring(0, { damping: 20, stiffness: 280 }));
      }
    });

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={[styles.backdrop, { backgroundColor: palette.overlay }]}
        >
          <Pressable style={styles.backdropTap} onPress={onClose} />
          <Animated.View
            style={[
              styles.sheet,
              {
                maxHeight: maxHeightPct,
                backgroundColor: palette.surface,
                borderColor: palette.border,
                paddingBottom: Math.max(insets.bottom, Space.md),
              },
              sheetAnimStyle,
            ]}
          >
            <GestureDetector gesture={panGesture}>
              <View style={styles.dragArea}>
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
            </GestureDetector>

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
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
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
