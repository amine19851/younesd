import { logger } from '../../../shared/utils/logger';
import { useState, useMemo } from 'react';
import { notify } from '../../../shared/notify';
import { useStore, type AppState } from '../../../store/useStore';
import { ProductsAPI, InventoryAPI, AppError } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import type { Product } from '../../../shared/types';
import { useConfirmDialog } from '../../../shared/components/modals/ConfirmDialogProvider';

import { uuid } from '../../../lib/uuid';
import { warehouseEnabled } from '../../../shared/config/features';
import { toCents } from '../../../core/financial/money';
import { calculateInventoryValuation } from '../../../core/financial/inventoryMath';
import { isLowStock, getProductThreshold } from '../sessions/logic/lowStock';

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

    const units = p.unitsPerPack || 1;
    if (p.warehouseStock >= units) {
      const updated: Product = {
        ...p,
        warehouseStock: p.warehouseStock - units,
        shopStock: p.shopStock + units,
      };
      const idempotencyKey = uuid();
      const payload = {
        productId,
        shopDelta: units,
        warehouseDelta: -units,
        idempotencyKey,
      };

      try {
        const res = (await InventoryAPI.packUnpack(payload)) as InventoryMutationResponse;

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        if (err instanceof AppError && err.status === 0) {
          await enqueue({
            endpoint: '/api/inventory/pack-unpack',
            method: 'POST',
            payload,
            idempotencyKey,
          });
          await upsertProduct(updated);
          return true;
        }
        logger.error('Error unpacking:', err);
        return false;
      }
    }
    return false;
  };

  const handlePack = async (productId: string | number) => {
    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    const units = p.unitsPerPack || 1;
    if (p.shopStock >= units) {
      const updated: Product = {
        ...p,
        shopStock: p.shopStock - units,
        warehouseStock: p.warehouseStock + units,
      };
      const idempotencyKey = uuid();
      const payload = {
        productId,
        shopDelta: -units,
        warehouseDelta: units,
        idempotencyKey,
      };

      try {
        const res = (await InventoryAPI.packUnpack(payload)) as InventoryMutationResponse;

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        if (err instanceof AppError && err.status === 0) {
          await enqueue({
            endpoint: '/api/inventory/pack-unpack',
            method: 'POST',
            payload,
            idempotencyKey,
          });
          await upsertProduct(updated);
          return true;
        }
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

    // Auto-update wholesale prices on sellPrice change ONLY when margin-linked explicitly
    if (field === 'sellPrice' && globalLinkMargin && p.linkMargin) {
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

    // Reevaluate status using unified threshold helper
    const totalStock = (Number(updated.shopStock) || 0) + (Number(updated.warehouseStock) || 0);
    const threshold = getProductThreshold(updated);
    if (totalStock <= 0) updated.status = 'out';
    else if (totalStock <= threshold) updated.status = 'low';
    else updated.status = 'good';

    try {
      const res = await ProductsAPI.update(id, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err: unknown) {
      const isAppErr = typeof AppError === 'function' && err instanceof AppError;
      const errStatus = isAppErr ? err.status : (err as { status?: number } | null)?.status;
      const payloadCode =
        isAppErr && err.payload && typeof err.payload === 'object'
          ? (err.payload as { code?: string }).code
          : (err as { payload?: { code?: string } } | null)?.payload?.code;

      if (errStatus === 0) {
        await enqueue({
          endpoint: `/api/products/${id}`,
          method: 'PUT',
          payload: updated,
          idempotencyKey: uuid(),
        });
        await upsertProduct(updated);
        return true;
      }

      if (payloadCode === 'PRICE_BELOW_COST') {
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
      notify.error(err instanceof Error ? err.message : 'تعذر حفظ تعديل المنتج');
      return false;
    }
  };

  // 3. Batches (FEFO) Add/Edit/Delete
  const handleAddBatch = async (
    productId: string | number,
    newBatchForm: {
      batchNo: string;
      expiryDate: string;
      qty: number;
      location?: 'shop' | 'warehouse';
    }
  ) => {
    if (!newBatchForm.expiryDate || newBatchForm.qty <= 0) {
      notify.warning('الرجاء إدخال تاريخ انتهاء وكمية صحيحة!');
      return false;
    }

    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    const batchNo = newBatchForm.batchNo || 'B-' + (uuid().split('-')[0] ?? 'TMP').toUpperCase();
    const updatedBatches = [...(p.expiryBatches || [])];

    if (updatedBatches.some(b => b.batchNo === batchNo)) {
      notify.warning('رقم الدفعة موجود بالفعل!');
      return false;
    }

    const loc = newBatchForm.location || (warehouseEnabled ? 'warehouse' : 'shop');

    const batchPayload = {
      batchNo,
      expiryDate: newBatchForm.expiryDate,
      qty: newBatchForm.qty,
      cost: p.buyPrice || 0,
      location: loc,
    };

    try {
      // 1. Atomic direct batch upsert via backend (creates stock_ledger DOC-BATCH entry)
      const res = await ProductsAPI.addBatch(productId, batchPayload);

      if (res && res.product) {
        await upsertProduct(res.product);
        return true;
      }
      return false;
    } catch (apiErr: unknown) {
      const isOffline =
        (typeof AppError === 'function' && apiErr instanceof AppError && apiErr.status === 0) ||
        (apiErr &&
          typeof apiErr === 'object' &&
          'status' in apiErr &&
          (apiErr as { status: number }).status === 0);
      if (!isOffline) {
        logger.warn('Direct batch API rejected request:', apiErr);
        notify.error(apiErr instanceof Error ? apiErr.message : 'فشلت إضافة الدفعة');
        return false;
      }
      logger.warn('Network offline, queuing batch addition:', apiErr);
    }

    updatedBatches.push({
      batchNo,
      expiryDate: newBatchForm.expiryDate,
      qty: newBatchForm.qty,
      location: loc,
    });

    const updated = {
      ...p,
      ...(loc === 'warehouse'
        ? { warehouseStock: p.warehouseStock + newBatchForm.qty }
        : { shopStock: p.shopStock + newBatchForm.qty }),
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    const threshold = getProductThreshold(p);
    updated.status = total <= 0 ? 'out' : total <= threshold ? 'low' : 'good';

    try {
      await enqueue({
        endpoint: `/api/products/${productId}/batches`,
        method: 'POST',
        payload: batchPayload,
        idempotencyKey: uuid(),
      });
      await upsertProduct(updated);
      return true;
    } catch (err) {
      logger.error('Error queuing batch addition:', err);
      return false;
    }
  };

  const handleDeleteBatch = async (productId: string | number, index: number) => {
    const confirmed = await confirmDialog({
      title: 'تأكيد الحذف',
      message: 'هل أنت متأكد من حذف هذه الدفعة نهائياً من الصلاحية والمخزن؟',
      confirmLabel: 'حذف',
      cancelLabel: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) return false;

    const p = products.find((prod: Product) => prod.id === productId);
    if (!p) return false;

    const updatedBatches = [...(p.expiryBatches || [])];
    if (index >= updatedBatches.length) return false;

    const targetBatch = updatedBatches[index];
    if (!targetBatch) return false;

    try {
      // 1. Atomic direct batch deletion via backend
      const res = await ProductsAPI.deleteBatch(
        productId,
        targetBatch.batchNo,
        targetBatch.location as 'shop' | 'warehouse' | undefined
      );
      if (res && res.product) {
        await upsertProduct(res.product);
        return true;
      }
      return false;
    } catch (apiErr: unknown) {
      const isOffline =
        (typeof AppError === 'function' && apiErr instanceof AppError && apiErr.status === 0) ||
        (apiErr &&
          typeof apiErr === 'object' &&
          'status' in apiErr &&
          (apiErr as { status: number }).status === 0);
      if (!isOffline) {
        logger.warn('Direct delete batch API rejected:', apiErr);
        notify.error(apiErr instanceof Error ? apiErr.message : 'تعذر حذف الدفعة');
        return false;
      }
      logger.warn('Offline while deleting batch, queuing in outbox:', apiErr);
    }

    const deletedQty = targetBatch.qty;
    updatedBatches.splice(index, 1);

    let newWarehouseStock = p.warehouseStock;
    let newShopStock = p.shopStock;

    if (targetBatch.location === 'warehouse' || (warehouseEnabled && !targetBatch.location)) {
      newWarehouseStock = Math.max(0, newWarehouseStock - deletedQty);
    } else {
      newShopStock = Math.max(0, newShopStock - deletedQty);
    }

    const updated = {
      ...p,
      warehouseStock: newWarehouseStock,
      shopStock: newShopStock,
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    const threshold = getProductThreshold(p);
    updated.status = total <= 0 ? 'out' : total <= threshold ? 'low' : 'good';

    try {
      const locParam = targetBatch.location
        ? `?location=${encodeURIComponent(String(targetBatch.location))}`
        : '';
      await enqueue({
        endpoint: `/api/products/${productId}/batches/${encodeURIComponent(targetBatch.batchNo)}${locParam}`,
        method: 'DELETE',
        payload: {},
        idempotencyKey: uuid(),
      });
      await upsertProduct(updated);
      return true;
    } catch (err) {
      logger.error('Error queuing batch delete:', err);
      return false;
    }
  };

  // Derived Stats
  const stats = useMemo(() => {
    const totalItems = products.length;
    const valuation = calculateInventoryValuation(products);
    const totalValuation = valuation.totalCost;
    const lowStockCount = products.filter(isLowStock).length;
    const outOfStockCount = products.filter(
      (p: Product) => (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0) <= 0
    ).length;
    const negativeStockCount = products.filter(
      (p: Product) => (Number(p.shopStock) || 0) < 0 || (Number(p.warehouseStock) || 0) < 0
    ).length;

    const today = new Date();
    const todayMidnight = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate()
    ).getTime();

    let nearExpiryCount = 0;
    products.forEach((p: Product) => {
      p.expiryBatches?.forEach(b => {
        if (!b.expiryDate) return;
        const [y, m, d] = b.expiryDate.split('-').map(Number);
        const expDateObj = y && m && d ? new Date(y, m - 1, d) : new Date(b.expiryDate);
        const expMidnight = new Date(
          expDateObj.getFullYear(),
          expDateObj.getMonth(),
          expDateObj.getDate()
        ).getTime();
        const daysLeft = Math.round((expMidnight - todayMidnight) / 86400000);
        if (daysLeft >= 0 && daysLeft <= 30 && b.qty > 0) {
          nearExpiryCount++;
        }
      });
    });

    return {
      totalItems,
      totalValuation,
      lowStockCount,
      outOfStockCount,
      negativeStockCount,
      nearExpiryCount,
    };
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
      location: 'shop' | 'warehouse';
      unitType?: string;
    }> = [];

    const today = new Date();
    const todayMidnight = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate()
    ).getTime();

    products.forEach((p: Product) => {
      if (p.expiryBatches) {
        p.expiryBatches.forEach(b => {
          if (!b.expiryDate) return;
          const [y, m, d] = b.expiryDate.split('-').map(Number);
          const expDateObj = y && m && d ? new Date(y, m - 1, d) : new Date(b.expiryDate);
          const expMidnight = new Date(
            expDateObj.getFullYear(),
            expDateObj.getMonth(),
            expDateObj.getDate()
          ).getTime();
          const diffTime = expMidnight - todayMidnight;
          const daysLeft = Math.round(diffTime / 86400000);

          let status: 'expired' | 'critical' | 'warning' | 'safe' = 'safe';
          if (daysLeft < 0) status = 'expired';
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
            location: b.location === 'warehouse' ? 'warehouse' : 'shop',
            unitType: p.unitType,
          });
        });
      }
    });

    return list.sort(
      (a, b) => (Date.parse(a.expiryDate) || Infinity) - (Date.parse(b.expiryDate) || Infinity)
    );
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
