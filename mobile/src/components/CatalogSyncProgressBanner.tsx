import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Radii, Space } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useCatalogStore } from '@/store/catalogStore';
import { useSettingsStore } from '@/store/settingsStore';
import { showMobileToast } from '@/store/outboxUiStore';
import { AppButton, AppCard, AppIcon, AppText, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';

/**
 * World-class live RTL catalog sync progress banner (Shopify POS / Square Retail style):
 * - Displays exact synced/total product count, percentage bar, and speed (items/sec).
 * - Offers instant Pause/Cancel via AbortController during active fetches.
 * - Offers 1-tap Resume from SQLite checkpoint if Wi-Fi dropped or sync was paused.
 */
export function CatalogSyncProgressBanner() {
  const palette = useAppPalette();
  const isLoading = useCatalogStore(s => s.isLoading);
  const syncProgress = useCatalogStore(s => s.syncProgress);
  const hasResumableCheckpoint = useCatalogStore(s => s.hasResumableCheckpoint);
  const cancelCatalogSync = useCatalogStore(s => s.cancelCatalogSync);
  const pullCatalog = useCatalogStore(s => s.pullCatalog);

  const serverUrl = useSettingsStore(s => s.serverUrl);
  const apiToken = useSettingsStore(s => s.apiToken);
  const deviceId = useSettingsStore(s => s.deviceId);
  const ensureUniqueDeviceId = useSettingsStore(s => s.ensureUniqueDeviceId);

  const isPausedOrResumable =
    !isLoading && (syncProgress?.phase === 'paused' || hasResumableCheckpoint);
  const isVisible = isLoading || isPausedOrResumable;

  if (!isVisible) return null;

  const syncedItems = syncProgress?.syncedItems ?? 0;
  const totalItems = syncProgress?.totalItems ?? null;
  const percent = syncProgress?.percent ?? null;
  const speed = syncProgress?.itemsPerSec ?? 0;
  const isFinalizing = syncProgress?.phase === 'finalizing';

  const title = isFinalizing
    ? 'جاري فهرسة الكتالوج وتثبيت البحث السريع...'
    : isLoading
      ? syncProgress?.resumedFromCheckpoint
        ? 'جاري استئناف مزامنة الكتالوج...'
        : syncProgress?.mode === 'delta'
          ? 'جاري التحديث السريع للكتالوج...'
          : 'جاري مزامنة الكتالوج أوفلاين...'
      : 'مزامنة الكتالوج متوقفة مؤقتاً';

  const subtitleParts: string[] = [];
  if (totalItems && totalItems > 0) {
    subtitleParts.push(`${syncedItems.toLocaleString('en-US')} / ${totalItems.toLocaleString('en-US')} صنف`);
  } else if (syncedItems > 0) {
    subtitleParts.push(`${syncedItems.toLocaleString('en-US')} صنف`);
  }
  if (percent !== null) {
    subtitleParts.push(`${percent}%`);
  }
  if (isLoading && speed > 0) {
    subtitleParts.push(`${speed} صنف/ث`);
  }

  const handleResume = async () => {
    if (!serverUrl || !apiToken) {
      showMobileToast({ message: 'يرجى ربط الهاتف بالخادم أولاً.', tone: 'warning' });
      return;
    }
    const res = await pullCatalog(serverUrl, apiToken, deviceId || ensureUniqueDeviceId(), {
      fullSync: true,
    });
    if (res.success) {
      triggerHaptic('success');
      showMobileToast({
        message: `تم استكمال مزامنة الكتالوج (${res.count} صنف) بنجاح`,
        tone: 'success',
      });
    } else if (!res.cancelled) {
      triggerHaptic('error');
      showMobileToast({ message: res.error || 'تعذر استئناف المزامنة حالياً', tone: 'danger' });
    }
  };

  const barPercent =
    percent !== null ? Math.max(4, Math.min(100, percent)) : isFinalizing ? 96 : isLoading ? 35 : 0;

  return (
    <AppCard
      variant="elevated"
      style={[
        styles.card,
        {
          borderColor: isPausedOrResumable ? palette.amberSoftBorder : palette.primarySoftBorder,
          backgroundColor: isPausedOrResumable ? palette.amberSoftBg : palette.surfaceElevated,
        },
      ]}
    >
      <View style={[styles.headerRow, { flexDirection: RTL_ROW }]}>
        <AppIcon
          name={isPausedOrResumable ? 'warning' : 'sync'}
          size={18}
          color={isPausedOrResumable ? palette.amber : palette.primary}
        />
        <View style={[styles.titleWrap, { alignItems: RTL_ALIGN }]}>
          <AppText variant="captionBold" numberOfLines={1}>
            {title}
          </AppText>
          {subtitleParts.length > 0 ? (
            <AppText variant="micro" tone="muted" tabularNums numberOfLines={1}>
              {subtitleParts.join(' • ')}
            </AppText>
          ) : null}
        </View>
        {percent !== null ? (
          <StatusBadge
            label={`${percent}%`}
            tone={isPausedOrResumable ? 'amber' : 'primary'}
          />
        ) : null}
      </View>

      <View style={[styles.track, { backgroundColor: palette.surfaceMuted }]}>
        <View
          style={[
            styles.fill,
            {
              width: `${barPercent}%`,
              backgroundColor: isPausedOrResumable ? palette.amber : palette.primary,
            },
          ]}
        />
      </View>

      <View style={[styles.actionRow, { flexDirection: RTL_ROW }]}>
        {isLoading && syncProgress?.canCancel ? (
          <AppButton
            label="إيقاف مؤقت"
            icon="close"
            variant="soft"
            compact
            onPress={() => {
              cancelCatalogSync();
              triggerHaptic('warning');
            }}
          />
        ) : isPausedOrResumable ? (
          <AppButton
            label="استئناف من نقطة التوقف"
            icon="refresh"
            variant="primary"
            compact
            fullWidth
            onPress={() => void handleResume()}
          />
        ) : null}
      </View>
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: Space.sm + 2,
    gap: 8,
    borderWidth: 1,
  },
  headerRow: {
    alignItems: 'center',
    gap: 8,
  },
  titleWrap: {
    flex: 1,
    gap: 2,
  },
  track: {
    height: 7,
    borderRadius: Radii.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: Radii.pill,
  },
  actionRow: {
    justifyContent: 'flex-end',
    gap: 8,
  },
});
