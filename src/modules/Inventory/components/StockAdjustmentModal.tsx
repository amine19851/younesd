import React, { useState, useEffect } from 'react';
import { Check, AlertCircle } from 'lucide-react';
import { apiFetch, AppError } from '../../../api/client';
import { uuid } from '../../../lib/uuid';
import { warehouseEnabled } from '../../../shared/config/features';
import type { Product } from '../../../shared/types';
import { Modal } from '../../../shared/components/Modal';
import { useStore } from '../../../store/useStore';
import { enqueue } from '../../../db/outbox';
import { getProductThreshold } from '../sessions/logic/lowStock';
import { openPurchaseInvoiceForNegativeStock } from '../utils/negativeStockPurchaseDraft';

interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  product: Product | null;
}

export function StockAdjustmentModal({
  isOpen,
  onClose,
  onSuccess,
  product,
}: StockAdjustmentModalProps) {
  const [countedShop, setCountedShop] = useState<string>(product?.shopStock?.toString() || '0');
  const [countedWarehouse, setCountedWarehouse] = useState<string>(
    product?.warehouseStock?.toString() || '0'
  );
  const [reason, setReason] = useState<string>('تسوية دورية');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Idempotency key: generated ONCE per modal open, stable across retries (rule #6).
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => uuid());

  // Fresh state & idempotency key per modal open/product switch (rule #6).
  useEffect(() => {
    if (isOpen && product) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCountedShop(String(product.shopStock ?? 0));
      setCountedWarehouse(String(product.warehouseStock ?? 0));
      setReason('تسوية دورية');
      setError(null);
      setIdempotencyKey(uuid());
    }
  }, [isOpen, product]);

  if (!isOpen || !product) return null;

  const currentShop = product.shopStock || 0;
  const currentWarehouse = product.warehouseStock || 0;
  const hasAnyNegative = currentShop < 0 || currentWarehouse < 0;

  const shopDiff = Number((Number(countedShop) - currentShop).toFixed(3));
  const warehouseDiff = warehouseEnabled
    ? Number((Number(countedWarehouse) - currentWarehouse).toFixed(3))
    : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('يرجى إدخال سبب التسوية');
      return;
    }

    const newShop = Math.round(Number(countedShop) * 1000) / 1000;
    const newWarehouse = warehouseEnabled
      ? Math.round(Number(countedWarehouse) * 1000) / 1000
      : currentWarehouse;

    if (isNaN(newShop) || isNaN(newWarehouse)) {
      setError('الكميات يجب أن تكون أرقاماً صحيحة');
      return;
    }

    if (
      (shopDiff !== 0 && newShop < 0) ||
      (warehouseEnabled && warehouseDiff !== 0 && newWarehouse < 0)
    ) {
      setError('لا يمكن تعديل رصيد موقع ليصبح سالباً عبر التسوية');
      return;
    }

    if (shopDiff === 0 && warehouseDiff === 0) {
      setError('لم يتم تغيير أي كمية');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const payload: Record<string, unknown> = {
      productId: product.id,
      ...(shopDiff !== 0 || currentShop >= 0 ? { countedShop: newShop } : {}),
      ...(warehouseEnabled && (warehouseDiff !== 0 || currentWarehouse >= 0)
        ? { countedWarehouse: newWarehouse }
        : {}),
      baseShop: currentShop,
      baseWarehouse: currentWarehouse,
      reason,
      idempotencyKey,
    };

    const total = newShop + newWarehouse;
    const threshold = getProductThreshold(product);
    const optimisticStatus: Product['status'] =
      total <= 0 ? 'out' : threshold > 0 && total <= threshold ? 'low' : 'good';
    const optimisticProduct: Product = {
      ...product,
      shopStock: newShop,
      warehouseStock: newWarehouse,
      status: optimisticStatus,
    };

    try {
      const res = await apiFetch<{ ok?: boolean; success?: boolean; product?: Product }>(
        '/api/inventory/adjust',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      await useStore.getState().upsertProduct(res?.product ?? optimisticProduct);
      setIdempotencyKey(uuid());
      onSuccess();
      onClose();
    } catch (err: unknown) {
      if (err instanceof AppError && err.status === 0) {
        await enqueue({
          endpoint: '/inventory/adjust',
          method: 'POST',
          payload,
          idempotencyKey,
          rollback: { type: 'product_update_optimistic', previousProduct: product },
        });
        await useStore.getState().upsertProduct(optimisticProduct);
        setIdempotencyKey(uuid());
        onSuccess();
        onClose();
        return;
      }
      const msg = err instanceof Error ? err.message : 'فشلت عملية التسوية';
      setError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">تسوية المخزون</h2>
          <p className="text-sm font-normal text-slate-500 dark:text-slate-400 line-clamp-1">
            {product.name}
          </p>
        </div>
      }
      maxWidth="max-w-md"
    >
      <div className="space-y-6">
        {hasAnyNegative && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl text-xs text-amber-900 dark:text-amber-200 space-y-2">
            <p className="font-bold leading-relaxed">
              تنبيه محاسبي: هذا الصنف يحتوي على رصيد دفتري سالب. رفع الرصيد عبر التسوية يُسجّل ربح
              جرد (Inventory Gain) وليس تغطية مشتريات. يمكنك تسوية الموقع الآخر بأمان أو التغطية
              بفاتورة شراء.
            </p>
            <button
              type="button"
              onClick={() =>
                openPurchaseInvoiceForNegativeStock([product], 'stock-adjustment', onClose)
              }
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors"
            >
              تغطية بفاتورة شراء بدلاً من التسوية
            </button>
          </div>
        )}
        {error && (
          <div className="flex items-center gap-2 p-3 text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 rounded-xl text-sm font-medium">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form id="adjust-form" onSubmit={handleSubmit} className="space-y-6">
          {/* Shop Stock */}
          <div className="space-y-2">
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 flex justify-between">
              <span>مخزون المحل الفعلي</span>
              <span className="text-slate-500 dark:text-slate-400 font-normal">
                الدفتري: {currentShop}
              </span>
            </label>
            <div className="relative">
              <input
                type="number"
                required
                min={currentShop < 0 ? undefined : '0'}
                step="any"
                value={countedShop}
                onChange={e => setCountedShop(e.target.value)}
                onFocus={e => e.target.select()}
                className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-lg font-bold text-slate-800 dark:text-slate-100"
              />
              <div className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold">
                {shopDiff !== 0 && (
                  <span
                    className={
                      shopDiff > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {shopDiff > 0 ? '+' : ''}
                    {shopDiff}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Warehouse Stock */}
          {warehouseEnabled && (
            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                <span>مخزون المستودع الفعلي</span>
                <span className="text-slate-500 dark:text-slate-400 font-normal">
                  الدفتري: {currentWarehouse}
                </span>
              </label>
              <div className="relative">
                <input
                  type="number"
                  required
                  min={currentWarehouse < 0 ? undefined : '0'}
                  step="any"
                  value={countedWarehouse}
                  onChange={e => setCountedWarehouse(e.target.value)}
                  onFocus={e => e.target.select()}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-lg font-bold text-slate-800 dark:text-slate-100"
                />
                <div className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold">
                  {warehouseDiff !== 0 && (
                    <span
                      className={
                        warehouseDiff > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {warehouseDiff > 0 ? '+' : ''}
                      {warehouseDiff}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Reason */}
          <div className="space-y-2">
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
              سبب التسوية
            </label>
            <select
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100"
            >
              <option value="تسوية دورية">تسوية دورية (جرد)</option>
              <option value="خطأ إدخال">تصحيح خطأ إدخال</option>
              <option value="هدر">تالف / هدر</option>
              <option value="استهلاك داخلي">استهلاك داخلي</option>
              <option value="أخرى">أخرى</option>
            </select>
          </div>
        </form>

        {/* Footer */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2.5 text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl font-bold transition-colors"
          >
            إلغاء
          </button>
          <button
            type="submit"
            form="adjust-form"
            disabled={isSubmitting || (shopDiff === 0 && warehouseDiff === 0)}
            className="flex-[2] px-4 py-2.5 text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl font-bold transition-colors flex items-center justify-center gap-2 shadow-sm"
          >
            {isSubmitting ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Check className="w-5 h-5" />
                اعتماد التسوية
              </>
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
