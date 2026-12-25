import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { ScannedItem } from '@/store/inventoryStore';
import { AppButton, AppIcon, AppText, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';

export interface LastScannedHudState {
  name: string;
  barcode: string;
  price?: string;
  itemId?: string;
  expectedStock?: number | null;
  isUnknown?: boolean;
}

interface ScannerHudCardProps {
  lastScanned: LastScannedHudState | null;
  activeHudItem: ScannedItem | undefined;
  scanMode: 'audit' | 'live';
  hasUndo: boolean;
  onAdjustDelta: (delta: number) => void;
  onPressQuantity?: () => void;
  onUndo: () => void;
  onOpenGhostCapture: (barcode: string) => void;
  onOpenManual: () => void;
}

export function ScannerHudCard({
  lastScanned,
  activeHudItem,
  scanMode,
  hasUndo,
  onAdjustDelta,
  onPressQuantity,
  onUndo,
  onOpenGhostCapture,
  onOpenManual,
}: ScannerHudCardProps) {
  const palette = useAppPalette();

  return (
    <View style={styles.dock}>
      {lastScanned ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: lastScanned.isUnknown ? palette.amberSoftBorder : palette.borderStrong,
              shadowColor: palette.shadowColor,
            },
          ]}
        >
          <View style={[styles.topRow, { flexDirection: RTL_ROW }]}>
            <View style={styles.infoCol}>
              <AppText variant="bodyBold" numberOfLines={1}>
                {lastScanned.name}
              </AppText>
              <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                <AppText variant="mono" tone="muted" numberOfLines={1}>
                  {lastScanned.barcode}
                </AppText>
                {lastScanned.price ? (
                  <StatusBadge label={lastScanned.price} tone="emerald" />
                ) : null}
                {typeof lastScanned.expectedStock === 'number' ? (
                  <StatusBadge label={`متوقع: ${lastScanned.expectedStock}`} tone="sky" />
                ) : null}
              </View>
            </View>

            {activeHudItem ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="تعديل الكمية يدوياً"
                onPress={() => {
                  triggerHaptic('selection');
                  onPressQuantity?.();
                }}
                style={[
                  styles.qtyPill,
                  {
                    backgroundColor: palette.primarySoftBg,
                    borderColor: palette.primarySoftBorder,
                  },
                ]}
              >
                <AppText variant="micro" tone="primary">
                  العدد ✎
                </AppText>
                <AppText variant="section" tone="primary" tabularNums>
                  {activeHudItem.quantity}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {scanMode === 'audit' ? (
            <View style={[styles.quickRow, { flexDirection: RTL_ROW }]}>
              {activeHudItem
                ? [-1, 1, 5, 10].map(delta => {
                    const isNeg = delta < 0;
                    return (
                      <Pressable
                        key={delta}
                        accessibilityRole="button"
                        accessibilityLabel={isNeg ? 'إنقاص 1' : `زيادة ${delta}`}
                        onPress={() => {
                          triggerHaptic('light');
                          onAdjustDelta(delta);
                        }}
                        style={[
                          styles.deltaBtn,
                          {
                            backgroundColor: isNeg ? palette.dangerSoftBg : palette.surfaceMuted,
                            borderColor: isNeg ? palette.dangerSoftBorder : palette.borderStrong,
                          },
                        ]}
                      >
                        <AppText
                          variant="captionBold"
                          tabularNums
                          style={isNeg ? { color: palette.dangerSoftText } : undefined}
                        >
                          {isNeg ? '−1' : `+${delta}`}
                        </AppText>
                      </Pressable>
                    );
                  })
                : null}

              {lastScanned.isUnknown ? (
                <Pressable
                  onPress={() => {
                    triggerHaptic('light');
                    onOpenGhostCapture(lastScanned.barcode);
                  }}
                  style={[
                    styles.actionChip,
                    {
                      flexDirection: RTL_ROW,
                      backgroundColor: palette.amberSoftBg,
                      borderColor: palette.amberSoftBorder,
                    },
                  ]}
                >
                  <AppIcon name="addBox" size={16} color={palette.amber} />
                  <AppText variant="captionBold" style={{ color: palette.amberSoftText }}>
                    تسجيل جديد
                  </AppText>
                </Pressable>
              ) : null}

              {hasUndo ? (
                <Pressable
                  onPress={() => {
                    triggerHaptic('warning');
                    onUndo();
                  }}
                  style={[
                    styles.actionChip,
                    {
                      flexDirection: RTL_ROW,
                      backgroundColor: palette.dangerSoftBg,
                      borderColor: palette.dangerSoftBorder,
                    },
                  ]}
                >
                  <AppIcon name="undo" size={16} color={palette.danger} />
                  <AppText variant="captionBold" style={{ color: palette.dangerSoftText }}>
                    تراجع
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <AppButton
        label="إدخال وبحث بالاسم أو الباركود"
        icon="search"
        variant="secondary"
        fullWidth
        onPress={onOpenManual}
        style={[
          styles.manualBtn,
          {
            backgroundColor: palette.surface,
            borderColor: palette.borderStrong,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    gap: 8,
  },
  card: {
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: Space.sm,
    gap: 8,
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  topRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  infoCol: {
    flex: 1,
    gap: 4,
  },
  metaRow: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  qtyPill: {
    minWidth: 64,
    minHeight: TouchTarget.min,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickRow: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  deltaBtn: {
    minWidth: TouchTarget.min + 4,
    minHeight: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  actionChip: {
    minHeight: TouchTarget.min,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  manualBtn: {
    elevation: 4,
  },
});
