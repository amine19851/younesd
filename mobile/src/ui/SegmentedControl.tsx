import React from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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
 * 100% RTL/LTR-safe segmented control: renders the active elevated pill directly inside
 * the selected tab item (avoiding absolute `left: 0` + `translateX` inversion bugs on Arabic
 * Android system locales where Yoga flips `left` to physical right).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: SegmentedControlProps<T>) {
  const palette = useAppPalette();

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
      {options.map(opt => {
        const active = opt.value === value;
        const fg = active ? palette.primary : palette.textSecondary;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) {
                triggerHaptic('selection');
                onChange(opt.value);
              }
            }}
            style={[
              styles.tab,
              { flexDirection: RTL_ROW },
              active && [
                styles.tabActive,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.primarySoftBorder,
                  shadowColor: palette.shadowColor,
                },
              ],
            ]}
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
    padding: 4,
    borderRadius: Radii.md + 2,
    borderWidth: 1,
    gap: 4,
  },
  tab: {
    flex: 1,
    minHeight: TouchTarget.min - 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: Radii.md - 2,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabActive: {
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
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
