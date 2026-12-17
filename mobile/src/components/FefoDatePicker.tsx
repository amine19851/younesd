import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View, useColorScheme } from 'react-native';
import { getMobilePalette } from '@/constants/theme';
import {
  addDaysToYmd,
  addMonthsToYmd,
  getTodayLocalYmd,
  isValidYmdDate,
} from '../utils/warehouseOps';
import { RTL_ROW } from '../utils/rtl';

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
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const today = getTodayLocalYmd();
  const hasValid = isValidYmdDate(value);

  return (
    <View style={[styles.wrap, { borderColor: palette.border, backgroundColor: palette.surfaceMuted }]}>
      <View style={styles.headerRow}>
        <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
        {value ? (
          <TouchableOpacity onPress={() => onChange('')} hitSlop={8}>
            <Text style={[styles.clearText, { color: palette.danger }]}>مسح</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.presetsRow}>
        {PRESETS.map(p => (
          <TouchableOpacity
            key={p.label}
            style={[
              styles.presetChip,
              { borderColor: palette.primarySoftBorder, backgroundColor: palette.primarySoftBg },
            ]}
            onPress={() => {
              const next =
                p.kind === 'days'
                  ? addDaysToYmd(today, p.amount)
                  : addMonthsToYmd(today, p.amount);
              onChange(next);
            }}
          >
            <Text style={[styles.presetText, { color: palette.primarySoftText }]}>{p.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.inputRow}>
        <TouchableOpacity
          style={[styles.stepBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
          onPress={() => onChange(addDaysToYmd(hasValid ? value : today, -1))}
        >
          <Text style={[styles.stepText, { color: palette.text }]}>-1 يوم</Text>
        </TouchableOpacity>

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
              borderColor: value && !hasValid ? palette.danger : palette.inputBorder,
              backgroundColor: palette.inputBg,
            },
          ]}
        />

        <TouchableOpacity
          style={[styles.stepBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
          onPress={() => onChange(addDaysToYmd(hasValid ? value : today, 1))}
        >
          <Text style={[styles.stepText, { color: palette.text }]}>+1 يوم</Text>
        </TouchableOpacity>
      </View>

      {value && !hasValid ? (
        <Text style={[styles.errText, { color: palette.danger }]}>
          الصيغة المطلوبة: YYYY-MM-DD (مثال: 2027-06-30)
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  headerRow: {
    flexDirection: RTL_ROW,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
  },
  clearText: {
    fontSize: 12,
    fontWeight: '700',
  },
  presetsRow: {
    flexDirection: RTL_ROW,
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  presetText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  stepText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dateInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    textAlign: 'center',
    fontWeight: '700',
  },
  errText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
