import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import { Animated as RNAnimated, StyleSheet, View } from 'react-native';
import { AppText, BrandMark } from '@/ui';

function cancelAnimation(val: RNAnimated.Value) {
  val.stopAnimation();
}

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);
  const [overlayOpacity] = useState(() => new RNAnimated.Value(1));
  const [emblemScale] = useState(() => new RNAnimated.Value(0.92));

  useEffect(() => {
    let mounted = true;
    void SplashScreen.hideAsync().catch(() => {});
    RNAnimated.timing(emblemScale, {
      toValue: 1,
      duration: 240,
      useNativeDriver: true,
    }).start();

    const timer = setTimeout(() => {
      RNAnimated.timing(overlayOpacity, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          if (mounted) setVisible(false);
        }
      });
    }, 380);

    return () => {
      mounted = false;
      clearTimeout(timer);
      cancelAnimation(overlayOpacity);
      cancelAnimation(emblemScale);
    };
  }, [overlayOpacity, emblemScale]);

  if (!visible) return null;

  return (
    <RNAnimated.View style={[styles.splashOverlay, { opacity: overlayOpacity }]}>
      <RNAnimated.View style={[styles.outerRing, { transform: [{ scale: emblemScale }] }]}>
        <BrandMark size={88} elevated />
      </RNAnimated.View>
      <AppText variant="display" tone="inverse" align="center">
        YounesPOS
      </AppText>
      <View style={styles.subPill}>
        <View style={styles.emeraldDot} />
        <AppText variant="captionBold" align="center" style={styles.sub}>
          منظومة الجرد والمستودع الذكية
        </AppText>
      </View>
    </RNAnimated.View>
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
