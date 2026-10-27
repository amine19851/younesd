import { logger } from '../../../shared/utils/logger';
import { useState, useMemo } from 'react';
import { notify } from '../../../shared/notify';
import { useStore, type AppState } from '../../../store/useStore';
import { ProductsAPI, InventoryAPI } from '../../../api/client';
import type { Product } from '../../../shared/types';
import { useConfirmDialog } from '../../../shared/components/modals/ConfirmDialogProvider';

import { uuid } from '../../../lib/uuid';
import { toCents } from '../../../core/financial/money';

type InventoryMutationResponse = {
  success?: boolean;
  product?: Product;
};

export function useInventory(lang: 'ar' | 'fr' = 'ar') {
  const products = useStore((state: AppState) => state.products) as Product[];
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const confirmDialog = useConfirmDialog();
  // Global settings
  const [globalLinkMargin, setGlobalLinkMargin] = useState(true);

  // 1. Pack / Unpack Carton Logic
  const handleUnpack = async (productId: string | number) => {
    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    if (p.warehouseStock >= (p.unitsPerPack || 1)) {
      const updated = {
        ...p,
        warehouseStock: p.warehouseStock - (p.unitsPerPack || 1),
        shopStock: p.shopStock + (p.unitsPerPack || 1),
      };

      try {
        const res = (await InventoryAPI.packUnpack({
          productId,
          shopStock: updated.shopStock,
          warehouseStock: updated.warehouseStock,
        })) as InventoryMutationResponse;

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        logger.error('Error unpacking:', err);
        return false;
      }
    }
    return false;
  };

  const handlePack = async (productId: string | number) => {
    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    if (p.shopStock >= (p.unitsPerPack || 1)) {
      const updated = {
        ...p,
        shopStock: p.shopStock - (p.unitsPerPack || 1),
        warehouseStock: p.warehouseStock + (p.unitsPerPack || 1),
      };

      try {
        const res = (await InventoryAPI.packUnpack({
          productId,
          shopStock: updated.shopStock,
          warehouseStock: updated.warehouseStock,
        })) as InventoryMutationResponse;

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        logger.error('Error packing:', err);
        return false;
      }
    }
    return false;
  };

  // 2. Cell Edits (Prices & Stock limits)
  const saveCellEdit = async (id: string | number, field: string, value: string) => {
    let parsedValue: string | number = value;
    const isPriceField = [
      'buyPrice',
      'sellPrice',
      'creditPrice',
      'wholesalePrice',
      'semiWholesalePrice',
    ].includes(field);
    const isStockField = ['shopStock', 'warehouseStock', 'minStock'].includes(field);

    if (isPriceField) {
      // The user types in Dinars \u2014 send Dinars to the server (triggers compute Cents)
      parsedValue = parseFloat(value) || 0;
    } else if (isStockField) {
      parsedValue = parseFloat(value) || 0;
    }

    const p = products.find((prod: Product) => prod.id === id);
    if (!p) return false;

    const updated = { ...p, [field]: parsedValue } as Product;
    // numericValue is already in Dinars if it's a price field, or raw number if stock
    const numericValue = Number(parsedValue) || 0;

    // Dynamic Pricing Linking: If buyPrice changed and linkMargin is enabled, update sellPrice
    if (field === 'buyPrice' && (globalLinkMargin || p.linkMargin)) {
      const margin = p.buyPrice > 0 ? (p.sellPrice - p.buyPrice) / p.buyPrice : 0.2;
      const newSell = Math.round(numericValue * (1 + margin));
      updated.sellPrice = newSell;

      // Proportionally scale wholesale (rounded to nearest 5 DA)
      updated.wholesalePrice = Math.round((newSell * 0.95) / 5) * 5;
      updated.semiWholesalePrice = Math.round((newSell * 0.97) / 5) * 5;
    }

    // Auto-update wholesale prices when sellPrice is manually changed
    if (field === 'sellPrice') {
      updated.wholesalePrice = Math.round((numericValue * 0.95) / 5) * 5;
      updated.semiWholesalePrice = Math.round((numericValue * 0.97) / 5) * 5;
    }

    updated.buyPriceCents = toCents(updated.buyPrice || 0);
    updated.sellPriceCents = toCents(updated.sellPrice || 0);
    if (typeof updated.wholesalePrice === 'number') {
      updated.wholesalePriceCents = toCents(updated.wholesalePrice);
    }
    if (typeof updated.semiWholesalePrice === 'number') {
      updated.semiWholesalePriceCents = toCents(updated.semiWholesalePrice);
    }
    if (typeof updated.creditPrice === 'number') {
      updated.creditPriceCents = toCents(updated.creditPrice);
    }

    // Reevaluate status
    const totalStock = updated.shopStock + updated.warehouseStock;
    if (totalStock === 0) updated.status = 'out';
    else if (totalStock <= updated.minStock) updated.status = 'low';
    else updated.status = 'good';

    try {
      const res = await ProductsAPI.update(id, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        err.name === 'AppError' &&
        (err as { payload?: { code?: string } }).payload?.code === 'PRICE_BELOW_COST'
      ) {
        const confirmed = await notify.confirm(
          'سعر البيع أقل من سعر الشراء! هل هذا تخفيض أو اقتراب انتهاء الصلاحية؟ (موافقة للمتابعة)'
        );
        if (confirmed) {
          try {
            const resForce = await ProductsAPI.update(id, { ...updated, forcePrice: true });
            if (resForce && resForce.product) {
              await upsertProduct(resForce.product);
            }
            return true;
          } catch (forceErr) {
            logger.error('Error updating product (forced):', forceErr);
            return false;
          }
        } else {
          return false;
        }
      }
      logger.error('Error updating product:', err);
      return false;
    }
  };

  // 3. Batches (FEFO) Add/Edit/Delete
  const handleAddBatch = async (
    productId: string | number,
    newBatchForm: { batchNo: string; expiryDate: string; qty: number }
  ) => {
    if (!newBatchForm.expiryDate || newBatchForm.qty <= 0) {
      notify.warning(
        lang === 'ar'
          ? 'الرجاء إدخال تاريخ انتهاء وكمية صحيحة!'
          : 'Invalid expiry date or quantity!'
      );
      return false;
    }

    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    const batchNo = newBatchForm.batchNo || 'B-' + (uuid().split('-')[0] ?? 'TMP').toUpperCase();
    const updatedBatches = [...(p.expiryBatches || [])];

    if (updatedBatches.some(b => b.batchNo === batchNo)) {
      notify.warning(lang === 'ar' ? 'رقم الدفعة موجود بالفعل!' : 'Batch number already exists!');
      return false;
    }

    updatedBatches.push({
      batchNo,
      expiryDate: newBatchForm.expiryDate,
      qty: newBatchForm.qty,
    });

    const updated = {
      ...p,
      warehouseStock: p.warehouseStock + newBatchForm.qty,
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    updated.status = total === 0 ? 'out' : total <= p.minStock ? 'low' : 'good';

    try {
      const res = await ProductsAPI.update(productId, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err) {
      logger.error('Error adding batch:', err);
      return false;
    }
  };

  const handleDeleteBatch = async (productId: string | number, index: number) => {
    const confirmed = await confirmDialog({
      title: lang === 'ar' ? 'تأكيد الحذف' : 'Confirmer la suppression',
      message:
        lang === 'ar'
          ? 'هل أنت متأكد من حذف هذه الدفعة نهائياً من الصلاحية والمخزن؟'
          : 'Are you sure you want to delete this batch permanently?',
      confirmLabel: lang === 'ar' ? 'حذف' : 'Supprimer',
      cancelLabel: lang === 'ar' ? 'إلغاء' : 'Annuler',
      variant: 'danger',
    });
    if (!confirmed) return false;

    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    const updatedBatches = [...(p.expiryBatches || [])];
    if (index >= updatedBatches.length) return false;

    const targetBatch = updatedBatches[index];
    if (!targetBatch) return false;

    const deletedQty = targetBatch.qty;
    updatedBatches.splice(index, 1);

    let newWarehouseStock = p.warehouseStock;
    let newShopStock = p.shopStock;

    if (newWarehouseStock >= deletedQty) {
      newWarehouseStock -= deletedQty;
    } else {
      const remainder = deletedQty - newWarehouseStock;
      newWarehouseStock = 0;
      newShopStock = Math.max(0, newShopStock - remainder);
    }

    const updated = {
      ...p,
      warehouseStock: newWarehouseStock,
      shopStock: newShopStock,
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    updated.status = total === 0 ? 'out' : total <= p.minStock ? 'low' : 'good';

    try {
      const res = await ProductsAPI.update(productId, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err) {
      logger.error('Error deleting batch:', err);
      return false;
    }
  };

  // Derived Stats
  const stats = useMemo(() => {
    const totalItems = products.length;
    const totalValuation = products.reduce(
      (acc: number, item: Product) =>
        acc + (item.buyPrice || 0) * ((item.shopStock || 0) + (item.warehouseStock || 0)),
      0
    );
    const lowStockCount = products.filter(
      (item: Product) => (item.shopStock || 0) + (item.warehouseStock || 0) <= (item.minStock ?? 5)
    ).length;

    const today = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(today.getDate() + 30);

    let nearExpiryCount = 0;
    products.forEach((p: Product) => {
      p.expiryBatches?.forEach(b => {
        const expDate = new Date(b.expiryDate);
        if (expDate <= thirtyDaysFromNow && b.qty > 0) {
          nearExpiryCount++;
        }
      });
    });

    return { totalItems, totalValuation, lowStockCount, nearExpiryCount };
  }, [products]);

  // Expiration batches sorted FEFO
  const expirationBatches = useMemo(() => {
    const list: Array<{
      productId: string | number;
      productName: string;
      category: string;
      batchNo: string;
      qty: number;
      expiryDate: string;
      daysLeft: number;
      status: 'expired' | 'critical' | 'warning' | 'safe';
    }> = [];

    products.forEach((p: Product) => {
      if (p.expiryBatches) {
        p.expiryBatches.forEach(b => {
          const today = new Date();
          const exp = new Date(b.expiryDate);
          const diffTime = exp.getTime() - today.getTime();
          const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          let status: 'expired' | 'critical' | 'warning' | 'safe' = 'safe';
          if (daysLeft <= 0) status = 'expired';
          else if (daysLeft <= 30) status = 'critical';
          else if (daysLeft <= 90) status = 'warning';

          list.push({
            productId: p.id,
            productName: p.name,
            category: p.category,
            batchNo: b.batchNo,
            qty: b.qty,
            expiryDate: b.expiryDate,
            daysLeft,
            status,
          });
        });
      }
    });

    return list.sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
  }, [products]);

  return {
    products,
    lang,
    stats,
    globalLinkMargin,
    setGlobalLinkMargin,
    handleUnpack,
    handlePack,
    saveCellEdit,
    handleAddBatch,
    handleDeleteBatch,
    expirationBatches,
  };
}
