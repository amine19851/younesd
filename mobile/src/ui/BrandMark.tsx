import React from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

const BRAND_MARK_IMAGE = require('../../assets/images/brand-mark.png');

interface BrandMarkProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  elevated?: boolean;
}

/**
 * Unified YounesPOS brand emblem (royal indigo squircle + geometric Y monogram + emerald scan beam).
 * Renders identically across Splash, Onboarding, Scanner Header, Settings, and Desktop.
 */
export function BrandMark({ size = 40, style, elevated = false }: BrandMarkProps) {
  const radius = Math.round(size * 0.24);
  return (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: radius },
        elevated && styles.elevated,
        style,
      ]}
    >
      <Image
        source={BRAND_MARK_IMAGE}
        style={{ width: size, height: size, borderRadius: radius }}
        resizeMode="contain"
        accessibilityLabel="شعار YounesPOS"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  elevated: {
    shadowColor: '#020617',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
});
