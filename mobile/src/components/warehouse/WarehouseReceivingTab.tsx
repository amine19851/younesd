import React from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { FefoDatePicker } from '@/components/FefoDatePicker';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import type { MobilePurchaseOrderCache } from '@/db';
import { useAppPalette } from '@/hooks/useAppPalette';
import { AppButton, AppCard, AppIcon, AppInput, AppText, SegmentedControl, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';
import type { WarehouseReceivingLineInput } from '@/utils/warehouseOps';

interface WarehouseReceivingTabProps {
  purchaseOrders: MobilePurchaseOrderCache[];
  selectedPoId: string | null;
  onSelectPoId: (id: string | null) => void;
  isLoadingPos: boolean;
  onRefreshPos: () => void;
  receivingLocation: 'shop' | 'warehouse';
  onChangeLocation: (loc: 'shop' | 'warehouse') => void;
  recvBarcodeInput: string;
  onChangeRecvBarcode: (v: string) => void;
  recvQtyInput: string;
  onChangeRecvQty: (v: string) => void;
  recvBatchInput: string;
  onChangeRecvBatch: (v: string) => void;
  recvExpiryInput: string;
  onChangeRecvExpiry: (v: string) => void;
  recvNotesInput: string;
  onChangeRecvNotes: (v: string) => void;
  receivingLines: WarehouseReceivingLineInput[];
  onOpenCamera: () => void;
  onAddLine: () => void;
  onAdjustLineQty: (index: number, delta: number) => void;
  onRemoveLine: (index: number) => void;
  onSubmitReceiving: () => void;
}

export function WarehouseReceivingTab({
  purchaseOrders,
  selectedPoId,
  onSelectPoId,
  isLoadingPos,
  onRefreshPos,
  receivingLocation,
  onChangeLocation,
  recvBarcodeInput,
  onChangeRecvBarcode,
  recvQtyInput,
  onChangeRecvQty,
  recvBatchInput,
  onChangeRecvBatch,
  recvExpiryInput,
  onChangeRecvExpiry,
  recvNotesInput,
  onChangeRecvNotes,
  receivingLines,
  onOpenCamera,
  onAddLine,
  onAdjustLineQty,
  onRemoveLine,
  onSubmitReceiving,
}: WarehouseReceivingTabProps) {
  const palette = useAppPalette();
  const selectedPo = purchaseOrders.find(p => p.id === selectedPoId) ?? null;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.flexOne}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isLoadingPos}
            onRefresh={onRefreshPos}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
      >
        {/* PO Selection Card */}
        <AppCard style={styles.cardGap}>
          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppText variant="bodyBold">ربط بأمر شراء (PO) — اختياري</AppText>
            <AppButton
              label="تحديث"
              icon="refresh"
              variant="soft"
              compact
              loading={isLoadingPos}
              onPress={onRefreshPos}
            />
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.poChips, { flexDirection: RTL_ROW }]}
          >
            <Pressable
              onPress={() => onSelectPoId(null)}
              style={[
                styles.poChip,
                {
                  backgroundColor: !selectedPoId ? palette.primarySoftBg : palette.surfaceMuted,
                  borderColor: !selectedPoId ? palette.primary : palette.border,
                },
              ]}
            >
              <AppText
                variant="captionBold"
                style={{ color: !selectedPoId ? palette.primarySoftText : palette.textSecondary }}
              >
                استلام حر (بدون PO)
              </AppText>
            </Pressable>

            {purchaseOrders.map(po => {
              const active = po.id === selectedPoId;
              return (
                <Pressable
                  key={po.id}
                  onPress={() => onSelectPoId(po.id)}
                  style={[
                    styles.poChip,
                    {
                      backgroundColor: active ? palette.primarySoftBg : palette.surfaceMuted,
                      borderColor: active ? palette.primary : palette.border,
                    },
                  ]}
                >
                  <AppText
                    variant="captionBold"
                    style={{ color: active ? palette.primarySoftText : palette.textSecondary }}
                  >
                    {po.supplierName || `طلبية #${po.id}`} ({po.items.length})
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>

          {selectedPo && selectedPo.items.length > 0 ? (
            <View style={styles.poItemsBox}>
              <AppText variant="micro" tone="muted">
                بنود أمر الشراء ({selectedPo.items.length} بنداً — اضغط لملء الباركود):
              </AppText>
              {selectedPo.items.map((it, idx) => (
                <Pressable
                  key={`${it.barcode || it.productId || idx}-${idx}`}
                  onPress={() => {
                    if (it.barcode) onChangeRecvBarcode(it.barcode);
                    triggerHaptic('selection');
                  }}
                  style={[
                    styles.poLineRow,
                    {
                      flexDirection: RTL_ROW,
                      backgroundColor: palette.surfaceMuted,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <AppText variant="captionBold" style={styles.flexOne} numberOfLines={1}>
                    {it.productName || it.barcode || 'صنف'}
                  </AppText>
                  <StatusBadge
                    label={`مطلوب ${it.qty} • مستلم ${it.receivedQty ?? 0}`}
                    tone="sky"
                  />
                </Pressable>
              ))}
            </View>
          ) : null}
        </AppCard>

        {/* Destination & Line Input Card */}
        <AppCard style={styles.cardGap}>
          <AppText variant="bodyBold">وجهة الاستلام</AppText>
          <SegmentedControl
            value={receivingLocation}
            onChange={onChangeLocation}
            options={[
              { value: 'warehouse', label: 'المستودع', icon: 'warehouse' },
              { value: 'shop', label: 'المحل', icon: 'shop' },
            ]}
          />

          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppInput
              label="باركود الصنف أو الكرتون"
              value={recvBarcodeInput}
              onChangeText={onChangeRecvBarcode}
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

          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppInput
              label="الكمية (أو عدد الكراتين)"
              value={recvQtyInput}
              onChangeText={onChangeRecvQty}
              keyboardType="decimal-pad"
              ltr
              mono
              containerStyle={styles.flexOne}
            />
            <AppInput
              label="رقم الدفعة (اختياري)"
              value={recvBatchInput}
              onChangeText={onChangeRecvBatch}
              placeholder="LOT-..."
              ltr
              mono
              containerStyle={styles.flexOne}
            />
          </View>

          <FefoDatePicker value={recvExpiryInput} onChange={onChangeRecvExpiry} />

          <AppButton
            label="إضافة الصنف لقائمة الاستلام"
            icon="add"
            variant="soft"
            fullWidth
            onPress={onAddLine}
          />
        </AppCard>

        {/* Added Lines with Edit & Delete */}
        {receivingLines.length > 0 ? (
          <AppCard variant="elevated" style={styles.cardGap}>
            <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
              <AppText variant="section">الأصناف الجاهزة للاستلام ({receivingLines.length})</AppText>
              <StatusBadge
                label={receivingLocation === 'warehouse' ? 'للمستودع' : 'للمحل'}
                tone="primary"
              />
            </View>

            {receivingLines.map((line, index) => (
              <View
                key={`${line.barcode}-${line.batchNumber || ''}-${index}`}
                style={[
                  styles.addedLineCard,
                  { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                ]}
              >
                <View style={[styles.lineDetails, { alignItems: RTL_ALIGN }]}>
                  <AppText variant="bodyBold" numberOfLines={1}>
                    {line.productName || line.barcode}
                  </AppText>
                  <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                    <AppText variant="mono" tone="muted">
                      {line.barcode}
                    </AppText>
                    {line.batchNumber ? (
                      <StatusBadge label={`دفعة ${line.batchNumber}`} tone="neutral" />
                    ) : null}
                    {line.expiryDate ? (
                      <StatusBadge label={line.expiryDate} tone="amber" />
                    ) : null}
                  </View>
                </View>

                <View style={[styles.lineActionsRow, { flexDirection: RTL_ROW }]}>
                  <View style={[styles.stepperGroup, { flexDirection: RTL_ROW }]}>
                    <Pressable
                      onPress={() => {
                        triggerHaptic('light');
                        onAdjustLineQty(index, 1);
                      }}
                      style={[
                        styles.miniBtn,
                        { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                      ]}
                    >
                      <AppIcon name="add" size={18} color={palette.primary} />
                    </Pressable>
                    <AppText variant="bodyBold" tone="primary" tabularNums style={styles.qtyVal}>
                      {line.baseUnitsQty}
                    </AppText>
                    <Pressable
                      onPress={() => {
                        triggerHaptic('light');
                        onAdjustLineQty(index, -1);
                      }}
                      style={[
                        styles.miniBtn,
                        { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                      ]}
                    >
                      <AppIcon name="remove" size={18} color={palette.text} />
                    </Pressable>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="حذف سطر الاستلام"
                    onPress={() => {
                      triggerHaptic('warning');
                      onRemoveLine(index);
                    }}
                    style={[
                      styles.miniBtn,
                      {
                        backgroundColor: palette.dangerSoftBg,
                        borderColor: palette.dangerSoftBorder,
                      },
                    ]}
                  >
                    <AppIcon name="delete" size={18} color={palette.danger} />
                  </Pressable>
                </View>
              </View>
            ))}

            <AppInput
              label="ملاحظات الاستلام (اختياري)"
              value={recvNotesInput}
              onChangeText={onChangeRecvNotes}
              placeholder="مثال: استلام كامل بدون تلف"
            />

            <AppButton
              label={`حفظ وإرسال مسودة الاستلام (${receivingLines.length} أصناف)`}
              icon="check"
              variant="emerald"
              fullWidth
              onPress={onSubmitReceiving}
            />
          </AppCard>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scroll: {
    padding: Space.md,
    gap: Space.md,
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
  poChips: {
    gap: 8,
    paddingVertical: 2,
  },
  poChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: Radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poItemsBox: {
    gap: 6,
    marginTop: 4,
  },
  poLineRow: {
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addedLineCard: {
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    gap: 8,
  },
  lineDetails: {
    gap: 4,
  },
  metaRow: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  lineActionsRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepperGroup: {
    alignItems: 'center',
    gap: 8,
  },
  miniBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyVal: {
    minWidth: 36,
    textAlign: 'center',
  },
});
