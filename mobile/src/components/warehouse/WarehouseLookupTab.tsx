import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { CatalogProduct } from '@/store/catalogStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  EmptyState,
  SkeletonBlock,
  StatusBadge,
} from '@/ui';
import { formatDzdCents } from '@/utils/money';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';

interface WarehouseLookupTabProps {
  query: string;
  onChangeQuery: (val: string) => void;
  results: CatalogProduct[];
  isSearching?: boolean;
  selectedProduct: CatalogProduct | null;
  unknownScannedCode: string | null;
  showStock: boolean;
  currency: string;
  onOpenCamera: () => void;
  onSelectProduct: (p: CatalogProduct) => void;
  onOpenEditRequest: () => void;
  onCaptureProductPhoto?: () => void;
  isUploadingPhoto?: boolean;
  onRecordUnknownAsGhost: (barcode: string) => void;
}

export function WarehouseLookupTab({
  query,
  onChangeQuery,
  results,
  isSearching = false,
  selectedProduct,
  unknownScannedCode,
  showStock,
  currency,
  onOpenCamera,
  onSelectProduct,
  onOpenEditRequest,
  onCaptureProductPhoto,
  isUploadingPhoto = false,
  onRecordUnknownAsGhost,
}: WarehouseLookupTabProps) {
  const palette = useAppPalette();

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={[styles.searchRow, { flexDirection: RTL_ROW }]}>
        <AppInput
          value={query}
          onChangeText={onChangeQuery}
          icon="search"
          clearable
          placeholder="ابحث باسم الصنف أو الباركود..."
          containerStyle={styles.flexOne}
        />
        <AppButton
          label="مسح"
          icon="scanner"
          variant="primary"
          onPress={onOpenCamera}
          style={styles.scanBtn}
        />
      </View>

      {unknownScannedCode ? (
        <AppCard variant="amber" style={styles.cardGap}>
          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppIcon name="warning" size={20} color={palette.amber} />
            <AppText variant="bodyBold" style={{ flex: 1, color: palette.amberSoftText }}>
              الباركود ({unknownScannedCode}) غير مسجل في الكتالوج
            </AppText>
          </View>
          <AppButton
            label="تسجيله كصنف غير معرّف للمكتب"
            icon="addBox"
            variant="primary"
            compact
            fullWidth
            onPress={() => onRecordUnknownAsGhost(unknownScannedCode)}
          />
        </AppCard>
      ) : null}

      {selectedProduct ? (
        <AppCard variant="elevated" style={styles.productCard}>
          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <View style={[styles.detailsCol, { alignItems: RTL_ALIGN }]}>
              <AppText variant="section">{selectedProduct.name}</AppText>
              <AppText variant="mono" tone="muted">
                {selectedProduct.barcode}
              </AppText>
            </View>
            {selectedProduct.category ? (
              <StatusBadge label={selectedProduct.category} tone="primary" />
            ) : null}
          </View>

          <View style={[styles.priceRow, { flexDirection: RTL_ROW }]}>
            <View style={[styles.metricTile, { backgroundColor: palette.emeraldSoftBg }]}>
              <AppText variant="micro" style={{ color: palette.emeraldSoftText }} align="center">
                سعر البيع
              </AppText>
              <AppText variant="title" tone="emerald" tabularNums align="center">
                {formatDzdCents(selectedProduct.sellPriceCents, currency)}
              </AppText>
            </View>
            {typeof selectedProduct.wholesalePriceCents === 'number' &&
            selectedProduct.wholesalePriceCents > 0 ? (
              <View style={[styles.metricTile, { backgroundColor: palette.primarySoftBg }]}>
                <AppText variant="micro" style={{ color: palette.primarySoftText }} align="center">
                  سعر الجملة
                </AppText>
                <AppText variant="section" tone="primary" tabularNums align="center">
                  {formatDzdCents(selectedProduct.wholesalePriceCents, currency)}
                </AppText>
              </View>
            ) : null}
          </View>

          {showStock ? (
            <View style={[styles.priceRow, { flexDirection: RTL_ROW }]}>
              <View style={[styles.metricTile, { backgroundColor: palette.surfaceMuted }]}>
                <AppText variant="micro" tone="muted" align="center">
                  رصيد المحل
                </AppText>
                <AppText variant="section" tabularNums align="center">
                  {selectedProduct.shopStock ?? 0}
                </AppText>
              </View>
              <View style={[styles.metricTile, { backgroundColor: palette.skySoftBg }]}>
                <AppText variant="micro" style={{ color: palette.skySoftText }} align="center">
                  رصيد المستودع
                </AppText>
                <AppText variant="section" tone="sky" tabularNums align="center">
                  {selectedProduct.warehouseStock ?? 0}
                </AppText>
              </View>
            </View>
          ) : null}

          {selectedProduct.expirySummary?.activeBatchCount ? (
            <StatusBadge
              label={`أقرب صلاحية: ${selectedProduct.expirySummary.nearestExpiry || '—'} (${selectedProduct.expirySummary.activeBatchCount} دفعة)`}
              tone="amber"
              icon="calendar"
            />
          ) : null}

          {Array.isArray(selectedProduct.packTiers) && selectedProduct.packTiers.length > 0 ? (
            <AppText variant="caption" tone="secondary">
              العبوات:{' '}
              {selectedProduct.packTiers
                .map(t => `${t.label || 'عبوة'} ×${t.units} (${t.barcode})`)
                .join(' • ')}
            </AppText>
          ) : null}

          <AppButton
            label="اقتراح تعديل السعر أو إضافة باركود بديل"
            icon="edit"
            variant="soft"
            fullWidth
            onPress={onOpenEditRequest}
          />
          {onCaptureProductPhoto ? (
            <AppButton
              label="تصوير وتحديث صورة المنتج"
              icon="camera"
              variant="secondary"
              loading={isUploadingPhoto}
              fullWidth
              onPress={onCaptureProductPhoto}
            />
          ) : null}
        </AppCard>
      ) : null}

      {isSearching ? (
        <View style={styles.resultsWrap}>
          <SkeletonBlock height={56} radius={Radii.md} />
          <SkeletonBlock height={56} radius={Radii.md} />
          <SkeletonBlock height={56} radius={Radii.md} />
        </View>
      ) : results.length > 0 ? (
        <View style={styles.resultsWrap}>
          <AppText variant="captionBold" tone="muted">
            نتائج البحث ({results.length})
          </AppText>
          {results.map((prod, idx) => (
            <Pressable
              key={String(prod.id ?? prod.barcode ?? idx)}
              onPress={() => onSelectProduct(prod)}
              style={[
                styles.resultRow,
                {
                  flexDirection: RTL_ROW,
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                },
              ]}
            >
              <View style={[styles.detailsCol, { alignItems: RTL_ALIGN }]}>
                <AppText variant="bodyMedium" numberOfLines={1}>
                  {prod.name}
                </AppText>
                <AppText variant="mono" tone="muted" numberOfLines={1}>
                  {prod.barcode}
                </AppText>
              </View>
              <StatusBadge label={formatDzdCents(prod.sellPriceCents, currency)} tone="emerald" />
            </Pressable>
          ))}
        </View>
      ) : query.trim().length > 0 && !selectedProduct && !unknownScannedCode ? (
        <EmptyState
          icon="search"
          title="لا توجد نتائج مطابقة"
          description={`لم يُعثر على أي صنف يطابق "${query.trim()}" في الكتالوج المحلي.`}
          actionLabel="مسح بالكاميرا"
          onAction={onOpenCamera}
        />
      ) : !selectedProduct && !unknownScannedCode ? (
        <EmptyState
          icon="search"
          title="فحص الأسعار والأرصدة الفوري"
          description="امسح أي منتج بالكاميرا أو ابحث باسمه لعرض السعر والأرصدة واقتراح تعديلات الأسعار."
          actionLabel="فتح ماسح الفحص"
          onAction={onOpenCamera}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: Space.md,
    gap: Space.md,
    paddingBottom: 32,
  },
  searchRow: {
    alignItems: 'center',
    gap: Space.xs,
  },
  flexOne: {
    flex: 1,
  },
  scanBtn: {
    minWidth: 88,
  },
  cardGap: {
    gap: Space.sm,
  },
  productCard: {
    gap: Space.sm + 2,
  },
  rowBetween: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  detailsCol: {
    flex: 1,
    gap: 2,
  },
  priceRow: {
    gap: 8,
  },
  metricTile: {
    flex: 1,
    borderRadius: Radii.md,
    paddingVertical: 10,
    paddingHorizontal: 8,
    gap: 2,
  },
  resultsWrap: {
    gap: 8,
  },
  resultRow: {
    minHeight: TouchTarget.comfortable + 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
