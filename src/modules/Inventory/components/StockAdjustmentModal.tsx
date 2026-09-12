import React, { useState, useEffect } from 'react';
import { X, Check, AlertCircle } from 'lucide-react';
import { apiFetch } from '../../../api/client';
import { uuid } from '../../../lib/uuid';
import { warehouseEnabled } from '../../../shared/config/features';
import type { Product } from '../../../shared/types';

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

  // Fresh idempotency key per modal open; stable across retries of the same open (rule #6).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isOpen) setIdempotencyKey(uuid());
  }, [isOpen]);

  if (!isOpen || !product) return null;

  const currentShop = product.shopStock || 0;
  const currentWarehouse = product.warehouseStock || 0;

  const shopDiff = Number(countedShop) - currentShop;
  const warehouseDiff = warehouseEnabled ? Number(countedWarehouse) - currentWarehouse : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('يرجى إدخال سبب التسوية');
      return;
    }

    const newShop = Number(countedShop);
    const newWarehouse = warehouseEnabled ? Number(countedWarehouse) : currentWarehouse;

    if (isNaN(newShop) || isNaN(newWarehouse)) {
      setError('الكميات يجب أن تكون أرقاماً صحيحة');
      return;
    }

    if (newShop < 0 || newWarehouse < 0) {
      setError('لا يمكن أن يكون المخزون سالباً');
      return;
    }

    if (shopDiff === 0 && warehouseDiff === 0) {
      setError('لم يتم تغيير أي كمية');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await apiFetch('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          countedShop: newShop,
          countedWarehouse: newWarehouse,
          baseShop: currentShop,
          baseWarehouse: currentWarehouse,
          reason,

          idempotencyKey,
        }),
      });
      setIdempotencyKey(uuid());
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشلت عملية التسوية';
      setError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50/50">
          <div>
            <h2 className="text-lg font-bold text-slate-800">تسوية المخزون</h2>
            <p className="text-sm text-slate-500 line-clamp-1">{product.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto">
          {error && (
            <div className="mb-6 flex items-center gap-2 p-3 text-rose-700 bg-rose-50 border border-rose-100 rounded-xl text-sm font-medium">
              <AlertCircle className="w-5 h-5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form id="adjust-form" onSubmit={handleSubmit} className="space-y-6">
            {/* Shop Stock */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700 flex justify-between">
                <span>مخزون المحل الفعلي</span>
                <span className="text-slate-500 font-normal">الدفتري: {currentShop}</span>
              </label>
              <div className="relative">
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={countedShop}
                  onChange={e => setCountedShop(e.target.value)}
                  onFocus={e => e.target.select()}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-lg font-bold text-slate-800"
                />
                <div className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold">
                  {shopDiff !== 0 && (
                    <span className={shopDiff > 0 ? 'text-emerald-600' : 'text-rose-600'}>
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
                <label className="text-sm font-bold text-slate-700 flex justify-between">
                  <span>مخزون المستودع الفعلي</span>
                  <span className="text-slate-500 font-normal">الدفتري: {currentWarehouse}</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={countedWarehouse}
                    onChange={e => setCountedWarehouse(e.target.value)}
                    onFocus={e => e.target.select()}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-lg font-bold text-slate-800"
                  />
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold">
                    {warehouseDiff !== 0 && (
                      <span className={warehouseDiff > 0 ? 'text-emerald-600' : 'text-rose-600'}>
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
              <label className="text-sm font-bold text-slate-700">سبب التسوية</label>
              <select
                value={reason}
                onChange={e => setReason(e.target.value)}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500"
              >
                <option value="تسوية دورية">تسوية دورية (جرد)</option>
                <option value="خطأ إدخال">تصحيح خطأ إدخال</option>
                <option value="هدر">تالف / هدر</option>
                <option value="استهلاك داخلي">استهلاك داخلي</option>
                <option value="أخرى">أخرى</option>
              </select>
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2.5 text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl font-bold transition-colors"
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
    </div>
  );
}
