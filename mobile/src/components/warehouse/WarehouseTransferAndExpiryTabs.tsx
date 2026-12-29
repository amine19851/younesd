import React, { useMemo } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import type { MobileExpiringBatchCache } from '@/db';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { CatalogProduct } from '@/store/catalogStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  EmptyState,
  SegmentedControl,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';
import { classifyExpiryUrgency, getTodayLocalYmd } from '@/utils/warehouseOps';

export interface WarehouseTransferCartLine {
  productId?: number | string | null;
  barcode: string;
  productName?: string;
  baseUnitsQty: number;
  batchNumber?: string;
}

interface WarehouseTransferTabProps {
  direction: 'warehouse_to_shop' | 'shop_to_warehouse';
  onChangeDirection: (d: 'warehouse_to_shop' | 'shop_to_warehouse') => void;
  barcodeInput: string;
  onChangeBarcode: (v: string) => void;
  product: CatalogProduct | null;
  qtyInput: string;
  onChangeQty: (v: string) => void;
  batchInput: string;
  onChangeBatch: (v: string) => void;
  notesInput: string;
  onChangeNotes: (v: string) => void;
  transferLines?: WarehouseTransferCartLine[];
  onAddTransferLine?: () => void;
  onAdjustTransferLineQty?: (index: number, delta: number) => void;
  onRemoveTransferLine?: (index: number) => void;
  onOpenCamera: () => void;
  onSubmit: () => void;
}

