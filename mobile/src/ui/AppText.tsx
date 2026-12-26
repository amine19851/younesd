import React from 'react';
import { Platform, Text, type TextProps, type TextStyle } from 'react-native';
import { TypeScale, type TextVariant } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';

export type TextTone =
  | 'default'
  | 'secondary'
  | 'muted'
  | 'primary'
  | 'emerald'
  | 'amber'
  | 'danger'
  | 'sky'
  | 'inverse';

interface AppTextProps extends TextProps {
  variant?: TextVariant;
  tone?: TextTone;
  tabularNums?: boolean;
  align?: 'right' | 'left' | 'center' | 'auto';
}

export function AppText({
  variant = 'body',
  tone = 'default',
  tabularNums = false,
  align = 'right',
  style,
  children,
  ...rest
}: AppTextProps) {
  const palette = useAppPalette();
  const spec = TypeScale[variant];

  const colorMap: Record<TextTone, string> = {
    default: palette.text,
    secondary: palette.textSecondary,
    muted: palette.textMuted,
    primary: palette.primary,
    emerald: palette.emerald,
    amber: palette.amber,
    danger: palette.danger,
    sky: palette.sky,
    inverse: '#ffffff',
  };

  const baseStyle: TextStyle = {
    fontFamily: spec.fontFamily,
    fontSize: spec.fontSize,
    lineHeight: spec.lineHeight,
    fontWeight: spec.fontWeight,
    color: colorMap[tone],
    textAlign: align,
    writingDirection: align === 'left' ? 'ltr' : 'rtl',
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
    ...(tabularNums ? { fontVariant: ['tabular-nums'] } : {}),
  };

  return (
    <Text style={[baseStyle, style]} {...rest}>
      {children}
    </Text>
  );
}
