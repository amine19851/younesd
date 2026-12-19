import React from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { FONT_FAMILY_MONO, Radii, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import { AppIcon, AppText } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';
import {
  addDaysToYmd,
  addMonthsToYmd,
  getTodayLocalYmd,
  isValidYmdDate,
} from '../utils/warehouseOps';

export interface FefoDatePickerProps {
  value: string;
  onChange: (nextYmd: string) => void;
  label?: string;
}

const PRESETS: Array<{ label: string; kind: 'days' | 'months'; amount: number }> = [
  { label: '+7 أيام', kind: 'days', amount: 7 },
  { label: '+1 شهر', kind: 'months', amount: 1 },
  { label: '+3 أشهر', kind: 'months', amount: 3 },
  { label: '+6 أشهر', kind: 'months', amount: 6 },
  { label: '+1 سنة', kind: 'months', amount: 12 },
];

export function FefoDatePicker({
  value,
  onChange,
  label = 'تاريخ انتهاء الصلاحية (FEFO)',
}: FefoDatePickerProps) {
  const palette = useAppPalette();
  const today = getTodayLocalYmd();
  const hasValid = isValidYmdDate(value);

  return (
    <View
      style={[styles.wrap, { borderColor: palette.border, backgroundColor: palette.surfaceMuted }]}
    >
      <View style={[styles.headerRow, { flexDirection: RTL_ROW }]}>
        <View style={[styles.labelRow, { flexDirection: RTL_ROW }]}>
          <AppIcon name="calendar" size={16} color={palette.primary} />
          <AppText variant="captionBold" tone="secondary">
            {label}
          </AppText>
        </View>
        {value ? (
          <Pressable
            onPress={() => {
              triggerHaptic('light');
              onChange('');
            }}
            style={styles.clearBtn}
          >
            <AppText variant="captionBold" tone="danger">
              مسح
            </AppText>
          </Pressable>
        ) : null}
      </View>

      <View style={[styles.presetsRow, { flexDirection: RTL_ROW }]}>
        {PRESETS.map(p => (
          <Pressable
            key={p.label}
            style={[
              styles.presetChip,
              { borderColor: palette.primarySoftBorder, backgroundColor: palette.primarySoftBg },
            ]}
            onPress={() => {
              triggerHaptic('selection');
              const next =
                p.kind === 'days'
                  ? addDaysToYmd(today, p.amount)
                  : addMonthsToYmd(today, p.amount);
              onChange(next);
            }}
          >
            <AppText variant="captionBold" style={{ color: palette.primarySoftText }}>
              {p.label}
            </AppText>
          </Pressable>
        ))}
      </View>

      <View style={[styles.inputRow, { flexDirection: RTL_ROW }]}>
        <Pressable
          style={[
            styles.stepBtn,
            { borderColor: palette.borderStrong, backgroundColor: palette.surface },
          ]}
          onPress={() => {
            triggerHaptic('light');
            onChange(addDaysToYmd(hasValid ? value : today, 1));
          }}
        >
          <AppText variant="captionBold">+1 يوم</AppText>
        </Pressable>

        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={palette.textMuted}
          autoCapitalize="none"
          keyboardType="numbers-and-punctuation"
          style={[
            styles.dateInput,
            {
              color: palette.text,
              fontFamily: FONT_FAMILY_MONO,
              borderColor: value && !hasValid ? palette.danger : palette.inputBorder,
              backgroundColor: palette.inputBg,
              ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
            },
          ]}
        />

        <Pressable
          style={[
            styles.stepBtn,
            { borderColor: palette.borderStrong, backgroundColor: palette.surface },
          ]}
          onPress={() => {
            triggerHaptic('light');
            onChange(addDaysToYmd(hasValid ? value : today, -1));
          }}
        >
          <AppText variant="captionBold">-1 يوم</AppText>
        </Pressable>
      </View>

      {value && !hasValid ? (
        <AppText variant="micro" tone="danger">
          الصيغة المطلوبة: YYYY-MM-DD (مثال: 2027-06-30)
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: Radii.md,
    padding: 12,
    gap: 10,
  },
  headerRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  labelRow: {
    alignItems: 'center',
    gap: 6,
  },
  clearBtn: {
    minHeight: 36,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  presetsRow: {
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: Radii.pill,
    paddingHorizontal: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    minHeight: TouchTarget.min,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateInput: {
    flex: 1,
    minHeight: TouchTarget.min,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: 10,
    fontSize: 14,
    textAlign: 'center',
    fontWeight: '700',
  },
});
