import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppText, BrandMark } from '@/ui';

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);
  const overlayOpacity = useSharedValue(1);
  const emblemScale = useSharedValue(0.92);

  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
    emblemScale.set(withTiming(1, { duration: 240 }));

    const timer = setTimeout(() => {
      overlayOpacity.set(
        withTiming(0, { duration: 220 }, finished => {
          if (finished) {
            runOnJS(setVisible)(false);
          }
        })
      );
    }, 380);

    return () => {
      clearTimeout(timer);
      cancelAnimation(overlayOpacity);
      cancelAnimation(emblemScale);
    };
  }, [overlayOpacity, emblemScale]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const emblemStyle = useAnimatedStyle(() => ({
    transform: [{ scale: emblemScale.value }],
  }));

  if (!visible) return null;

  return (
    <Animated.View style={[styles.splashOverlay, overlayStyle]}>
      <Animated.View style={[styles.outerRing, emblemStyle]}>
        <BrandMark size={88} elevated />
      </Animated.View>
      <AppText variant="display" tone="inverse" align="center">
        YounesPOS
      </AppText>
      <View style={styles.subPill}>
        <View style={styles.emeraldDot} />
        <AppText variant="captionBold" align="center" style={styles.sub}>
          منظومة الجرد والمستودع الذكية
        </AppText>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    gap: 12,
  },
  outerRing: {
    padding: 10,
    borderRadius: 30,
    backgroundColor: 'rgba(79, 70, 229, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(165, 180, 252, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  subPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.28)',
  },
  emeraldDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  sub: {
    color: '#A7F3D0',
  },
});
