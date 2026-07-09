import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import { X, Sparkles } from 'lucide-react';
import { notify } from '../../../shared/notify';
import { motion, AnimatePresence } from 'framer-motion';
import { useStore, type AppState } from '../../../store/useStore';
import type { Product } from '../../../shared/types';
import { ProductsAPI } from '../../../api/client';
import { uuid } from '../../../lib/uuid';
import { toCents, fromCents } from '../../../core/financial/money';

type ProductMetadata = Record<string, unknown> & { additionalBarcodes?: string[] };
type ProductFormData = {
  name: string;
  barcode: string;
  additionalBarcodes: string[];
  category: string;
  unitType: string;
  unitsPerPack: number;
  wholesaleBarcode: string;
  buyPrice: number | string;
  sellPrice: number | string;
  creditPrice: number | string;
  wholesalePrice: number | string;
  semiWholesalePrice: number | string;
  shopStock: number;
  warehouseStock: number;
  minStock: number;
  expiryDate: string;
  batchNo: string;
  imageUrl: string;
};

const toProductMetadata = (metadata: Product['metadata']): ProductMetadata => {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    return metadata as ProductMetadata;
  }
  return {};
};

const getAdditionalBarcodes = (metadata: Product['metadata']): string[] => {
  const additionalBarcodes = toProductMetadata(metadata).additionalBarcodes;
  return Array.isArray(additionalBarcodes)
    ? additionalBarcodes.filter((barcode): barcode is string => typeof barcode === 'string')
    : [];
};

interface ProductFormProps {
  isOpen: boolean;
  onClose: () => void;
  productId?: string | number | null;
  lang?: 'ar' | 'fr';
}

