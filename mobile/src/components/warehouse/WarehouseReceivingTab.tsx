import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { FefoDatePicker } from '@/components/FefoDatePicker';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import type { MobilePurchaseOrderCache } from '@/db';
import { useAppPalette } from '@/hooks/useAppPalette';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  BottomSheet,
  SegmentedControl,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { parseManualQuantity } from '@/utils/money';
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
  onUpdateLine?: (
    index: number,
    patch: Partial<Pick<WarehouseReceivingLineInput, 'baseUnitsQty' | 'batchNumber' | 'expiryDate'>>
  ) => void;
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
  onUpdateLine,
  onRemoveLine,
  onSubmitReceiving,
}: WarehouseReceivingTabProps) {
  const palette = useAppPalette();
  const selectedPo = purchaseOrders.find(p => p.id === selectedPoId) ?? null;

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editQtyText, setEditQtyText] = useState('');
  const [editBatchText, setEditBatchText] = useState('');
  const [editExpiryText, setEditExpiryText] = useState('');

  const scannedQtyByBarcode = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of receivingLines) {
      map.set(line.barcode, Number(((map.get(line.barcode) ?? 0) + line.baseUnitsQty).toFixed(3)));
    }
    return map;
  }, [receivingLines]);

  const overReceivedLines = useMemo(() => {
    if (!selectedPo) return [];
    const list: string[] = [];
    for (const it of selectedPo.items) {
      if (!it.barcode) continue;
      const scannedNow = scannedQtyByBarcode.get(it.barcode) ?? 0;
      const totalAfter = Number(((it.receivedQty ?? 0) + scannedNow).toFixed(3));
      if (scannedNow > 0 && totalAfter > it.qty + 1e-6) {
        list.push(`${it.productName || it.barcode} (${totalAfter}/${it.qty})`);
      }
    }
    return list;
  }, [scannedQtyByBarcode, selectedPo]);

  const openLineEditor = (index: number) => {
    const target = receivingLines[index];
    if (!target) return;
    setEditingIndex(index);
    setEditQtyText(String(target.baseUnitsQty));
    setEditBatchText(target.batchNumber ?? '');
    setEditExpiryText(target.expiryDate ?? '');
  };

  const commitLineEditor = () => {
    if (editingIndex === null || !onUpdateLine) {
      setEditingIndex(null);
      return;
    }
    const parsed = parseManualQuantity(editQtyText, 0);
    if (!parsed || parsed <= 0) return;
    onUpdateLine(editingIndex, {
      baseUnitsQty: parsed,
      batchNumber: editBatchText.trim() || undefined,
      expiryDate: editExpiryText.trim() || undefined,
    });
    triggerHaptic('success');
    setEditingIndex(null);
  };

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
              {overReceivedLines.length > 0 ? (
                <AppCard variant="danger" style={styles.overRecvCard}>
                  <AppText variant="captionBold" style={{ color: palette.dangerSoftText }}>
                    تنبيه تجاوز كمية أمر الشراء: {overReceivedLines.join(' • ')}
                  </AppText>
                </AppCard>
              ) : null}
              {selectedPo.items.map((it, idx) => {
                const scannedNow = it.barcode ? (scannedQtyByBarcode.get(it.barcode) ?? 0) : 0;
                const totalAfter = Number(((it.receivedQty ?? 0) + scannedNow).toFixed(3));
                const tone =
                  totalAfter > it.qty + 1e-6
                    ? 'danger'
                    : Math.abs(totalAfter - it.qty) <= 1e-6
                      ? 'emerald'
                      : totalAfter > 0
                        ? 'amber'
                        : 'sky';
                return (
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
                        borderColor:
                          tone === 'danger'
                            ? palette.dangerSoftBorder
                            : tone === 'emerald'
                              ? palette.emeraldSoftBorder
                              : palette.border,
                      },
                    ]}
                  >
                    <AppText variant="captionBold" style={styles.flexOne} numberOfLines={1}>
                      {it.productName || it.barcode || 'صنف'}
                    </AppText>
                    <StatusBadge
                      label={
                        scannedNow > 0
                          ? `الآن ${totalAfter} / ${it.qty}`
                          : `مطلوب ${it.qty} • مستلم ${it.receivedQty ?? 0}`
                      }
                      tone={tone}
                    />
                  </Pressable>
                );
              })}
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

                  <View style={[styles.stepperGroup, { flexDirection: RTL_ROW }]}>
                    {onUpdateLine ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="تعديل الكمية والدفعة والصلاحية"
                        onPress={() => {
                          triggerHaptic('selection');
                          openLineEditor(index);
                        }}
                        style={[
                          styles.miniBtn,
                          {
                            backgroundColor: palette.primarySoftBg,
                            borderColor: palette.primarySoftBorder,
                          },
                        ]}
                      >
                        <AppIcon name="edit" size={17} color={palette.primary} />
                      </Pressable>
                    ) : null}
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

      <BottomSheet
        visible={editingIndex !== null}
        onClose={() => setEditingIndex(null)}
        title="تعديل سطر الاستلام"
        subtitle={
          editingIndex !== null
            ? receivingLines[editingIndex]?.productName || receivingLines[editingIndex]?.barcode
            : undefined
        }
        footer={
          <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
            <AppButton
              label="إلغاء"
              variant="secondary"
              onPress={() => setEditingIndex(null)}
              style={styles.flexOne}
            />
            <AppButton
              label="حفظ التعديل"
              icon="check"
              variant="primary"
              onPress={commitLineEditor}
              style={styles.flexOne}
            />
          </View>
        }
      >
        <View style={[styles.rowBetween, { flexDirection: RTL_ROW }]}>
          <AppInput
            label="الكمية (وحدات)"
            value={editQtyText}
            onChangeText={setEditQtyText}
            keyboardType="decimal-pad"
            ltr
            mono
            containerStyle={styles.flexOne}
          />
          <AppInput
            label="رقم الدفعة"
            value={editBatchText}
            onChangeText={setEditBatchText}
            placeholder="اختياري"
            ltr
            mono
            containerStyle={styles.flexOne}
          />
        </View>
        <FefoDatePicker value={editExpiryText} onChange={setEditExpiryText} />
      </BottomSheet>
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
  overRecvCard: {
    padding: 10,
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
