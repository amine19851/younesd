import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { PlusCircle, X, Barcode, Tag, DollarSign, Package } from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { notify } from '../../../../shared/notify';
import { ProductsAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';
import { uuid } from '../../../../lib/uuid';
import { logger } from '../../../../shared/utils/logger';

export interface QuickAddProductModalProps {
  isOpen: boolean;
  initialBarcode: string;
  initialName?: string;
  onClose: () => void;
  onSuccess: (product: Product) => void;
}

export const QuickAddProductModal = ({
  isOpen,
  initialBarcode,
  initialName = '',
  onClose,
  onSuccess,
}: QuickAddProductModalProps) => {
  const [barcode, setBarcode] = useState(initialBarcode);
  const [name, setName] = useState(initialName);
  const [sellPrice, setSellPrice] = useState<string>('');
  const [buyPrice, setBuyPrice] = useState<string>('');
  const [category, setCategory] = useState('عام');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        if (initialName) {
          priceInputRef.current?.focus();
        } else {
          nameInputRef.current?.focus();
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isOpen, initialName]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('يرجى إدخال اسم المنتج');
      posSounds.playError();
      nameInputRef.current?.focus();
      return;
    }

    const numericSellPrice = parseFloat(sellPrice.replace(',', '.'));
    if (isNaN(numericSellPrice) || numericSellPrice <= 0) {
      setError('يرجى إدخال سعر بيع صحيح أكبر من 0');
      posSounds.playError();
      priceInputRef.current?.focus();
      return;
    }

    const numericBuyPrice = buyPrice ? parseFloat(buyPrice.replace(',', '.')) : 0;
    if (numericBuyPrice > numericSellPrice) {
      setError('سعر الشراء لا يمكن أن يكون أكبر من سعر البيع');
      posSounds.playError();
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const newProduct: Product = {
      id: `prod_${uuid()}`,
      name: trimmedName,
      barcode: barcode.trim(),
      sellPrice: Math.round(numericSellPrice),
      sellPriceCents: Math.round(numericSellPrice * 100),
      buyPrice: Math.round(numericBuyPrice),
      buyPriceCents: Math.round(numericBuyPrice * 100),
      category: category.trim() || 'عام',
      shopStock: 50,
      warehouseStock: 0,
      minStock: 5,
      unitType: 'piece',
      metadata: {},
    };

    try {
      const res = await ProductsAPI.create(newProduct);
      const createdProduct =
        res && res.success && res.product ? { ...newProduct, ...res.product } : newProduct;

      // Update store and local cache
      const upsert = useStore.getState().upsertProduct;
      if (upsert) {
        await upsert(createdProduct);
      }

      posSounds.playSuccess();
      notify.success(`تمت إضافة "${createdProduct.name}" بنجاح وإدراجه بالسلة`);
      onSuccess(createdProduct);
      onClose();
    } catch (err) {
      logger.warn('Failed to create product online, saving locally', err);
      // Fallback local persistence
      const upsert = useStore.getState().upsertProduct;
      if (upsert) {
        await upsert(newProduct);
      }
      posSounds.playSuccess();
      notify.success(`تمت إضافة "${newProduct.name}" محلياً وإدراجه بالسلة`);
      onSuccess(newProduct);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-add-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
        dir="rtl"
      >
        <motion.div
          initial={{ scale: 0.94, opacity: 0, y: 15 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.94, opacity: 0, y: 15 }}
          className="bg-white rounded-3xl w-full max-w-md text-right border border-slate-100 shadow-2xl relative overflow-hidden max-h-[90vh] flex flex-col pos-modal-container"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-5 pb-3 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shadow-xs">
                <PlusCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="quick-add-title" className="font-black text-slate-800 text-base">
                  إضافة سريعة لصنف مجهول
                </h3>
                <p className="text-xs text-slate-400 font-mono">باركود: {barcode || 'بدون'}</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={handleSubmit}
            noValidate
            className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4"
          >
            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {error}
              </div>
            )}
            {/* Barcode field */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">الباركود:</label>
              <div className="relative">
                <input
                  type="text"
                  aria-label="الباركود"
                  value={barcode}
                  onChange={e => setBarcode(e.target.value)}
                  className="w-full h-10 px-3 pl-9 rounded-xl border border-slate-200 text-slate-800 font-mono text-xs focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
                  placeholder="الباركود"
                />
                <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Product Name */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">اسم المنتج (*):</label>
              <div className="relative">
                <input
                  ref={nameInputRef}
                  type="text"
                  aria-label="اسم المنتج"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      priceInputRef.current?.focus();
                    }
                  }}
                  className="w-full h-11 px-3 pl-9 rounded-xl border-2 border-emerald-300 text-slate-900 font-bold text-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none"
                  placeholder="مثال: شوكولاتة ماكسي 100غ"
                  required
                />
                <Tag className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Sell Price & Buy Price */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  سعر البيع (دج) (*):
                </label>
                <div className="relative">
                  <input
                    ref={priceInputRef}
                    type="number"
                    step="any"
                    aria-label="سعر البيع"
                    value={sellPrice}
                    onChange={e => setSellPrice(e.target.value)}
                    className="w-full h-11 px-3 pl-9 rounded-xl border-2 border-emerald-300 text-slate-900 font-black font-mono text-base focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none"
                    placeholder="0"
                    required
                  />
                  <DollarSign className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">
                  سعر الشراء (اختياري):
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="any"
                    aria-label="سعر الشراء"
                    value={buyPrice}
                    onChange={e => setBuyPrice(e.target.value)}
                    className="w-full h-11 px-3 pl-9 rounded-xl border border-slate-200 text-slate-700 font-mono text-sm focus:border-slate-400 outline-none"
                    placeholder="0"
                  />
                  <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            </div>

            {/* Category */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">الفئة:</label>
              <div className="relative">
                <input
                  type="text"
                  value={category}
                  onChange={e => setCategory(e.target.value)}
                  className="w-full h-10 px-3 pl-9 rounded-xl border border-slate-200 text-slate-800 text-xs focus:border-emerald-500 outline-none"
                  placeholder="عام"
                />
                <Package className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-3">
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50"
              >
                <span>حفظ وإدراج بالسلة (Enter)</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 h-12 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm transition-colors"
              >
                إلغاء (Esc)
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default QuickAddProductModal;
