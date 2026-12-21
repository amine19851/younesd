import React, { useEffect, useState } from 'react';
import { Animated as RNAnimated, type StyleProp, type ViewStyle } from 'react-native';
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
  const [opacity] = useState(() => new RNAnimated.Value(0.45));

  useEffect(() => {
    const loop = RNAnimated.loop(
      RNAnimated.sequence([
        RNAnimated.timing(opacity, {
          toValue: 0.85,
          duration: 650,
          useNativeDriver: true,
        }),
        RNAnimated.timing(opacity, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
      opacity.stopAnimation();
    };
  }, [opacity]);

  return (
    <RNAnimated.View
      style={[
        {
          height,
          width,
          borderRadius: radius,
          backgroundColor: palette.skeleton,
          opacity,
        },
        style,
      ]}
    />
  );
}
