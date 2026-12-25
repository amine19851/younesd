import React from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { CatalogProduct } from '@/store/catalogStore';
import type { AuditSessionRecord } from '@/store/inventoryStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  BottomSheet,
  SegmentedControl,
  SkeletonBlock,
  StatusBadge,
} from '@/ui';
import { formatDzdCents } from '@/utils/money';
import { RTL_ROW } from '@/utils/rtl';

export interface PromptTargetState {
  barcode: string;
  canonicalBarcode: string;
  name: string;
  price?: string;
  initialQty: string;
  packUnits?: number;
  rawBarcode?: string;
  unitResolved?: boolean;
  packLabel?: string;
  expectedStock?: number | null;
  isUnknown?: boolean;
}

interface ManualSearchSheetProps {
  visible: boolean;
  onClose: () => void;
  scanMode: 'audit' | 'live';
  manualBarcode: string;
  onChangeManualBarcode: (val: string) => void;
  manualQty: string;
  onChangeManualQty: (val: string) => void;
  searchResults: CatalogProduct[];
  isSearching?: boolean;
  currency: string;
  onPickCatalogProduct: (prod: CatalogProduct) => void;
  onSubmit: () => void;
}

export function ManualSearchSheet({
  visible,
  onClose,
  scanMode,
  manualBarcode,
  onChangeManualBarcode,
  manualQty,
  onChangeManualQty,
  searchResults,
  isSearching = false,
  currency,
  onPickCatalogProduct,
  onSubmit,
}: ManualSearchSheetProps) {
  const palette = useAppPalette();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="بحث وإدخال يدوي"
      subtitle="ابحث باسم الصنف من الكتالوج المحلي أو أدخل الباركود مباشرة"
      footer={
        <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
          <AppButton label="إلغاء" variant="secondary" onPress={onClose} style={styles.flexOne} />
          <AppButton
            label={scanMode === 'live' ? 'إرسال للكاشير' : 'تسجيل الصنف'}
            icon="check"
            variant="primary"
            onPress={onSubmit}
            style={styles.flexTwo}
          />
        </View>
      }
    >
      <AppInput
        label="الباركود أو اسم المنتج"
        icon="search"
        clearable
        value={manualBarcode}
        onChangeText={onChangeManualBarcode}
        placeholder="مثال: 613000123456 أو حليب..."
        autoFocus
      />

      {isSearching ? (
        <View style={styles.resultsList}>
          <SkeletonBlock height={48} radius={Radii.md} />
          <SkeletonBlock height={48} radius={Radii.md} />
        </View>
      ) : searchResults.length > 0 ? (
        <View style={styles.resultsList}>
          {searchResults.map((prod, idx) => (
            <Pressable
              key={String(prod.id ?? prod.barcode ?? idx)}
              onPress={() => onPickCatalogProduct(prod)}
              style={[
                styles.resultRow,
                {
                  flexDirection: RTL_ROW,
                  backgroundColor: palette.surfaceMuted,
                  borderColor: palette.border,
                },
              ]}
            >
              <View style={styles.flexOne}>
                <AppText variant="bodyMedium" numberOfLines={1}>
                  {prod.name}
                </AppText>
                <AppText variant="mono" tone="muted" numberOfLines={1}>
                  {prod.barcode}
                </AppText>
              </View>
              {typeof prod.sellPriceCents === 'number' ? (
                <StatusBadge label={formatDzdCents(prod.sellPriceCents, currency)} tone="emerald" />
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : manualBarcode.trim().length >= 2 ? (
        <AppText variant="caption" tone="muted">
          لا توجد نتائج مطابقة في الكتالوج — يمكنك تسجيل الباركود مباشرة.
        </AppText>
      ) : null}

      {scanMode === 'audit' ? (
        <AppInput
          label="الكمية (أو عدد الكراتين عند مسح باركود عبوة)"
          value={manualQty}
          onChangeText={onChangeManualQty}
          keyboardType="decimal-pad"
          ltr
          mono
          placeholder="1"
        />
      ) : null}
    </BottomSheet>
  );
}

interface AuditSessionSheetProps {
  visible: boolean;
  onClose: () => void;
  openSessions: AuditSessionRecord[];
  activeSessionId: string | null;
  allowExpectedStock: boolean;
  onSelectSession: (id: string | null) => void;
  newSessionName: string;
  onChangeNewSessionName: (val: string) => void;
  newSessionZone: string;
  onChangeNewSessionZone: (val: string) => void;
  newSessionLocation: 'shop' | 'warehouse';
  onChangeNewSessionLocation: (loc: 'shop' | 'warehouse') => void;
  newSessionMode: 'blind' | 'assisted';
  onChangeNewSessionMode: (mode: 'blind' | 'assisted') => void;
  onCreateSession: () => void;
}

export function AuditSessionSheet({
  visible,
  onClose,
  openSessions,
  activeSessionId,
  allowExpectedStock,
  onSelectSession,
  newSessionName,
  onChangeNewSessionName,
  newSessionZone,
  onChangeNewSessionZone,
  newSessionLocation,
  onChangeNewSessionLocation,
  newSessionMode,
  onChangeNewSessionMode,
  onCreateSession,
}: AuditSessionSheetProps) {
  const palette = useAppPalette();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="جلسات الجرد الميداني"
      subtitle="اختر جلسة مفتوحة أو أنشئ جلسة جديدة للمحل أو المستودع"
    >
      <Pressable
        onPress={() => {
          onSelectSession(null);
          onClose();
        }}
        style={[
          styles.sessionRow,
          {
            flexDirection: RTL_ROW,
            backgroundColor: !activeSessionId ? palette.primarySoftBg : palette.surfaceMuted,
            borderColor: !activeSessionId ? palette.primary : palette.border,
          },
        ]}
      >
        <AppIcon
          name="scanner"
          size={18}
          color={!activeSessionId ? palette.primary : palette.textSecondary}
        />
        <View style={styles.flexOne}>
          <AppText variant="bodyBold">جرد حر (بدون جلسة محددة)</AppText>
          <AppText variant="caption" tone="muted">
            يمكنك تبديل الموقع بين المحل والمستودع بحرية
          </AppText>
        </View>
        {!activeSessionId ? <StatusBadge label="نشط" tone="primary" /> : null}
      </Pressable>

      {openSessions.length > 0 ? (
        <View style={styles.sectionBlock}>
          <AppText variant="captionBold" tone="muted">
            الجلسات المفتوحة ({openSessions.length})
          </AppText>
          {openSessions.map(sess => {
            const active = sess.id === activeSessionId;
            return (
              <Pressable
                key={sess.id}
                onPress={() => {
                  onSelectSession(sess.id);
                  onClose();
                }}
                style={[
                  styles.sessionRow,
                  {
                    flexDirection: RTL_ROW,
                    backgroundColor: active ? palette.primarySoftBg : palette.surfaceMuted,
                    borderColor: active ? palette.primary : palette.border,
                  },
                ]}
              >
                <AppIcon
                  name={sess.location === 'warehouse' ? 'warehouse' : 'shop'}
                  size={18}
                  color={active ? palette.primary : palette.textSecondary}
                />
                <View style={styles.flexOne}>
                  <AppText variant="bodyBold" numberOfLines={1}>
                    {sess.name}
                  </AppText>
                  <AppText variant="caption" tone="muted" numberOfLines={1}>
                    {sess.location === 'warehouse' ? 'المستودع' : 'المحل'}
                    {sess.zone ? ` • ${sess.zone}` : ''}
                    {sess.countMode === 'assisted' ? ' • جرد مساعد' : ' • جرد أعمى'}
                  </AppText>
                </View>
                {active ? <StatusBadge label="نشط" tone="primary" /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <AppCard variant="muted" style={styles.newSessionCard}>
        <AppText variant="bodyBold">إنشاء جلسة جرد جديدة</AppText>
        <AppInput
          label="اسم الجلسة"
          value={newSessionName}
          onChangeText={onChangeNewSessionName}
          placeholder="مثال: جرد رواق المشروبات"
        />
        <AppInput
          label="المنطقة / الرف (اختياري)"
          value={newSessionZone}
          onChangeText={onChangeNewSessionZone}
          placeholder="مثال: R-04"
        />
        <SegmentedControl
          value={newSessionLocation}
          onChange={onChangeNewSessionLocation}
          options={[
            { value: 'shop', label: 'المحل', icon: 'shop' },
            { value: 'warehouse', label: 'المستودع', icon: 'warehouse' },
          ]}
        />
        {allowExpectedStock ? (
          <SegmentedControl
            value={newSessionMode}
            onChange={onChangeNewSessionMode}
            options={[
              { value: 'blind', label: 'جرد أعمى (موصى به)', icon: 'eyeOff' },
              { value: 'assisted', label: 'جرد مساعد (إظهار المتوقع)', icon: 'eye' },
            ]}
          />
        ) : null}
        <AppButton label="فتح وتفعيل الجلسة" icon="add" onPress={onCreateSession} fullWidth />
      </AppCard>
    </BottomSheet>
  );
}

interface PromptQuantitySheetProps {
  target: PromptTargetState | null;
  qtyText: string;
  onChangeQtyText: (val: string) => void;
  unitMode: 'units' | 'packs';
  onChangeUnitMode: (mode: 'units' | 'packs') => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PromptQuantitySheet({
  target,
  qtyText,
  onChangeQtyText,
  unitMode,
  onChangeUnitMode,
  onCancel,
  onConfirm,
}: PromptQuantitySheetProps) {
  const palette = useAppPalette();
  const hasPack = Boolean(target?.packUnits && target.packUnits > 1);
  const parsedNum = Number(qtyText.replace(',', '.'));
  const totalBasePreview =
    hasPack && unitMode === 'packs' && Number.isFinite(parsedNum) && parsedNum > 0
      ? Number((parsedNum * (target?.packUnits || 1)).toFixed(3))
      : null;

  return (
    <BottomSheet
      visible={Boolean(target)}
      onClose={onCancel}
      title={target?.name || 'تحديد الكمية'}
      subtitle={target ? `${target.canonicalBarcode}${target.price ? ` • ${target.price}` : ''}` : undefined}
      footer={
        <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
          <AppButton label="إلغاء" variant="secondary" onPress={onCancel} style={styles.flexOne} />
          <AppButton
            label={totalBasePreview ? `تأكيد (${totalBasePreview} وحدة)` : 'تأكيد الكمية'}
            icon="check"
            variant="emerald"
            onPress={onConfirm}
            style={styles.flexTwo}
          />
        </View>
      }
    >
      {hasPack ? (
        <SegmentedControl
          value={unitMode}
          onChange={onChangeUnitMode}
          options={[
            { value: 'packs', label: `كراتين (×${target?.packUnits})`, icon: 'inventory' },
            { value: 'units', label: 'وحدات فردية', icon: 'tune' },
          ]}
        />
      ) : null}

      <AppInput
        label={
          hasPack && unitMode === 'packs'
            ? `عدد الكراتين / العبوات (سعة الكرتون ${target?.packUnits} وحدة)`
            : 'الكمية المحصاة (بوحدات البيع)'
        }
        value={qtyText}
        onChangeText={onChangeQtyText}
        keyboardType="decimal-pad"
        ltr
        mono
        autoFocus
      />

      <View style={[styles.quickRow, { flexDirection: RTL_ROW }]}>
        {[1, 5, 10, 24].map(n => (
          <Pressable
            key={n}
            onPress={() => {
              const cur = Number(qtyText.replace(',', '.'));
              const next = Number.isFinite(cur) && cur >= 0 ? cur + n : n;
              onChangeQtyText(String(next));
            }}
            style={[
              styles.quickNumBtn,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.borderStrong },
            ]}
          >
            <AppText variant="bodyBold" tabularNums>
              +{n}
            </AppText>
          </Pressable>
        ))}
      </View>
    </BottomSheet>
  );
}

interface GhostItemSheetProps {
  visible: boolean;
  barcode: string;
  ghostName: string;
  onChangeGhostName: (val: string) => void;
  ghostPriceDzd: string;
  onChangeGhostPriceDzd: (val: string) => void;
  ghostQtyText: string;
  onChangeGhostQtyText: (val: string) => void;
  ghostNotes: string;
  onChangeGhostNotes: (val: string) => void;
  ghostImageBase64: string | null;
  onClearImage: () => void;
  onOpenCameraPreview: () => void;
  onClose: () => void;
  onSave: () => void;
}

export function GhostItemSheet({
  visible,
  barcode,
  ghostName,
  onChangeGhostName,
  ghostPriceDzd,
  onChangeGhostPriceDzd,
  ghostQtyText,
  onChangeGhostQtyText,
  ghostNotes,
  onChangeGhostNotes,
  ghostImageBase64,
  onClearImage,
  onOpenCameraPreview,
  onClose,
  onSave,
}: GhostItemSheetProps) {
  const palette = useAppPalette();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="تسجيل صنف غير معرّف"
      subtitle={`الباركود: ${barcode} — سيُرسل للمعالجة في الحاسوب`}
      footer={
        <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
          <AppButton label="إلغاء" variant="secondary" onPress={onClose} style={styles.flexOne} />
          <AppButton
            label="حفظ الصنف للمراجعة"
            icon="check"
            variant="primary"
            onPress={onSave}
            style={styles.flexTwo}
          />
        </View>
      }
    >
      <View style={[styles.photoRow, { flexDirection: RTL_ROW }]}>
        {ghostImageBase64 ? (
          <View style={styles.thumbWrap}>
            <Image source={{ uri: ghostImageBase64 }} style={styles.thumb} />
            <Pressable
              onPress={onClearImage}
              style={[styles.clearImgBtn, { backgroundColor: palette.danger }]}
            >
              <AppIcon name="close" size={14} color="#ffffff" />
            </Pressable>
          </View>
        ) : null}
        <AppButton
          label={ghostImageBase64 ? 'إعادة تصوير العبوة' : 'فتح الكاميرا لتصوير العبوة'}
          icon="camera"
          variant="soft"
          onPress={onOpenCameraPreview}
          style={styles.flexOne}
        />
      </View>

      <AppInput
        label="الاسم المقترح للصنف"
        value={ghostName}
        onChangeText={onChangeGhostName}
        placeholder="مثال: عصير برتقال 1 لتر"
      />
      <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
        <AppInput
          label="الكمية المحصاة"
          value={ghostQtyText}
          onChangeText={onChangeGhostQtyText}
          keyboardType="decimal-pad"
          ltr
          mono
          containerStyle={styles.flexOne}
        />
        <AppInput
          label="السعر المقترح (دج)"
          value={ghostPriceDzd}
          onChangeText={onChangeGhostPriceDzd}
          keyboardType="decimal-pad"
          ltr
          mono
          placeholder="اختياري"
          containerStyle={styles.flexOne}
        />
      </View>
      <AppInput
        label="ملاحظات (اختياري)"
        value={ghostNotes}
        onChangeText={onChangeGhostNotes}
        placeholder="الرف أو المورد..."
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    gap: Space.xs,
    alignItems: 'center',
  },
  flexOne: {
    flex: 1,
  },
  flexTwo: {
    flex: 2,
  },
  resultsList: {
    gap: 6,
  },
  resultRow: {
    minHeight: TouchTarget.comfortable,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionBlock: {
    gap: 8,
  },
  sessionRow: {
    minHeight: 54,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: 10,
  },
  newSessionCard: {
    gap: Space.sm,
    marginTop: 4,
  },
  quickRow: {
    gap: 8,
  },
  quickNumBtn: {
    flex: 1,
    minHeight: TouchTarget.comfortable,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoRow: {
    alignItems: 'center',
    gap: Space.sm,
  },
  thumbWrap: {
    position: 'relative',
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: Radii.md,
  },
  clearImgBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
