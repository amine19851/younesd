import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Space } from '@/constants/typography';
import type { CatalogProduct } from '@/store/catalogStore';
import { AppButton, AppInput, BottomSheet } from '@/ui';
import { RTL_ROW } from '@/utils/rtl';

interface ProductEditRequestSheetProps {
  visible: boolean;
  product: CatalogProduct | null;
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
