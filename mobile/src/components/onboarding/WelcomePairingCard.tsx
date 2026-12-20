import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Radii, Space } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import { AppButton, AppCard, AppIcon, AppText } from '@/ui';
import { RTL_ROW } from '@/utils/rtl';

interface WelcomePairingCardProps {
  onStartQrPairing: () => void;
  onContinueOffline: () => void;
}

const STEPS = [
  'افتح YounesPOS على حاسوب المحل واضغط أيقونة الهاتف (📱) في الشريط العلوي.',
  'تأكد من تفعيل الشبكة المحلية (Wi-Fi) ثم اضغط «توليد رمز الاقتران QR».',
  'امسح الرمز من هاتفك لسحب الكتالوج والبدء بالعمل فوراً حتى بدون إنترنت.',
];

export function WelcomePairingCard({
  onStartQrPairing,
  onContinueOffline,
}: WelcomePairingCardProps) {
  const palette = useAppPalette();

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <AppCard variant="elevated" style={styles.card}>
        <View
          style={[
            styles.logoBox,
            { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
          ]}
        >
          <AppIcon name="qr" size={34} color={palette.primary} />
        </View>

        <AppText variant="title" align="center">
          مرحباً بك في YounesPOS Mobile
        </AppText>
        <AppText variant="body" tone="muted" align="center">
          اربط هاتفك بحاسوب المحل خلال 15 ثانية للبدء بالجرد السريع، استلام الطلبيات، والتحويلات المخزنية.
        </AppText>

        <View style={styles.steps}>
          {STEPS.map((text, idx) => (
            <View key={idx} style={[styles.stepRow, { flexDirection: RTL_ROW }]}>
              <View style={[styles.stepNum, { backgroundColor: palette.primary }]}>
                <AppText variant="micro" tone="inverse" tabularNums>
                  {idx + 1}
                </AppText>
              </View>
              <AppText variant="caption" tone="secondary" style={styles.stepText}>
                {text}
              </AppText>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <AppButton
            label="ربط الهاتف الآن بمسح رمز QR"
            icon="qr"
            variant="primary"
            fullWidth
            onPress={onStartQrPairing}
          />
          <AppButton
            label="متابعة الجرد المحلي بدون ربط حالياً"
            variant="ghost"
            fullWidth
            compact
            onPress={onContinueOffline}
          />
        </View>
      </AppCard>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: Space.lg,
  },
  card: {
    padding: Space.lg,
    gap: Space.md,
    alignItems: 'center',
  },
  logoBox: {
    width: 68,
    height: 68,
    borderRadius: Radii.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  steps: {
    width: '100%',
    gap: Space.sm,
    marginTop: Space.xxs,
  },
  stepRow: {
    alignItems: 'flex-start',
    gap: Space.sm,
  },
  stepNum: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepText: {
    flex: 1,
  },
  actions: {
    width: '100%',
    gap: Space.xs,
    marginTop: Space.xs,
  },
});
