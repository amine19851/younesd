import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { MobileAuthErrorState } from '@/services/mobileAuthGuard';
import type { ActivePosTerminalInfo } from '@/services/syncService';
import type { AuditSessionRecord, ScanInputMode } from '@/store/inventoryStore';
import { AppButton, AppIcon, AppText, BrandMark, StatusBadge } from '@/ui';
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
  livePosTerminals?: ActivePosTerminalInfo[];
  selectedTerminalId?: string | null;
  onSelectTerminal?: (terminalId: string) => void;
  isCheckingPosTerminals?: boolean;
  onRefreshPosTerminals?: () => void;
  scanSoundEnabled?: boolean;
  onToggleScanSound?: () => void;
}

/**
 * Compact 1-Row Smart Scanner Header (Owner-approved Studio Design — UI-PRO-1):
 * Maximizes camera viewfinder height (~72% viewport) by placing status, quick mode switch,
 * audio toggle, sync counter, and a collapsible session/tools drawer trigger in one crisp bar.
 */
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
  livePosTerminals = [],
  selectedTerminalId = null,
  onSelectTerminal,
  isCheckingPosTerminals = false,
  onRefreshPosTerminals,
  scanSoundEnabled = true,
  onToggleScanSound,
}: ScannerTopHeaderProps) {
  const palette = useAppPalette();
  const [toolsExpanded, setToolsExpanded] = useState(false);

  const readyTerminals = livePosTerminals.filter(t => t.ready && !t.modalBlocking);
  const readyTerminal =
    (selectedTerminalId
      ? readyTerminals.find(t => t.terminalId === selectedTerminalId)
      : undefined) ?? readyTerminals[0];
  const blockedTerminal = livePosTerminals.find(t => t.ready && t.modalBlocking);

  const locationSummary = activeSession
    ? activeSession.name
    : freeLocation === 'warehouse'
      ? 'جرد المستودع'
      : 'جرد المحل';

  const liveNeedsAttention = scanMode === 'live' && (!isOnline || !readyTerminal);

  return (
    <View
      style={[
        styles.wrapper,
        { backgroundColor: palette.surface, borderBottomColor: palette.border },
      ]}
    >
      {/* Compact Single Smart Row (~72% Camera Viewport) */}
      <View style={[styles.topRow, { flexDirection: RTL_ROW }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="خيارات جلسة الجرد والموقع"
          onPress={() => {
            triggerHaptic('selection');
            setToolsExpanded(prev => !prev);
          }}
          style={[styles.brandRow, { flexDirection: RTL_ROW }]}
        >
          <BrandMark size={28} />
          <View style={styles.titleCol}>
            <View style={[styles.statusLine, { flexDirection: RTL_ROW }]}>
              <View
                style={[
                  styles.onlineDot,
                  { backgroundColor: isOnline ? palette.emerald : palette.amber },
                ]}
              />
              <AppText variant="captionBold" numberOfLines={1} style={styles.flexShrink}>
                {scanMode === 'live' ? 'كاشير فوري (POS)' : locationSummary}
              </AppText>
            </View>
            <AppText variant="micro" tone="muted" numberOfLines={1}>
              {isOnline ? 'متصل' : 'أوفلاين'} •{' '}
              {scanMode === 'live'
                ? readyTerminal
                  ? `جاهز (${readyTerminal.username || readyTerminal.terminalId})`
                  : 'اضغط لفحص شاشة البيع'
                : scanInputMode === 'prompt_qty'
                  ? 'سؤال كمية'
                  : 'تراكمي +1'}
            </AppText>
          </View>
        </Pressable>

        <View style={[styles.rightActions, { flexDirection: RTL_ROW }]}>
          {/* Quick 1-tap Audit <-> Live POS mode toggle */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              scanMode === 'audit' ? 'التبديل إلى وضع الكاشير الفوري' : 'التبديل إلى وضع الجرد'
            }
            onPress={() => {
              triggerHaptic('selection');
              onChangeScanMode(scanMode === 'audit' ? 'live' : 'audit');
            }}
            style={[
              styles.modePill,
              {
                flexDirection: RTL_ROW,
                backgroundColor:
                  scanMode === 'live' ? palette.skySoftBg : palette.primarySoftBg,
                borderColor:
                  scanMode === 'live' ? palette.skySoftBorder : palette.primarySoftBorder,
              },
            ]}
          >
            <AppIcon
              name={scanMode === 'live' ? 'bolt' : 'inventory'}
              size={14}
              color={scanMode === 'live' ? palette.sky : palette.primary}
            />
            <AppText
              variant="micro"
              style={{
                color: scanMode === 'live' ? palette.skySoftText : palette.primarySoftText,
              }}
            >
              {scanMode === 'live' ? 'كاشير' : 'جرد'}
            </AppText>
          </Pressable>

          {onToggleScanSound ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={scanSoundEnabled ? 'كتم صوت المسح' : 'تفعيل صوت المسح'}
              onPress={() => {
                triggerHaptic('selection');
                onToggleScanSound();
              }}
              style={[
                styles.iconBtn,
                {
                  backgroundColor: scanSoundEnabled ? palette.primarySoftBg : palette.surfaceMuted,
                  borderColor: scanSoundEnabled ? palette.primarySoftBorder : palette.border,
                },
              ]}
            >
              <AppIcon
                name={scanSoundEnabled ? 'volumeOn' : 'volumeOff'}
                size={17}
                color={scanSoundEnabled ? palette.primary : palette.textMuted}
              />
            </Pressable>
          ) : null}

          {pendingCount > 0 ? (
            <AppButton
              label={`↑ ${pendingCount}`}
              variant="primary"
              compact
              loading={isPushing}
              onPress={onSyncNow}
              style={styles.syncPill}
            />
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toolsExpanded ? 'إخفاء أدوات الجلسة' : 'إظهار أدوات الجلسة'}
            onPress={() => {
              triggerHaptic('selection');
              setToolsExpanded(prev => !prev);
            }}
            style={[
              styles.iconBtn,
              {
                backgroundColor: toolsExpanded ? palette.primarySoftBg : palette.surfaceMuted,
                borderColor: toolsExpanded ? palette.primary : palette.border,
              },
            ]}
          >
            <AppIcon
              name="tune"
              size={17}
              color={toolsExpanded ? palette.primary : palette.textSecondary}
            />
          </Pressable>
        </View>
      </View>

      {/* Auth Warning Banner (shown only on auth failure) */}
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

      {/* Collapsible Tools Drawer (hidden by default for 72% camera viewport; opens on tap or Live warning) */}
      {toolsExpanded || liveNeedsAttention ? (
        scanMode === 'audit' ? (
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
                    color:
                      freeLocation === 'warehouse' ? palette.skySoftText : palette.textSecondary,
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
        ) : (
          <View style={styles.liveWrap}>
            <Pressable
              onPress={() => {
                triggerHaptic('selection');
                onRefreshPosTerminals?.();
              }}
              style={[
                styles.posLiveBar,
                {
                  flexDirection: RTL_ROW,
                  backgroundColor: readyTerminal
                    ? palette.emeraldSoftBg
                    : blockedTerminal || !isOnline
                      ? palette.amberSoftBg
                      : palette.dangerSoftBg,
                  borderColor: readyTerminal
                    ? palette.emeraldSoftBorder
                    : blockedTerminal || !isOnline
                      ? palette.amberSoftBorder
                      : palette.dangerSoftBorder,
                },
              ]}
            >
              <AppIcon
                name={readyTerminal ? 'check' : 'warning'}
                size={16}
                color={
                  readyTerminal
                    ? palette.emerald
                    : blockedTerminal || !isOnline
                      ? palette.amber
                      : palette.danger
                }
              />
              <AppText
                variant="captionBold"
                style={{
                  flex: 1,
                  color: readyTerminal
                    ? palette.emeraldSoftText
                    : blockedTerminal || !isOnline
                      ? palette.amberSoftText
                      : palette.dangerSoftText,
                }}
                numberOfLines={1}
              >
                {isCheckingPosTerminals
                  ? 'جاري فحص جاهزية شاشة الكاشير على الحاسوب...'
                  : !isOnline
                    ? 'وضع الكاشير الفوري يتطلب اتصال Wi-Fi بالمحل'
                    : readyTerminal
                      ? `شاشة الكاشير جاهزة (${readyTerminal.username || readyTerminal.terminalId})`
                      : blockedTerminal
                        ? 'شاشة البيع منشغلة بنافذة دفع — أغلقها لاستقبال المسح'
                        : 'افتح شاشة البيع (POS) على الحاسوب أولاً'}
              </AppText>
              <AppIcon
                name="refresh"
                size={15}
                color={
                  readyTerminal
                    ? palette.emeraldSoftText
                    : blockedTerminal || !isOnline
                      ? palette.amberSoftText
                      : palette.dangerSoftText
                }
              />
            </Pressable>

            {livePosTerminals.length > 1 && onSelectTerminal ? (
              <View style={[styles.terminalRow, { flexDirection: RTL_ROW }]}>
                {livePosTerminals.map(term => {
                  const isSelected =
                    (readyTerminal?.terminalId ?? selectedTerminalId) === term.terminalId;
                  return (
                    <Pressable
                      key={term.terminalId}
                      onPress={() => {
                        triggerHaptic('selection');
                        onSelectTerminal(term.terminalId);
                      }}
                      style={[
                        styles.terminalChip,
                        {
                          backgroundColor: isSelected ? palette.primarySoftBg : palette.surfaceMuted,
                          borderColor: isSelected ? palette.primary : palette.border,
                        },
                      ]}
                    >
                      <StatusBadge
                        label={term.username || term.terminalId}
                        tone={isSelected ? 'primary' : 'neutral'}
                      />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: Space.sm,
    paddingVertical: Space.xs,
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
    minWidth: 0,
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
  },
  statusLine: {
    alignItems: 'center',
    gap: 5,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  flexShrink: {
    flexShrink: 1,
  },
  rightActions: {
    alignItems: 'center',
    gap: 5,
  },
  modePill: {
    minHeight: 36,
    paddingHorizontal: 9,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncPill: {
    minHeight: 38,
    paddingHorizontal: 10,
  },
  liveWrap: {
    gap: 6,
  },
  terminalRow: {
    flexWrap: 'wrap',
    gap: 6,
  },
  terminalChip: {
    borderRadius: Radii.pill,
    borderWidth: 1,
    padding: 2,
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
  posLiveBar: {
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
});
