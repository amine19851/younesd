import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { MobileAuthErrorState } from '@/services/mobileAuthGuard';
import type { AuditSessionRecord, ScanInputMode } from '@/store/inventoryStore';
import { AppButton, AppIcon, AppText, BrandMark, SegmentedControl, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';

interface ScannerTopHeaderProps {
  isOnline: boolean;
  pendingCount: number;
  isPushing: boolean;
  authError: MobileAuthErrorState | null;
  scanMode: 'audit' | 'live';
  onChangeScanMode: (mode: 'audit' | 'live') => void;
  activeSession: AuditSessionRecord | null;
  freeLocation: 'shop' | 'warehouse';
  onToggleFreeLocation: () => void;
  scanInputMode: ScanInputMode;
  onToggleScanInputMode: () => void;
  onOpenSessionSheet: () => void;
  onSyncNow: () => void;
  onOpenSettings: () => void;
}

export function ScannerTopHeader({
  isOnline,
  pendingCount,
  isPushing,
  authError,
  scanMode,
  onChangeScanMode,
  activeSession,
  freeLocation,
  onToggleFreeLocation,
  scanInputMode,
  onToggleScanInputMode,
  onOpenSessionSheet,
  onSyncNow,
  onOpenSettings,
}: ScannerTopHeaderProps) {
  const palette = useAppPalette();

  return (
    <View
      style={[
        styles.wrapper,
        { backgroundColor: palette.surface, borderBottomColor: palette.border },
      ]}
    >
      {/* Row 1: Brand + Title + Online Pill + Quick Sync */}
      <View style={[styles.topRow, { flexDirection: RTL_ROW }]}>
        <View style={[styles.brandRow, { flexDirection: RTL_ROW }]}>
          <BrandMark size={28} />
          <AppText variant="section" numberOfLines={1}>
            الماسح الذكي
          </AppText>
          <StatusBadge
            label={isOnline ? 'متصل' : 'أوفلاين'}
            tone={isOnline ? 'emerald' : 'amber'}
            dot
          />
        </View>

        {pendingCount > 0 ? (
          <AppButton
            label={`مزامنة (${pendingCount})`}
            icon="sync"
            variant="primary"
            compact
            loading={isPushing}
            onPress={onSyncNow}
            style={styles.syncBtn}
          />
        ) : (
          <StatusBadge label="متزامن" tone="neutral" icon="cloudDone" />
        )}
      </View>

      {/* Auth Warning Banner */}
      {authError ? (
        <Pressable
          onPress={onOpenSettings}
          style={[
            styles.authBanner,
            {
              flexDirection: RTL_ROW,
              backgroundColor: palette.dangerSoftBg,
              borderColor: palette.dangerSoftBorder,
            },
          ]}
        >
          <AppIcon name="warning" size={16} color={palette.danger} />
          <AppText
            variant="captionBold"
            style={[styles.authText, { color: palette.dangerSoftText }]}
            numberOfLines={2}
          >
            {authError.message} — اضغط لإعادة الربط
          </AppText>
        </Pressable>
      ) : null}

      {/* Row 2: Mode Segmented Control */}
      <SegmentedControl
        value={scanMode}
        onChange={onChangeScanMode}
        options={[
          { value: 'audit', label: 'جرد محلي (أوفلاين)', icon: 'inventory' },
          { value: 'live', label: 'كاشير فوري (POS)', icon: 'bolt' },
        ]}
      />

      {/* Row 3: Audit Session / Free Location / Input Mode */}
      {scanMode === 'audit' ? (
        <View style={[styles.toolsRow, { flexDirection: RTL_ROW }]}>
          <Pressable
            onPress={() => {
              triggerHaptic('selection');
              onOpenSessionSheet();
            }}
            style={[
              styles.toolChip,
              styles.sessionChip,
              {
                flexDirection: RTL_ROW,
                backgroundColor: activeSession ? palette.primarySoftBg : palette.surfaceMuted,
                borderColor: activeSession ? palette.primarySoftBorder : palette.border,
              },
            ]}
          >
            <AppIcon
              name="layers"
              size={15}
              color={activeSession ? palette.primary : palette.textSecondary}
            />
            <AppText
              variant="captionBold"
              style={{
                flex: 1,
                color: activeSession ? palette.primarySoftText : palette.textSecondary,
              }}
              numberOfLines={1}
            >
              {activeSession
                ? `${activeSession.name} (${activeSession.location === 'warehouse' ? 'مستودع' : 'محل'})`
                : 'جلسة جرد: حر'}
            </AppText>
          </Pressable>

          {!activeSession ? (
            <Pressable
              onPress={() => {
                triggerHaptic('selection');
                onToggleFreeLocation();
              }}
              style={[
                styles.toolChip,
                {
                  flexDirection: RTL_ROW,
                  backgroundColor:
                    freeLocation === 'warehouse' ? palette.skySoftBg : palette.surfaceMuted,
                  borderColor:
                    freeLocation === 'warehouse' ? palette.skySoftBorder : palette.border,
                },
              ]}
            >
              <AppIcon
                name={freeLocation === 'warehouse' ? 'warehouse' : 'shop'}
                size={15}
                color={freeLocation === 'warehouse' ? palette.sky : palette.textSecondary}
              />
              <AppText
                variant="captionBold"
                style={{
                  color: freeLocation === 'warehouse' ? palette.skySoftText : palette.textSecondary,
                }}
              >
                {freeLocation === 'warehouse' ? 'المستودع' : 'المحل'}
              </AppText>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => {
              triggerHaptic('selection');
              onToggleScanInputMode();
            }}
            style={[
              styles.toolChip,
              {
                flexDirection: RTL_ROW,
                backgroundColor:
                  scanInputMode === 'prompt_qty' ? palette.amberSoftBg : palette.surfaceMuted,
                borderColor:
                  scanInputMode === 'prompt_qty' ? palette.amberSoftBorder : palette.border,
              },
            ]}
          >
            <AppIcon
              name="tune"
              size={15}
              color={scanInputMode === 'prompt_qty' ? palette.amber : palette.textSecondary}
            />
            <AppText
              variant="captionBold"
              style={{
                color:
                  scanInputMode === 'prompt_qty' ? palette.amberSoftText : palette.textSecondary,
              }}
            >
              {scanInputMode === 'prompt_qty' ? 'سؤال كمية' : 'تراكمي +1'}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: Space.sm + 2,
    paddingTop: Space.xs,
    paddingBottom: Space.xs + 2,
    borderBottomWidth: 1,
    gap: Space.xs,
  },
  topRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space.xs,
  },
  brandRow: {
    alignItems: 'center',
    gap: Space.xs,
    flex: 1,
  },
  syncBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
  },
  authBanner: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  authText: {
    flex: 1,
  },
  toolsRow: {
    gap: 6,
    alignItems: 'center',
  },
  toolChip: {
    minHeight: TouchTarget.min - 4,
    paddingHorizontal: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  sessionChip: {
    flex: 1,
  },
});
