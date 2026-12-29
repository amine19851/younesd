import React, { useState, useEffect, useRef } from 'react';
import {
  PlusCircle,
  Barcode,
  Tag,
  DollarSign,
  Package,
  Sparkles,
  Camera,
  Loader2,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { notify } from '../../../../shared/notify';
import * as ApiClient from '../../../../api/client';
import { ProductsAPI } from '../../../../api/client';
import { optimizeOcrImage } from '../../../../shared/utils/imageOptimizer';
import { enqueue } from '../../../../db/outbox';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';
import { uuid } from '../../../../lib/uuid';
import { logger } from '../../../../shared/utils/logger';
import { toCents } from '../../../../core/financial/money';
import { getAllProductBarcodes } from '../../../../shared/utils/scaleBarcode';
import { isTransientNetworkError } from '../../../../shared/utils/offlineMutation';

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
  const [imageUrl, setImageUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isScanningLabel, setIsScanningLabel] = useState(false);
  const [smartLookupHint, setSmartLookupHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);
  const ocrLabelInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBarcode(initialBarcode);
      setName(initialName);
      setSellPrice('');
      setBuyPrice('');
      setCategory('عام');
      setImageUrl('');
      setSmartLookupHint(null);
      setError(null);
      const timer = setTimeout(() => {
        if (initialName) {
          priceInputRef.current?.focus();
        } else {
          nameInputRef.current?.focus();
        }
      }, 50);

      let cancelled = false;
      const cleanBarcode = String(initialBarcode || '').trim();
      if (
        /^\d{8,14}$/.test(cleanBarcode) &&
        cleanBarcode !== '999999999' &&
        typeof ProductsAPI.smartLookupBarcode === 'function'
      ) {
        setIsLookingUp(true);
        ProductsAPI.smartLookupBarcode(cleanBarcode, true)
          .then(res => {
            if (cancelled || !res?.found) return;
            if (res.name) {
              setName(prev => (prev.trim() ? prev : res.name || ''));
            }
            if (res.categoryHint) {
              setCategory(prev => (prev === 'عام' ? res.categoryHint || 'عام' : prev));
            }
            if (res.imageUrl || res.url) {
              setImageUrl(res.imageUrl || res.url || '');
            }
            setSmartLookupHint('تم العثور على بيانات المنتج تلقائياً بالباركود');
          })
          .catch(() => {
            // best-effort silent lookup
          })
          .finally(() => {
            if (!cancelled) setIsLookingUp(false);
          });
      }

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  }, [isOpen, initialBarcode, initialName]);

  const handleLabelOcrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || typeof ApiClient.AiAPI?.scanProductLabel !== 'function') return;
    setIsScanningLabel(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read error'));
        reader.readAsDataURL(file);
      });
      const optimized = await optimizeOcrImage(dataUrl, { preset: 'label' });
      const res = await ApiClient.AiAPI.scanProductLabel(optimized.base64Data, optimized.mimeType);
      if (res?.success && res.data) {
        if (res.data.productName) {
          const fullName = [res.data.productName, res.data.netWeightOrVolume]
            .filter(Boolean)
            .join(' ')
            .trim();
          setName(fullName);
        }
        if (res.data.barcode && !barcode.trim()) {
          setBarcode(res.data.barcode);
        }
        if (res.data.suggestedCategory) {
          setCategory(res.data.suggestedCategory);
        }
        setSmartLookupHint('تمت قراءة ملصق المنتج بالذكاء الاصطناعي (OCR)');
        priceInputRef.current?.focus();
      } else {
        notify.warning('تعذر قراءة ملصق المنتج — يرجى إدخال البيانات يدوياً');
      }
    } catch {
      notify.warning('تعذر مسح الملصق حالياً');
    } finally {
      setIsScanningLabel(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const currentUser = useStore.getState().currentUser;
    const canQuickAdd = !currentUser?.role?.name || currentUser.role.name === 'admin';
    if (!canQuickAdd) {
      setError('صلاحية إضافة المنتجات متاحة للمدير فقط');
      posSounds.playError();
      return;
    }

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

    const trimmedBarcode = barcode.trim();
    if (trimmedBarcode) {
      const existingProducts = useStore.getState().products || [];
      const duplicateLocal = existingProducts.find(p =>
        getAllProductBarcodes(p).includes(trimmedBarcode)
      );
      if (duplicateLocal) {
        setError(`الباركود "${trimmedBarcode}" مستخدم بالفعل للمنتج "${duplicateLocal.name}"`);
        posSounds.playError();
        return;
      }
    }

    setIsSubmitting(true);
    setError(null);

    const opIdempotencyKey = uuid();
    const newProduct: Product = {
      id: `tmp_${uuid()}`,
      name: trimmedName,
      barcode: trimmedBarcode,
      sellPrice: numericSellPrice,
      sellPriceCents: toCents(numericSellPrice),
      buyPrice: numericBuyPrice,
      buyPriceCents: toCents(numericBuyPrice),
      category: category.trim() || 'عام',
      shopStock: 0,
      warehouseStock: 0,
      minStock: 5,
      unitType: 'piece',
      ...(imageUrl ? { imageUrl } : {}),
      metadata: {},
    };

    const productPayload = {
      ...newProduct,
      idempotencyKey: opIdempotencyKey,
    };

    try {
      const res = await ProductsAPI.create(productPayload);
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
      const errStatus = (err as { status?: number })?.status;
      const isNetworkDown = errStatus === 0 || isTransientNetworkError(err);
      if (!isNetworkDown) {
        setError(
          errStatus === 403
            ? 'صلاحية إضافة المنتجات متاحة للمدير فقط'
            : err instanceof Error
              ? err.message
              : 'تعذر إضافة المنتج — تحقق من البيانات المدخلة'
        );
        posSounds.playError();
        return;
      }
      logger.warn('Failed to create product online, queueing in outbox & saving locally', err);
      // Queue in outbox so server creates the product before any dependent offline checkout
      await enqueue({
        endpoint: '/api/products',
        method: 'POST',
        payload: productPayload,
        idempotencyKey: opIdempotencyKey,
        rollback: { type: 'product_create_optimistic', clientProductId: newProduct.id },
      });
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

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shadow-xs">
            <PlusCircle className="w-5 h-5" />
          </div>
          <div>
            <h3
              id="quick-add-title"
              className="font-black text-slate-800 dark:text-slate-100 text-base"
            >
              إضافة سريعة لصنف مجهول
            </h3>
            <p className="text-xs text-slate-400 font-mono">باركود: {barcode || 'بدون'}</p>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="p-5 space-y-4">
        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
            {error}
          </div>
        )}
        {(isLookingUp || smartLookupHint || imageUrl) && (
          <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {imageUrl ? (
                <img
                  src={(() => {
                    if (!imageUrl || imageUrl.startsWith('data:') || /^https?:\/\//i.test(imageUrl))
                      return imageUrl;
                    try {
                      const fn = (ApiClient as Record<string, unknown>).getAssetUrl;
                      if (typeof fn === 'function') return (fn as (s: string) => string)(imageUrl);
                    } catch {
                      // fallback when test mock omits getAssetUrl
                    }
                    return imageUrl;
                  })()}
                  alt={name || 'معاينة'}
                  className="w-10 h-10 rounded-lg object-contain bg-white border border-emerald-200 p-0.5 shrink-0"
                />
              ) : isLookingUp ? (
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600 shrink-0" />
              ) : (
                <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <span className="font-bold text-emerald-800 dark:text-emerald-200 truncate">
                {isLookingUp
                  ? 'جاري البحث الذكي عن بيانات وصورة الباركود...'
                  : smartLookupHint || 'تم تجهيز صورة المنتج'}
              </span>
            </div>
          </div>
        )}
        {/* Barcode field + Label OCR */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
              الباركود:
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={ocrLabelInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={e => void handleLabelOcrFile(e)}
              />
              <button
                type="button"
                disabled={isScanningLabel}
                onClick={() => ocrLabelInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold disabled:opacity-50"
              >
                {isScanningLabel ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Camera className="w-3 h-3" />
                )}
                <span>مسح الملصق بـ OCR</span>
              </button>
            </div>
          </div>
          <div className="relative">
            <input
              type="text"
              aria-label="الباركود"
              value={barcode}
              onChange={e => setBarcode(e.target.value)}
              className="w-full h-10 px-3 pl-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-mono text-xs focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
              placeholder="الباركود"
            />
            <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        {/* Product Name */}
        <div>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
            اسم المنتج (*):
          </label>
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
              className="w-full h-11 px-3 pl-9 rounded-xl border-2 border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-bold text-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none"
              placeholder="مثال: شوكولاتة ماكسي 100غ"
              required
            />
            <Tag className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        {/* Sell Price & Buy Price */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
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
                className="w-full h-11 px-3 pl-9 rounded-xl border-2 border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-black font-mono text-base focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 outline-none"
                placeholder="0"
                required
              />
              <DollarSign className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-1">
              سعر الشراء (اختياري):
            </label>
            <div className="relative">
              <input
                type="number"
                step="any"
                aria-label="سعر الشراء"
                value={buyPrice}
                onChange={e => setBuyPrice(e.target.value)}
                className="w-full h-11 px-3 pl-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-sm focus:border-slate-400 outline-none"
                placeholder="0"
              />
              <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>
        </div>

        {/* Category */}
        <div>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
            الفئة:
          </label>
          <div className="relative">
            <input
              type="text"
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full h-10 px-3 pl-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs focus:border-emerald-500 outline-none"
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
            className="px-5 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm transition-colors"
          >
            إلغاء (Esc)
          </button>
        </div>
      </form>
    </Modal>
  );
};