export function ProductForm({ isOpen, onClose, productId, lang = 'ar' }: ProductFormProps) {
  const products = useStore((state: AppState) => state.products);
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const [formData, setFormData] = useState<ProductFormData>({
    name: '',
    barcode: '',
    additionalBarcodes: [] as string[],
    category: 'مواد أساسية',
    unitType: 'piece',
    unitsPerPack: 1,
    wholesaleBarcode: '',
    buyPrice: 0,
    sellPrice: 0,
    creditPrice: 0,
    wholesalePrice: 0,
    semiWholesalePrice: 0,
    shopStock: 0,
    warehouseStock: 0,
    minStock: 10,
    expiryDate: '',
    batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
    imageUrl: '',
  });

  const [newBarcode, setNewBarcode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const addBarcode = () => {
    const trimmedBarcode = newBarcode.trim();
    if (!trimmedBarcode) return;
    if (
      !formData.additionalBarcodes.includes(trimmedBarcode) &&
      formData.barcode !== trimmedBarcode
    ) {
      setFormData((prev: ProductFormData) => ({
        ...prev,
        additionalBarcodes: [...prev.additionalBarcodes, trimmedBarcode],
      }));
    }
    setNewBarcode('');
  };

  const handleAddBarcode = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addBarcode();
    }
  };

  const removeBarcode = (barcodeToRemove: string) => {
    setFormData((prev: ProductFormData) => ({
      ...prev,
      additionalBarcodes: prev.additionalBarcodes.filter((b: string) => b !== barcodeToRemove),
    }));
  };

  const selectNumericInputOnFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.select();
  };

  const keepNumericSelectionOnMouseUp = (e: React.MouseEvent<HTMLInputElement>) => {
    e.preventDefault();
  };

  const computedTotalStock = Number(formData.shopStock || 0) + Number(formData.warehouseStock || 0);
  const stockStatusPreview =
    computedTotalStock === 0
      ? 'out'
      : computedTotalStock <= Number(formData.minStock || 0)
        ? 'low'
        : 'good';

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIdempotencyKey(`prod-submit-${uuid()}`);
    }
    if (productId) {
      const p = products.find((prod: Product) => prod.id === productId);
      if (p) {
        setFormData({
          name: p.name,
          barcode: p.barcode || '',
          additionalBarcodes: getAdditionalBarcodes(p.metadata),
          category: p.category,
          unitType: p.unitType || 'piece',
          unitsPerPack: p.unitsPerPack || 1,
          wholesaleBarcode: p.wholesaleBarcode || '',
          buyPrice: fromCents(p.buyPrice || 0),
          sellPrice: fromCents(p.sellPrice || 0),
          creditPrice: fromCents(p.creditPrice || 0),
          wholesalePrice: fromCents(p.wholesalePrice || 0),
          semiWholesalePrice: fromCents(p.semiWholesalePrice || 0),
          shopStock: p.shopStock || 0,
          warehouseStock: p.warehouseStock || 0,
          minStock: p.minStock || 10,
          expiryDate: p.expiryBatches?.[0]?.expiryDate || '',
          batchNo:
            p.expiryBatches?.[0]?.batchNo ||
            `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
          imageUrl: p.imageUrl || '',
        });
      }
    } else {
      setFormData({
        name: '',
        barcode: '',
        additionalBarcodes: [],
        category: 'مواد أساسية',
        unitType: 'piece',
        unitsPerPack: 1,
        wholesaleBarcode: '',
        buyPrice: 0,
        sellPrice: 0,
        creditPrice: 0,
        wholesalePrice: 0,
        semiWholesalePrice: 0,
        shopStock: 0,
        warehouseStock: 0,
        minStock: 10,
        expiryDate: '',
        batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
        imageUrl: '',
      });
    }
  }, [productId, products, isOpen]);

  const handleAIFill = () => {
    if (!formData.name) return;
    const name = formData.name.toLowerCase();
    let category = formData.category;
    let keyword = 'grocery';

    if (name.includes('حليب') || name.includes('ياغورت') || name.includes('جبن')) {
      category = 'ألبان';
      keyword = 'dairy,milk';
    } else if (name.includes('مشروب') || name.includes('عصير') || name.includes('ماء')) {
      category = 'مشروبات';
      keyword = 'beverage,juice';
    } else if (name.includes('قهوة') || name.includes('شاي')) {
      category = 'قهوة وشاي';
      keyword = 'coffee,tea';
    } else if (name.includes('بسكويت') || name.includes('شوكولاتة') || name.includes('حلوى')) {
      category = 'حلويات';
      keyword = 'snacks,biscuit';
    } else if (name.includes('شامبو') || name.includes('صابون') || name.includes('إيزيس')) {
      category = 'منظفات';
      keyword = 'soap,shampoo';
    }

    const seed = uuid();
    const imageUrl = `https://loremflickr.com/320/320/${keyword}/all?lock=${seed}`;

    setFormData({ ...formData, category, imageUrl });
  };
  const _handleAutoFetchImage = async () => {
    if (!formData.name) return;
    setIsFetchingImage(true);
    try {
      const res = await ProductsAPI.fetchTempImage(formData.name);
      if (res && res.url) {
        setFormData((prev: ProductFormData) => ({ ...prev, imageUrl: res.url }));
      }
    } catch {
      logger.error(err);
    } finally {
      setIsFetchingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);

    // Normalize and validate pricing before submit
    let bPrice = 0,
      sPrice = 0,
      wholesalePrice = 0,
      semiWholesalePrice = 0;
    try {
      bPrice = toCents(formData.buyPrice || 0);
      sPrice = toCents(formData.sellPrice || 0);
      if (sPrice > 0) {
        sPrice = Math.ceil(sPrice / 500) * 500;
      }
      wholesalePrice = formData.wholesalePrice ? toCents(formData.wholesalePrice) : 0;
      semiWholesalePrice = formData.semiWholesalePrice ? toCents(formData.semiWholesalePrice) : 0;
    } catch {
      notify.error(lang === 'ar' ? 'صيغة السعر غير صحيحة' : 'Invalid price format');
      setIsSubmitting(false);
      return;
    }

    if (bPrice < 0) {
      notify.warning(
        lang === 'ar'
          ? 'يجب أن يكون سعر الشراء أكبر من أو يساوي الصفر'
          : 'Purchase price must be >= 0'
      );
      setIsSubmitting(false);
      return;
    }

    if (
      bPrice >= 0 &&
      (sPrice <= bPrice ||
        (wholesalePrice > 0 && wholesalePrice <= bPrice) ||
        (semiWholesalePrice > 0 && semiWholesalePrice <= bPrice))
    ) {
      notify.warning(
        lang === 'ar'
          ? 'يجب أن تكون جميع أسعار البيع أكبر من سعر الشراء'
          : 'All sale prices must be greater than purchase price'
      );
      setIsSubmitting(false);
      return;
    }

    // Instead of mutating formData, we create a normalized version
    const normalizedFormData = {
      ...formData,
      sellPrice: sPrice,
      wholesalePrice: wholesalePrice || undefined,
      semiWholesalePrice: semiWholesalePrice || undefined,
      buyPrice: bPrice,
      creditPrice: undefined,
    };

    const totalStock = Number(formData.shopStock) + Number(formData.warehouseStock);

    if (productId) {
      // Edit mode
      const existing = products.find((p: Product) => p.id === productId);
      if (!existing) {
        setIsSubmitting(false);
        return;
      }

      const updated = {
        ...existing,
        ...normalizedFormData,
        metadata: {
          ...toProductMetadata(existing.metadata),
          additionalBarcodes: normalizedFormData.additionalBarcodes,
        },
        status: (totalStock === 0
          ? 'out'
          : totalStock <= Number(normalizedFormData.minStock)
            ? 'low'
            : 'good') as 'out' | 'low' | 'good',
      };

      try {
        const res = await ProductsAPI.update(productId, updated);
        if (res && res.product) {
          await upsertProduct(res.product); // Cache server truth!
        }
        onClose();
      } catch (err) {
        logger.error('Error updating product:', err);
        notify.error(
          lang === 'ar'
            ? 'فشل تحديث المنتج. تحقق من البيانات أو الاتصال بالخادم.'
            : 'Échec de la mise à jour du produit.'
        );
      } finally {
        setIsSubmitting(false);
      }
    } else {
      // Create mode
      const newId = `tmp_${uuid()}`;
      const item: Product & { idempotencyKey?: string } = {
        id: newId,
        idempotencyKey,
        barcode: normalizedFormData.barcode || '',
        wholesaleBarcode:
          normalizedFormData.wholesaleBarcode ||
          (normalizedFormData.barcode ? normalizedFormData.barcode + '-W' : ''),
        name: normalizedFormData.name,
        category: normalizedFormData.category,
        unitType: normalizedFormData.unitType,
        unitsPerPack: Number(normalizedFormData.unitsPerPack) || 1,
        buyPrice: bPrice,
        sellPrice: sPrice,
        creditPrice: undefined,
        wholesalePrice: wholesalePrice || undefined,
        semiWholesalePrice: semiWholesalePrice || undefined,
        shopStock: Number(normalizedFormData.shopStock),
        warehouseStock: Number(normalizedFormData.warehouseStock),
        minStock: Number(normalizedFormData.minStock),
        expiryBatches: normalizedFormData.expiryDate
          ? [
              {
                batchNo: normalizedFormData.batchNo,
                qty: totalStock,
                expiryDate: normalizedFormData.expiryDate,
              },
            ]
          : [],
        salesHistory: [],
        status: (totalStock === 0
          ? 'out'
          : totalStock <= Number(normalizedFormData.minStock)
            ? 'low'
            : 'good') as 'out' | 'low' | 'good',
        linkMargin: true,
        imageUrl: normalizedFormData.imageUrl || '',
        metadata: {
          additionalBarcodes: normalizedFormData.additionalBarcodes,
        },
      };

      try {
        const res = await ProductsAPI.create(item);
        if (res && res.product) {
          await upsertProduct(res.product); // Cache server truth!
        }
        onClose();
      } catch (err) {
        logger.error('Error saving new product:', err);
        notify.error(
          lang === 'ar'
            ? 'فشل حفظ المنتج. تحقق من البيانات أو الاتصال بالخادم.'
            : 'Échec de l’enregistrement du produit.'
        );
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
          onClick={onClose}
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          <div className="flex items-center justify-between p-6 border-b border-slate-100 bg-slate-50/50">
            <div>
              <h2 className="text-xl font-bold text-slate-800">
                {productId
                  ? lang === 'ar'
                    ? 'تعديل منتج'
                    : 'Modifier le produit'
                  : lang === 'ar'
                    ? 'إضافة منتج جديد'
                    : 'Nouveau produit'}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {lang === 'ar'
                  ? 'أدخل تفاصيل المنتج بدقة'
                  : 'Entrez les détails du produit avec précision'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form
            id="product-form"
            onSubmit={handleSubmit}
            className="p-6 overflow-y-auto custom-scrollbar bg-slate-50/30"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Column 1 */}
              <div className="space-y-6">
                {/* Basic Info */}
                <div className="space-y-5 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                  <div className="flex items-center gap-3 mb-2 border-b border-slate-50 pb-3">
                    <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
                      1
                    </div>
                    <h3 className="font-bold text-slate-800 text-lg">المعلومات الأساسية</h3>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        اسم المنتج <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={formData.name}
                          onChange={e => setFormData({ ...formData, name: e.target.value })}
                          placeholder="مثال: عصير برتقال 1 لتر"
                          className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-slate-800 font-medium"
                        />
                        <button
                          type="button"
                          onClick={handleAIFill}
                          className="px-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl hover:bg-indigo-100 transition-colors"
                          title="إكمال تلقائي ذكي للتصنيف"
                        >
                          <Sparkles className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          الباركود الرئيسي
                        </label>
                        <input
                          type="text"
                          value={formData.barcode}
                          onChange={e => setFormData({ ...formData, barcode: e.target.value })}
                          placeholder="مسح الباركود..."
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          باركود الكرتون
                        </label>
                        <input
                          type="text"
                          value={formData.wholesaleBarcode}
                          onChange={e =>
                            setFormData({ ...formData, wholesaleBarcode: e.target.value })
                          }
                          placeholder="مسح الباركود..."
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          التصنيف <span className="text-rose-500">*</span>
                        </label>
                        <select
                          value={formData.category}
                          onChange={e => setFormData({ ...formData, category: e.target.value })}
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all cursor-pointer font-medium text-slate-700"
                        >
                          {['مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات'].map(
                            c => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          الوحدة في الكرتون
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={formData.unitsPerPack}
                          onFocus={selectNumericInputOnFocus}
                          onMouseUp={keepNumericSelectionOnMouseUp}
                          onChange={e =>
                            setFormData({ ...formData, unitsPerPack: Number(e.target.value) })
                          }
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-medium"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Additional Barcodes */}
                <div className="space-y-4 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                  <h3 className="font-bold text-slate-800 text-sm">باركودات إضافية (اختياري)</h3>
                  <input
                    type="text"
                    value={newBarcode}
                    onChange={e => setNewBarcode(e.target.value)}
                    onKeyDown={handleAddBarcode}
                    placeholder="اضغط Enter لإضافة باركود..."
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                  />
                  {formData.additionalBarcodes && formData.additionalBarcodes.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-3">
                      {formData.additionalBarcodes.map((b, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-1.5 bg-indigo-50 text-indigo-700 border border-indigo-100 px-3 py-1.5 rounded-lg text-sm font-mono shadow-sm"
                        >
                          <span className="font-bold">{b}</span>
                          <button
                            type="button"
                            onClick={() => removeBarcode(b)}
                            className="text-indigo-400 hover:text-indigo-600 transition-colors ml-1 font-bold"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Expiry and Batch */}
                {!productId && (
                  <div className="space-y-4 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                    <h3 className="font-bold text-slate-800 text-sm">تواريخ وصلاحية</h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          تاريخ الصلاحية
                        </label>
                        <input
                          type="date"
                          value={formData.expiryDate}
                          onChange={e => setFormData({ ...formData, expiryDate: e.target.value })}
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          رقم الدفعة
                        </label>
                        <input
                          type="text"
                          disabled
                          value={formData.batchNo}
                          className="w-full px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-slate-400 font-mono text-sm cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Column 2 */}
              <div className="space-y-6">
                {/* Pricing */}
                <div className="space-y-5 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                  <div className="flex items-center gap-3 mb-2 border-b border-slate-50 pb-3">
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                      2
                    </div>
                    <h3 className="font-bold text-slate-800 text-lg">التسعير</h3>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        سعر الشراء (التكلفة) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        value={formData.buyPrice}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e => setFormData({ ...formData, buyPrice: e.target.value })}
                        className="w-full px-4 py-2.5 bg-rose-50/50 border border-rose-100 rounded-xl focus:ring-2 focus:ring-rose-500 outline-none transition-all font-semibold text-rose-700"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        سعر البيع (تجزئة) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        value={formData.sellPrice}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onBlur={() => {
                          try {
                            const val = toCents(formData.sellPrice || 0);
                            if (val > 0) {
                              const normalized = Math.ceil(val / 500) * 500;
                              setFormData({
                                ...formData,
                                sellPrice: fromCents(normalized),
                                wholesalePrice: fromCents(
                                  Math.round((normalized * 0.95) / 500) * 500
                                ),
                                semiWholesalePrice: fromCents(
                                  Math.round((normalized * 0.97) / 500) * 500
                                ),
                              });
                            }
                          } catch {
                            // ignore invalid format on blur
                          }
                        }}
                        onChange={e => {
                          setFormData({
                            ...formData,
                            sellPrice: e.target.value,
                          });
                        }}
                        className="w-full px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none transition-all font-bold text-emerald-700"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        سعر الجملة
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={formData.wholesalePrice}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e => setFormData({ ...formData, wholesalePrice: e.target.value })}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none transition-all font-medium text-slate-700"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        سعر نصف الجملة
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={formData.semiWholesalePrice}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e =>
                          setFormData({ ...formData, semiWholesalePrice: e.target.value })
                        }
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none transition-all font-medium text-slate-700"
                      />
                    </div>
                  </div>
                </div>

                {/* Stock */}
                <div className="space-y-5 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                  <div className="flex items-center gap-3 mb-2 border-b border-slate-50 pb-3">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                      3
                    </div>
                    <h3 className="font-bold text-slate-800 text-lg">المخزون</h3>
                  </div>

                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100 mb-2">
                    <span className="text-sm font-medium text-slate-600">إجمالي المخزون</span>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-lg text-slate-800">
                        {computedTotalStock.toLocaleString('en-US')}
                      </span>
                      {stockStatusPreview === 'out' && (
                        <span className="px-2 py-1 bg-rose-100 text-rose-700 text-xs font-bold rounded-lg shadow-sm">
                          نفد
                        </span>
                      )}
                      {stockStatusPreview === 'low' && (
                        <span className="px-2 py-1 bg-amber-100 text-amber-700 text-xs font-bold rounded-lg shadow-sm">
                          منخفض
                        </span>
                      )}
                      {stockStatusPreview === 'good' && (
                        <span className="px-2 py-1 bg-emerald-100 text-emerald-700 text-xs font-bold rounded-lg shadow-sm">
                          متوفر
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        مخزون المحل <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="number"
                        required
                        disabled={!!productId}
                        value={formData.shopStock}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e =>
                          setFormData({ ...formData, shopStock: Number(e.target.value) })
                        }
                        className={`w-full px-4 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none transition-all font-medium ${
                          productId
                            ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                            : 'bg-slate-50 text-slate-800'
                        }`}
                        title={productId ? 'استخدم تسوية الجرد لتعديل المخزون' : ''}
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        مخزون المخزن
                      </label>
                      <input
                        type="number"
                        disabled={!!productId}
                        value={formData.warehouseStock}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e =>
                          setFormData({ ...formData, warehouseStock: Number(e.target.value) })
                        }
                        className={`w-full px-4 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none transition-all font-medium ${
                          productId
                            ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                            : 'bg-slate-50 text-slate-800'
                        }`}
                        title={productId ? 'استخدم تسوية الجرد لتعديل المخزون' : ''}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      حد التنبيه (أدنى مستوى)
                    </label>
                    <input
                      type="number"
                      value={formData.minStock}
                      onFocus={selectNumericInputOnFocus}
                      onMouseUp={keepNumericSelectionOnMouseUp}
                      onChange={e => setFormData({ ...formData, minStock: Number(e.target.value) })}
                      className="w-full px-4 py-2.5 bg-amber-50/50 border border-amber-100 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none transition-all font-medium text-amber-800"
                    />
                  </div>
                </div>
              </div>
            </div>
          </form>

          <div className="p-6 border-t border-slate-100 bg-slate-50 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl font-medium text-slate-600 hover:bg-slate-200 transition-colors disabled:opacity-50"
            >
              {lang === 'ar' ? 'إلغاء' : 'Annuler'}
            </button>
            <button
              type="submit"
              form="product-form"
              disabled={isSubmitting}
              className="px-8 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-50 flex items-center gap-2"
            >
              {isSubmitting
                ? lang === 'ar'
                  ? 'جاري الحفظ...'
                  : 'Enregistrement...'
                : productId
                  ? lang === 'ar'
                    ? 'حفظ التعديلات'
                    : 'Enregistrer'
                  : lang === 'ar'
                    ? 'إضافة المنتج'
                    : 'Ajouter'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
