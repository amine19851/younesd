import React, { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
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
  imageUrl?: string | null;
  isUnknown?: boolean;
}

interface ScannerHudCardProps {
  lastScanned: LastScannedHudState | null;
  activeHudItem: ScannedItem | undefined;
  scanMode: 'audit' | 'live';
  serverUrl?: string | null;
  hasUndo: boolean;
  onAdjustDelta: (delta: number) => void;
  onPressQuantity?: () => void;
  onUndo: () => void;
  onOpenGhostCapture: (barcode: string) => void;
  onOpenManual: () => void;
}

function resolveProductImageUri(
  imageUrl: string | null | undefined,
  serverUrl: string | null | undefined
): string | null {
  const raw = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  const origin = typeof serverUrl === 'string' ? serverUrl.trim().replace(/\/+$/, '') : '';
  if (!origin) return null;
  return raw.startsWith('/') ? `${origin}${raw}` : `${origin}/${raw}`;
}

export function ScannerHudCard({
  lastScanned,
  activeHudItem,
  scanMode,
  serverUrl,
  hasUndo,
  onAdjustDelta,
  onPressQuantity,
  onUndo,
  onOpenGhostCapture,
  onOpenManual,
}: ScannerHudCardProps) {
  const palette = useAppPalette();
  const [failedImgUri, setFailedImgUri] = useState<string | null>(null);

  const resolvedImgUri = useMemo(
    () => resolveProductImageUri(lastScanned?.imageUrl, serverUrl),
    [lastScanned?.imageUrl, serverUrl]
  );
  const showProductThumb = Boolean(resolvedImgUri && failedImgUri !== resolvedImgUri);

  return (
    <View style={styles.dock}>
      {lastScanned ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.overlayCard,
              borderColor: lastScanned.isUnknown ? palette.amberSoftBorder : palette.borderStrong,
              shadowColor: palette.shadowColor,
            },
          ]}
        >
          <View style={[styles.topRow, { flexDirection: RTL_ROW }]}>
            {/* Product Thumbnail (Owner-approved Studio Spec: صورة المنتج = نعم) */}
            <View
              style={[
                styles.thumbBox,
                {
                  backgroundColor: lastScanned.isUnknown
                    ? palette.amberSoftBg
                    : palette.surfaceMuted,
                  borderColor: lastScanned.isUnknown
                    ? palette.amberSoftBorder
                    : palette.borderStrong,
                },
              ]}
            >
              {showProductThumb && resolvedImgUri ? (
                <Image
                  source={{ uri: resolvedImgUri }}
                  style={styles.thumbImage}
                  resizeMode="cover"
                  onError={() => setFailedImgUri(resolvedImgUri)}
                />
              ) : (
                <AppIcon
                  name={lastScanned.isUnknown ? 'addBox' : 'inventory'}
                  size={22}
                  color={lastScanned.isUnknown ? palette.amber : palette.primary}
                />
              )}
            </View>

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
                ? [-1, 1, 6, 12].map(delta => {
                    const isNeg = delta < 0;
                    const isCarton = delta === 12;
                    return (
                      <Pressable
                        key={delta}
                        accessibilityRole="button"
                        accessibilityLabel={
                          isNeg ? 'إنقاص 1' : isCarton ? 'زيادة كرتون 12' : `زيادة ${delta}`
                        }
                        onPress={() => {
                          triggerHaptic('light');
                          onAdjustDelta(delta);
                        }}
                        style={[
                          styles.deltaBtn,
                          {
                            backgroundColor: isNeg
                              ? palette.dangerSoftBg
                              : isCarton
                                ? palette.primarySoftBg
                                : palette.surfaceMuted,
                            borderColor: isNeg
                              ? palette.dangerSoftBorder
                              : isCarton
                                ? palette.primarySoftBorder
                                : palette.borderStrong,
                          },
                        ]}
                      >
                        <AppText
                          variant="captionBold"
                          tabularNums
                          style={
                            isNeg
                              ? { color: palette.dangerSoftText }
                              : isCarton
                                ? { color: palette.primarySoftText }
                                : undefined
                          }
                        >
                          {isNeg ? '−1' : isCarton ? '+12 📦' : `+${delta}`}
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
                      backgroundColor: palette.amberSoftBg,
                      borderColor: palette.amberSoftBorder,
                    },
                  ]}
                >
                  <AppIcon name="undo" size={16} color={palette.amber} />
                  <AppText variant="captionBold" style={{ color: palette.amberSoftText }}>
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
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 7,
  },
  topRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  thumbBox: {
    width: 46,
    height: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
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
    paddingHorizontal: 8,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionChip: {
    minHeight: TouchTarget.min,
    paddingHorizontal: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  manualBtn: {
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
});