export function WarehouseTransferTab({
  direction,
  onChangeDirection,
  barcodeInput,
  onChangeBarcode,
  product,
  qtyInput,
  onChangeQty,
  batchInput,
  onChangeBatch,
  notesInput,
  onChangeNotes,
  transferLines = [],
  onAddTransferLine,
  onAdjustTransferLineQty,
  onRemoveTransferLine,
  onOpenCamera,
  onSubmit,
}: WarehouseTransferTabProps) {
  const palette = useAppPalette();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.flexOne}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <AppCard variant="elevated" style={styles.cardGap}>
          <AppText variant="section">اتجاه التحويل الداخلي</AppText>
          <SegmentedControl
            value={direction}
            onChange={onChangeDirection}
            options={[
              { value: 'warehouse_to_shop', label: 'المستودع ← المحل', icon: 'transfer' },
              { value: 'shop_to_warehouse', label: 'المحل ← المستودع', icon: 'warehouse' },
            ]}
          />

          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppInput
              label="باركود الصنف أو الكرتون"
              value={barcodeInput}
              onChangeText={onChangeBarcode}
              placeholder="امسح أو أدخل الباركود"
              ltr
              mono
              containerStyle={styles.flexOne}
            />
            <AppButton
              label="مسح"
              icon="scanner"
              variant="primary"
              onPress={onOpenCamera}
              style={styles.scanAlignBtn}
            />
          </View>

          {product ? (
            <View
              style={[
                styles.selectedBox,
                { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
              ]}
            >
              <AppText variant="bodyBold" tone="primary">
                {product.name}
              </AppText>
              <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                <StatusBadge label={`المستودع: ${product.warehouseStock ?? 0}`} tone="sky" />
                <StatusBadge label={`المحل: ${product.shopStock ?? 0}`} tone="neutral" />
              </View>
            </View>
          ) : null}

          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppInput
              label="الكمية (وحدات البيع)"
              value={qtyInput}
              onChangeText={onChangeQty}
              keyboardType="decimal-pad"
              ltr
              mono
              containerStyle={styles.flexOne}
            />
            <AppInput
              label="رقم الدفعة (اختياري)"
              value={batchInput}
              onChangeText={onChangeBatch}
              placeholder="تلقائي FEFO"
              ltr
              mono
              containerStyle={styles.flexOne}
            />
          </View>

          <AppInput
            label="ملاحظة التحويل (اختياري)"
            value={notesInput}
            onChangeText={onChangeNotes}
            placeholder="تغذية واجهة المحل / سحب للمستودع"
          />

          {onAddTransferLine ? (
            <AppButton
              label="إضافة الصنف إلى سلة التحويل"
              icon="add"
              variant="soft"
              fullWidth
              onPress={onAddTransferLine}
            />
          ) : null}

          {transferLines.length > 0 ? (
            <View style={styles.cartList}>
              <AppText variant="captionBold" tone="primary">
                سلة التحويل ({transferLines.length} أصناف):
              </AppText>
              {transferLines.map((line, index) => (
                <View
                  key={`${line.barcode}-${line.batchNumber || ''}-${index}`}
                  style={[
                    styles.cartRow,
                    {
                      flexDirection: RTL_ROW,
                      backgroundColor: palette.surfaceMuted,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <View style={[styles.flexOne, { alignItems: RTL_ALIGN }]}>
                    <AppText variant="bodyMedium" numberOfLines={1}>
                      {line.productName || line.barcode}
                    </AppText>
                    <AppText variant="mono" tone="muted" numberOfLines={1}>
                      {line.barcode}
                      {line.batchNumber ? ` • ${line.batchNumber}` : ''}
                    </AppText>
                  </View>
                  <View style={[styles.cartControls, { flexDirection: RTL_ROW }]}>
                    {onAdjustTransferLineQty ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="زيادة كمية التحويل"
                          onPress={() => {
                            triggerHaptic('light');
                            onAdjustTransferLineQty(index, 1);
                          }}
                          style={[
                            styles.cartMiniBtn,
                            { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                          ]}
                        >
                          <AppIcon name="add" size={16} color={palette.primary} />
                        </Pressable>
                        <AppText variant="bodyBold" tone="primary" tabularNums style={styles.cartQty}>
                          {line.baseUnitsQty}
                        </AppText>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="إنقاص كمية التحويل"
                          onPress={() => {
                            triggerHaptic('light');
                            onAdjustTransferLineQty(index, -1);
                          }}
                          style={[
                            styles.cartMiniBtn,
                            { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                          ]}
                        >
                          <AppIcon name="remove" size={16} color={palette.text} />
                        </Pressable>
                      </>
                    ) : null}
                    {onRemoveTransferLine ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="حذف صنف من سلة التحويل"
                        onPress={() => {
                          triggerHaptic('warning');
                          onRemoveTransferLine(index);
                        }}
                        style={[
                          styles.cartMiniBtn,
                          {
                            backgroundColor: palette.dangerSoftBg,
                            borderColor: palette.dangerSoftBorder,
                          },
                        ]}
                      >
                        <AppIcon name="delete" size={16} color={palette.danger} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          <AppButton
            label={
              transferLines.length > 0
                ? `إرسال طلبات التحويل (${transferLines.length} أصناف)`
                : 'إرسال طلب التحويل للاعتماد'
            }
            icon="transfer"
            variant="primary"
            fullWidth
            onPress={onSubmit}
          />
        </AppCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const EXPIRY_HORIZONS: Array<{ label: string; days: number }> = [
  { label: 'منتهي', days: 0 },
  { label: '7 أيام', days: 7 },
  { label: '30 يوم', days: 30 },
  { label: '60 يوم', days: 60 },
  { label: '90 يوم', days: 90 },
];

interface WarehouseExpiryTabProps {
  allBatches: MobileExpiringBatchCache[];
  filteredBatches: MobileExpiringBatchCache[];
  horizonDays: number;
  onChangeHorizon: (days: number) => void;
  location: 'all' | 'shop' | 'warehouse';
  onChangeLocation: (loc: 'all' | 'shop' | 'warehouse') => void;
  isLoading: boolean;
  onRefresh: () => void;
  onRequestDamageWriteoff?: (batch: MobileExpiringBatchCache) => void;
}

export function WarehouseExpiryTab({
  allBatches,
  filteredBatches,
  horizonDays,
  onChangeHorizon,
  location,
  onChangeLocation,
  isLoading,
  onRefresh,
  onRequestDamageWriteoff,
}: WarehouseExpiryTabProps) {
  const palette = useAppPalette();
  const todayYmd = useMemo(() => getTodayLocalYmd(), []);

  const kpis = useMemo(() => {
    let expired = 0;
    let urgent = 0;
    let warning = 0;
    for (const b of allBatches) {
      const u = classifyExpiryUrgency(b.expiryDate, todayYmd);
      if (u === 'expired') expired += 1;
      else if (u === 'critical') urgent += 1;
      else if (u === 'soon') warning += 1;
    }
    return { expired, urgent, warning };
  }, [allBatches, todayYmd]);

  return (
    <View style={styles.flexOne}>
      <View style={styles.expiryHeader}>
        <View style={[styles.kpiRow, { flexDirection: RTL_ROW }]}>
          <View style={[styles.kpiBox, { backgroundColor: palette.dangerSoftBg }]}>
            <AppText variant="section" tone="danger" tabularNums align="center">
              {kpis.expired}
            </AppText>
            <AppText variant="micro" style={{ color: palette.dangerSoftText }} align="center">
              منتهي
            </AppText>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: palette.amberSoftBg }]}>
            <AppText variant="section" tone="amber" tabularNums align="center">
              {kpis.urgent}
            </AppText>
            <AppText variant="micro" style={{ color: palette.amberSoftText }} align="center">
              ≤ 7 أيام
            </AppText>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: palette.skySoftBg }]}>
            <AppText variant="section" tone="sky" tabularNums align="center">
              {kpis.warning}
            </AppText>
            <AppText variant="micro" style={{ color: palette.skySoftText }} align="center">
              ≤ 30 يوم
            </AppText>
          </View>
        </View>

        <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
          <SegmentedControl
            value={location}
            onChange={onChangeLocation}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'shop', label: 'المحل' },
              { value: 'warehouse', label: 'المستودع' },
            ]}
            style={styles.flexOne}
          />
          <AppButton
            label="تحديث"
            icon="refresh"
            variant="soft"
            compact
            loading={isLoading}
            onPress={onRefresh}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.horizonRow, { flexDirection: RTL_ROW }]}
        >
          {EXPIRY_HORIZONS.map(h => {
            const active = horizonDays === h.days;
            return (
              <Pressable
                key={h.days}
                onPress={() => {
                  triggerHaptic('selection');
                  onChangeHorizon(h.days);
                }}
                style={[
                  styles.horizonChip,
                  {
                    backgroundColor: active ? palette.primary : palette.surface,
                    borderColor: active ? palette.primary : palette.border,
                  },
                ]}
              >
                <AppText
                  variant="captionBold"
                  style={{ color: active ? '#ffffff' : palette.textSecondary }}
                >
                  {h.label}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={filteredBatches}
        keyExtractor={item => `${item.id}-${item.batchNumber ?? ''}`}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={onRefresh}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
        renderItem={({ item }) => {
          const urgency = classifyExpiryUrgency(item.expiryDate, todayYmd);
          const tone =
            urgency === 'expired'
              ? 'danger'
              : urgency === 'critical'
                ? 'amber'
                : urgency === 'soon'
                  ? 'sky'
                  : 'emerald';
          const statusLabel =
            urgency === 'expired'
              ? 'منتهي الصلاحية'
              : urgency === 'critical'
                ? 'حرج (≤ 7 أيام)'
                : urgency === 'soon'
                  ? 'قريب (≤ 30 يوم)'
                  : 'آمن';
          const qtyUnits = Number((Number(item.quantityCents || 0) / 100).toFixed(2));
          return (
            <AppCard style={styles.batchCard}>
              <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
                <View style={[styles.batchCol, { alignItems: RTL_ALIGN }]}>
                  <AppText variant="bodyBold" numberOfLines={1}>
                    {item.productName || item.barcode || 'دفعة'}
                  </AppText>
                  <AppText variant="mono" tone="muted">
                    {item.batchNumber ? `دفعة ${item.batchNumber} • ` : ''}
                    {item.expiryDate}
                  </AppText>
                </View>
                <StatusBadge label={statusLabel} tone={tone} />
              </View>
              <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                <StatusBadge
                  label={item.location === 'warehouse' ? 'المستودع' : 'المحل'}
                  tone={item.location === 'warehouse' ? 'sky' : 'neutral'}
                />
                <StatusBadge label={`الكمية: ${qtyUnits}`} tone="primary" />
              </View>
              {onRequestDamageWriteoff && qtyUnits > 0 ? (
                <AppButton
                  label="طلب شطب تالف / منتهي"
                  icon="delete"
                  variant="danger"
                  compact
                  onPress={() => onRequestDamageWriteoff(item)}
                />
              ) : null}
            </AppCard>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon="calendar"
            title="لا توجد دفعات ضمن هذا النطاق"
            description="اضغط تحديث لسحب أحدث دفعات الصلاحية من الخادم."
            actionLabel="تحديث رادار الصلاحية"
            onAction={onRefresh}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scroll: {
    padding: Space.md,
    paddingBottom: 36,
  },
  cardGap: {
    gap: Space.sm,
  },
  rowBetween: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scanAlignBtn: {
    marginTop: 22,
    minWidth: 84,
  },
  selectedBox: {
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    gap: 6,
  },
  metaRow: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  expiryHeader: {
    paddingHorizontal: Space.md,
    paddingTop: Space.sm,
    paddingBottom: Space.xs,
    gap: Space.xs + 2,
  },
  kpiRow: {
    gap: 8,
  },
  kpiBox: {
    flex: 1,
    borderRadius: Radii.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  horizonRow: {
    gap: 6,
    paddingVertical: 2,
  },
  horizonChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    padding: Space.md,
    gap: Space.sm,
    paddingBottom: 24,
  },
  batchCard: {
    gap: 8,
  },
  batchCol: {
    flex: 1,
    gap: 2,
  },
  cartList: {
    gap: 8,
  },
  cartRow: {
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cartControls: {
    alignItems: 'center',
    gap: 6,
  },
  cartMiniBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartQty: {
    minWidth: 28,
    textAlign: 'center',
  },
});
