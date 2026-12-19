import React, { useEffect } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Radii } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';

interface SkeletonBlockProps {
  height: number;
  width?: number | `${number}%`;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

export function SkeletonBlock({
  height,
  width = '100%',
  radius = Radii.md,
  style,
}: SkeletonBlockProps) {
  const palette = useAppPalette();
  const opacity = useSharedValue(0.45);

  useEffect(() => {
    opacity.set(
      withRepeat(
        withSequence(withTiming(0.85, { duration: 650 }), withTiming(0.45, { duration: 650 })),
        -1,
        false
      )
    );
  }, [opacity]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View
      style={[
        {
          height,
          width,
          borderRadius: radius,
          backgroundColor: palette.skeleton,
        },
        animStyle,
        style,
      ]}
    />
  );
}
