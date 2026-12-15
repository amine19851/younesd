import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
    const timer = setTimeout(() => {
      setVisible(false);
    }, 350);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <Animated.View exiting={FadeOut.duration(250)} style={styles.splashOverlay}>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>YP</Text>
      </View>
      <Text style={styles.brand}>يونس POS</Text>
      <Text style={styles.sub}>تطبيق الجرد والمسح الذكي</Text>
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
    gap: 8,
  },
  badge: {
    width: 72,
    height: 72,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 28,
    fontWeight: '900',
  },
  brand: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: 'bold',
  },
  sub: {
    color: '#e0e7ff',
    fontSize: 13,
    fontWeight: '600',
  },
});
