import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Radii, TouchTarget } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { triggerHaptic } from '../utils/haptics';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: AppIconName;
  badge?: number;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * RTL/LTR-safe animated segmented control: measures actual `onLayout.x` and `width`
 * of each tab instead of computing `index * width`, so the sliding pill aligns accurately
 * on both Arabic (`I18nManager.isRTL = true`) and French/English (`false`) Android devices.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: SegmentedControlProps<T>) {
  const palette = useAppPalette();
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const indicatorX = useSharedValue(0);
  const indicatorW = useSharedValue(0);
  const hasMeasured = useSharedValue(0);

  const activeLayout = layouts[value];

  useEffect(() => {
    if (!activeLayout || activeLayout.width <= 0) return;
    if (hasMeasured.get() === 0) {
      indicatorX.set(activeLayout.x);
      indicatorW.set(activeLayout.width);
      hasMeasured.set(1);
      return;
    }
    indicatorX.set(withSpring(activeLayout.x, { damping: 20, stiffness: 280 }));
    indicatorW.set(withSpring(activeLayout.width, { damping: 20, stiffness: 280 }));
  }, [activeLayout, hasMeasured, indicatorW, indicatorX]);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.value }],
    width: indicatorW.value,
    opacity: hasMeasured.value,
  }));

  const handleTabLayout = (key: string) => (event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts(prev => {
      const existing = prev[key];
      if (existing && Math.abs(existing.x - x) < 0.5 && Math.abs(existing.width - width) < 0.5) {
        return prev;
      }
      return { ...prev, [key]: { x, width } };
    });
  };

  return (
    <View
      style={[
        styles.track,
        {
          flexDirection: RTL_ROW,
          backgroundColor: palette.surfaceMuted,
          borderColor: palette.border,
        },
        style,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.pill,
          {
            backgroundColor: palette.surface,
            borderColor: palette.primarySoftBorder,
            shadowColor: palette.shadowColor,
          },
          pillStyle,
        ]}
      />
      {options.map(opt => {
        const active = opt.value === value;
        const fg = active ? palette.primary : palette.textSecondary;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onLayout={handleTabLayout(opt.value)}
            onPress={() => {
              if (!active) {
                triggerHaptic('selection');
                onChange(opt.value);
              }
            }}
            style={[styles.tab, { flexDirection: RTL_ROW }]}
          >
            {opt.icon ? <AppIcon name={opt.icon} size={15} color={fg} /> : null}
            <AppText
              variant={active ? 'captionBold' : 'caption'}
              align="center"
              style={{ color: fg }}
              numberOfLines={1}
            >
              {opt.label}
            </AppText>
            {typeof opt.badge === 'number' && opt.badge > 0 ? (
              <View style={[styles.badge, { backgroundColor: palette.primary }]}>
                <AppText variant="micro" tone="inverse" tabularNums>
                  {opt.badge > 99 ? '99+' : opt.badge}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    position: 'relative',
    padding: 4,
    borderRadius: Radii.md + 2,
    borderWidth: 1,
    gap: 2,
  },
  pill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 0,
    borderRadius: Radii.md - 2,
    borderWidth: 1,
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  tab: {
    flex: 1,
    minHeight: TouchTarget.min - 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 8,
    zIndex: 1,
  },
  badge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
