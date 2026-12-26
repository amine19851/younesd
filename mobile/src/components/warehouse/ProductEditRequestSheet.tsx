import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Radii, Space } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import type { CatalogProduct } from '@/store/catalogStore';
import { AppButton, AppInput, AppText, BottomSheet, StatusBadge } from '@/ui';
import { formatDzdCents } from '@/utils/money';
import { RTL_ROW } from '@/utils/rtl';

interface ProductEditRequestSheetProps {
  visible: boolean;
  product: CatalogProduct | null;
  currency?: string;
  sellPrice: string;
  onChangeSellPrice: (v: string) => void;
  wholesalePrice: string;
  onChangeWholesalePrice: (v: string) => void;
  altBarcode: string;
  onChangeAltBarcode: (v: string) => void;
  notes: string;
  onChangeNotes: (v: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export function ProductEditRequestSheet({
  visible,
  product,
  currency = 'DZD',
  sellPrice,
  onChangeSellPrice,
  wholesalePrice,
  onChangeWholesalePrice,
  altBarcode,
  onChangeAltBarcode,
  notes,
  onChangeNotes,
  onClose,
  onSubmit,
}: ProductEditRequestSheetProps) {
  const palette = useAppPalette();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="طلب تعديل سعر أو باركود"
      subtitle={product ? `${product.name} (${product.barcode})` : undefined}
      footer={
        <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
          <AppButton label="إلغاء" variant="secondary" onPress={onClose} style={styles.flexOne} />
          <AppButton
            label="إرسال للاعتماد"
            icon="check"
            variant="primary"
            onPress={onSubmit}
            style={styles.flexTwo}
          />
        </View>
      }
    >
      {product ? (
        <View
          style={[
            styles.currentPricesBox,
            {
              flexDirection: RTL_ROW,
              backgroundColor: palette.surfaceMuted,
              borderColor: palette.border,
            },
          ]}
        >
          <AppText variant="captionBold" tone="muted">
            السعر الحالي:
          </AppText>
          <StatusBadge
            label={`تجزئة: ${formatDzdCents(product.sellPriceCents, currency)}`}
            tone="emerald"
          />
          {typeof product.wholesalePriceCents === 'number' && product.wholesalePriceCents > 0 ? (
            <StatusBadge
              label={`جملة: ${formatDzdCents(product.wholesalePriceCents, currency)}`}
              tone="primary"
            />
          ) : null}
        </View>
      ) : null}

      <View style={[styles.footerRow, { flexDirection: RTL_ROW }]}>
        <AppInput
          label="سعر البيع المقترح (دج)"
          value={sellPrice}
          onChangeText={onChangeSellPrice}
          keyboardType="decimal-pad"
          ltr
          mono
          containerStyle={styles.flexOne}
        />
        <AppInput
          label="سعر الجملة (دج)"
          value={wholesalePrice}
          onChangeText={onChangeWholesalePrice}
          keyboardType="decimal-pad"
          ltr
          mono
          placeholder="اختياري"
          containerStyle={styles.flexOne}
        />
      </View>

      <AppInput
        label="إضافة باركود بديل / كرتون"
        icon="scanner"
        value={altBarcode}
        onChangeText={onChangeAltBarcode}
        placeholder="اختياري"
        ltr
        mono
      />

      <AppInput
        label="سبب التعديل / ملاحظة للمدير"
        value={notes}
        onChangeText={onChangeNotes}
        placeholder="مثال: تحديث سعر المورد الجديد"
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  currentPricesBox: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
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
});
