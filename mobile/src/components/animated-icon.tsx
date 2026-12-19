import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';
import { AppIcon, AppText } from '@/ui';

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
    const timer = setTimeout(() => {
      setVisible(false);
    }, 420);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <Animated.View exiting={FadeOut.duration(240)} style={styles.splashOverlay}>
      <Animated.View entering={ZoomIn.duration(260)} style={styles.outerRing}>
        <View style={styles.badge}>
          <AppIcon name="scanner" size={38} color="#ffffff" />
        </View>
      </Animated.View>
      <AppText variant="display" tone="inverse" align="center">
        YounesPOS
      </AppText>
      <AppText variant="captionBold" align="center" style={styles.sub}>
        منظومة الجرد والمستودع الذكية
      </AppText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#4f46e5',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    gap: 10,
  },
  outerRing: {
    width: 96,
    height: 96,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  badge: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sub: {
    color: '#e0e7ff',
  },
});
