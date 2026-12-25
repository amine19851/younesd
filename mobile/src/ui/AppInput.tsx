import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { FONT_FAMILY_ARABIC, FONT_FAMILY_MONO, Radii, TouchTarget } from '../constants/typography';
import { useAppPalette } from '../hooks/useAppPalette';
import { RTL_ROW } from '../utils/rtl';
import { AppIcon, type AppIconName } from './AppIcon';
import { AppText } from './AppText';

interface AppInputProps extends TextInputProps {
  label?: string;
  helperText?: string;
  errorText?: string;
  icon?: AppIconName;
  ltr?: boolean;
  mono?: boolean;
  allowToggleSecret?: boolean;
  clearable?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
}

export function AppInput({
  label,
  helperText,
  errorText,
  icon,
  ltr = false,
  mono = false,
  allowToggleSecret = false,
  clearable = false,
  secureTextEntry,
  containerStyle,
  style,
  onFocus,
  onBlur,
  value,
  onChangeText,
  ...rest
}: AppInputProps) {
  const palette = useAppPalette();
  const [focused, setFocused] = useState(false);
  const [secretVisible, setSecretVisible] = useState(false);

  const effectiveSecure = Boolean(secureTextEntry && !secretVisible);
  const borderColor = errorText
    ? palette.danger
    : focused
      ? palette.primary
      : palette.inputBorder;

  return (
    <View style={[styles.wrap, containerStyle]}>
      {label ? (
        <AppText variant="captionBold" tone="secondary" style={styles.label}>
          {label}
        </AppText>
      ) : null}
      <View
        style={[
          styles.inputBox,
          {
            flexDirection: ltr ? 'row' : RTL_ROW,
            backgroundColor: palette.inputBg,
            borderColor,
          },
        ]}
      >
        {icon ? <AppIcon name={icon} size={18} color={focused ? palette.primary : palette.textMuted} /> : null}
        <TextInput
          placeholderTextColor={palette.textMuted}
          secureTextEntry={effectiveSecure}
          value={value}
          onChangeText={onChangeText}
          onFocus={e => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={e => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            {
              color: palette.text,
              fontFamily: mono ? FONT_FAMILY_MONO : FONT_FAMILY_ARABIC,
              textAlign: ltr ? 'left' : 'right',
              ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
            },
            style,
          ]}
          {...rest}
        />
        {clearable && typeof value === 'string' && value.length > 0 && onChangeText ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="مسح النص"
            onPress={() => onChangeText('')}
            style={styles.eyeBtn}
          >
            <AppIcon name="close" size={18} color={palette.textMuted} />
          </Pressable>
        ) : null}
        {allowToggleSecret && secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={secretVisible ? 'إخفاء الرمز' : 'إظهار الرمز'}
            onPress={() => setSecretVisible(v => !v)}
            style={styles.eyeBtn}
          >
            <AppIcon
              name={secretVisible ? 'eyeOff' : 'eye'}
              size={19}
              color={palette.textMuted}
            />
          </Pressable>
        ) : null}
      </View>
      {errorText ? (
        <AppText variant="micro" tone="danger" style={styles.helper}>
          {errorText}
        </AppText>
      ) : helperText ? (
        <AppText variant="micro" tone="muted" style={styles.helper}>
          {helperText}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
  },
  label: {
    marginBottom: 6,
  },
  inputBox: {
    minHeight: TouchTarget.comfortable,
    borderWidth: 1.25,
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helper: {
    marginTop: 4,
  },
});
