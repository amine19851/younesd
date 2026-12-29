import React, { useState } from 'react';
import {
  Save,
  Package,
  DollarSign,
  Plus,
  Trash2,
  Wand2,
  Edit3,
  AlertCircle,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { Product } from '../../../../shared/types';
import { useStore, type AppState } from '../../../../store/useStore';
import { notify } from '../../../../shared/notify';
import * as ApiClient from '../../../../api/client';
import { toCents } from '../../../../core/financial/money';
import {
  getAdditionalBarcodes as getProdAdditionalBarcodes,
  getAllProductBarcodes,
  toProductMetadata,
} from '../../../../shared/utils/scaleBarcode';

// ─── Helpers ──────────────────────────────────────────────────────────

const generateBarcode = () => {
  return Math.floor(10000000 + Math.random() * 90000000).toString();
};

// ─── Types ─────────────────────────────────────────────────────────────────────

type QuickEditFormData = {
  name: string;
  category: string;
  barcode: string;
  buyPrice: number;
  sellPrice: number;
  wholesalePrice: number | '';
  semiWholesalePrice: number | '';
  creditPrice: number | '';
  additionalBarcodes: string[];
  imageUrl: string;
};

interface QuickEditProductModalProps {
  product: Product;
  onClose: () => void;
  onSave: (updatedProduct: Product) => void;
}

// ─── Components ────────────────────────────────────────────────────────────

const FieldLabel = ({ children, optional }: { children: React.ReactNode; optional?: boolean }) => (
  <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
    {children}
    {optional && (
      <span className="font-normal text-slate-400 dark:text-slate-500 normal-case">(اختياري)</span>
    )}
  </label>
);

const TextInput = ({
  monospace,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { monospace?: boolean }) => (
  <input
    {...props}
    className={[
      'w-full bg-slate-50/50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-indigo-400 dark:focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 outline-none transition-all',
      monospace && 'font-mono',
    ]
      .filter(Boolean)
      .join(' ')}
  />
);

const PriceInput = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <div className="relative">
    <input
      type="number"
      min="0"
      step="0.01"
      {...props}
      className="w-full bg-slate-50/50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 pe-12 text-sm text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:border-indigo-400 dark:focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 outline-none transition-all"
    />
    <span className="absolute end-0 top-0 bottom-0 flex items-center px-3 text-xs font-bold text-slate-400 dark:text-slate-400 border-s border-slate-200 dark:border-slate-700 bg-slate-100/50 dark:bg-slate-750 rounded-e-xl pointer-events-none">
      دج
    </span>
  </div>
);

// ─── Main Component ────────────────────────────────────────────────────────────

export const QuickEditProductModal = ({ product, onClose, onSave }: QuickEditProductModalProps) => {
  const currentUser = useStore((state: AppState) => state.currentUser);
  const products = useStore((state: AppState) => state.products);
  const canEdit =
    !currentUser || currentUser.role?.name === 'admin' || currentUser.role?.name === 'manager';
  const [newBarcode, setNewBarcode] = useState('');
  const [initialData] = useState<QuickEditFormData>(() => ({
    name: product.name,
    category: product.category || '',
    barcode: product.barcode || '',
    buyPrice: product.buyPrice || 0,
    sellPrice: product.sellPrice || 0,
    wholesalePrice: product.wholesalePrice || '',
    semiWholesalePrice: product.semiWholesalePrice || '',
    creditPrice: product.creditPrice || '',
    additionalBarcodes: getProdAdditionalBarcodes(product),
    imageUrl: product.imageUrl || '',
  }));
  const [formData, setFormData] = useState<QuickEditFormData>(initialData);
  const [isFetchingImage, setIsFetchingImage] = useState(false);

  const handleSmartFetchImage = async () => {
    const query = (formData.name || '').trim();
    const barcode = (formData.barcode || '').trim();
    if (!query && !barcode) {
      notify.warning('أدخل الاسم أو الباركود أولاً');
      return;
    }
    setIsFetchingImage(true);
    try {
      const fetchTemp = ApiClient.ProductsAPI?.fetchTempImage;
      if (typeof fetchTemp !== 'function') return;
      const res = await fetchTemp(query || barcode, barcode || undefined);
      const resolvedUrl = res?.imageUrl || res?.url || '';
      if (resolvedUrl) {
        setFormData(prev => ({ ...prev, imageUrl: resolvedUrl }));
        notify.success('تم تحديث صورة المنتج بالباركود');
      } else {
        notify.warning('لم يتم العثور على صورة لهذا المنتج');
      }
    } catch {
      notify.warning('تعذر جلب الصورة حالياً');
    } finally {
      setIsFetchingImage(false);
    }
  };

  const isDirty = React.useMemo(() => {
    return JSON.stringify(formData) !== JSON.stringify(initialData);
  }, [formData, initialData]);

  const handleSafeClose = () => {
    if (isDirty) {
      void notify
        .confirm('هل أنت متأكد من الإغلاق؟ توجد تعديلات غير محفوظة ستفقد.')
        .then(confirmed => {
          if (confirmed) onClose();
        });
      return;
    }
    onClose();
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handlePriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value === '' ? '' : parseFloat(e.target.value) || 0;
    setFormData(prev => ({ ...prev, [e.target.name]: val }));
  };

  const handleAutoBarcode = () => {
    setFormData(prev => ({ ...prev, barcode: generateBarcode() }));
  };

  const addBarcode = () => {
    const trimmed = newBarcode.trim();
    if (!trimmed) return;
    if (formData.additionalBarcodes.includes(trimmed) || formData.barcode === trimmed) {
      notify.warning('هذا الباركود مضاف بالفعل لهذا المنتج.');
      return;
    }
    const conflict = products.find(
      p => String(p.id) !== String(product.id) && getAllProductBarcodes(p).includes(trimmed)
    );
    if (conflict) {
      notify.error(`الباركود "${trimmed}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }
    setFormData(prev => ({ ...prev, additionalBarcodes: [...prev.additionalBarcodes, trimmed] }));
    setNewBarcode('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const finalBarcode = formData.barcode.trim() || generateBarcode();

    const conflict = products.find(
      p => String(p.id) !== String(product.id) && getAllProductBarcodes(p).includes(finalBarcode)
    );
    if (conflict) {
      notify.error(`الباركود "${finalBarcode}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }

    const updatedMetadata = {
      ...toProductMetadata(product.metadata),
      additionalBarcodes: formData.additionalBarcodes,
    };

    const buyPriceVal = Number(formData.buyPrice) || 0;
    const sellPriceVal = Number(formData.sellPrice) || 0;
    const wholesalePriceVal =
      formData.wholesalePrice === '' ? 0 : Number(formData.wholesalePrice) || 0;
    const semiWholesalePriceVal =
      formData.semiWholesalePrice === '' ? 0 : Number(formData.semiWholesalePrice) || 0;
    const creditPriceVal = formData.creditPrice === '' ? 0 : Number(formData.creditPrice) || 0;

    onSave({
      ...product,
      name: formData.name,
      category: formData.category,
      barcode: finalBarcode,
      buyPrice: buyPriceVal,
      buyPriceCents: toCents(buyPriceVal),
      sellPrice: sellPriceVal,
      sellPriceCents: toCents(sellPriceVal),
      wholesalePrice: wholesalePriceVal,
      wholesalePriceCents: toCents(wholesalePriceVal),
      semiWholesalePrice: semiWholesalePriceVal,
      semiWholesalePriceCents: toCents(semiWholesalePriceVal),
      creditPrice: creditPriceVal,
      creditPriceCents: toCents(creditPriceVal),
      imageUrl: formData.imageUrl,
      metadata: updatedMetadata,
    });
  };

  return (
    <Modal
      isOpen={true}
      onClose={handleSafeClose}
      maxWidth="max-w-md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-100/80 dark:border-indigo-900/50">
            <Edit3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black leading-tight text-slate-800 dark:text-slate-100">
              تعديل سريع
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-400 font-bold mt-0.5 truncate max-w-[250px]">
              {product.name}
            </p>
          </div>
        </div>
      }
    >
      {/* Form */}
      <div className="flex-1 overflow-y-auto p-5">
        <form id="quick-edit-form" onSubmit={handleSubmit} className="space-y-5">
          {!canEdit && (
            <div className="flex items-center gap-2.5 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-xs font-bold rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>تنبيه: تعديل بيانات وأسعار المنتجات يتطلب صلاحية المدير أو المشرف.</span>
            </div>
          )}

          {/* Section 1: Info */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold border-b border-slate-100 dark:border-slate-800 pb-2">
              <Package className="w-4 h-4" /> <span>المعلومات الأساسية</span>
            </div>
            <div>
              <FieldLabel>اسم المنتج</FieldLabel>
              <TextInput name="name" value={formData.name} onChange={handleTextChange} required />
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <FieldLabel>الباركود</FieldLabel>
                <div className="flex gap-2">
                  <TextInput
                    name="barcode"
                    value={formData.barcode}
                    onChange={handleTextChange}
                    monospace
                    placeholder="اتركه فارغاً للتوليد"
                  />
                  <button
                    type="button"
                    onClick={handleAutoBarcode}
                    className="px-3 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-100 dark:border-indigo-900/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/80 transition-colors shrink-0"
                    title="توليد باركود تلقائي"
                  >
                    <Wand2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center gap-2.5 min-w-0">
                {formData.imageUrl ? (
                  <img
                    src={(() => {
                      const u = formData.imageUrl;
                      if (!u || u.startsWith('data:') || /^https?:\/\//i.test(u)) return u;
                      try {
                        const fn = (ApiClient as Record<string, unknown>).getAssetUrl;
                        if (typeof fn === 'function') return (fn as (s: string) => string)(u);
                      } catch {
                        // fallback when test mock omits getAssetUrl
                      }
                      return u;
                    })()}
                    alt={formData.name}
                    className="w-10 h-10 rounded-lg object-contain bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-500 flex items-center justify-center shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                )}
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 truncate">
                  {formData.imageUrl ? 'صورة المنتج جاهزة' : 'بدون صورة'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {formData.imageUrl && (
                  <button
                    type="button"
                    data-testid="quick-edit-clear-image-btn"
                    disabled={!canEdit || isFetchingImage}
                    onClick={() => setFormData(prev => ({ ...prev, imageUrl: '' }))}
                    title="حذف الصورة"
                    className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  data-testid="quick-edit-smart-image-btn"
                  disabled={!canEdit || isFetchingImage}
                  onClick={() => void handleSmartFetchImage()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                >
                  {isFetchingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>جلب صورة بالباركود</span>
                </button>
              </div>
            </div>
          </div>

          {/* Section 2: Prices */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold border-b border-slate-100 dark:border-slate-800 pb-2 pt-2">
              <DollarSign className="w-4 h-4" /> <span>الأسعار</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>سعر البيع</FieldLabel>
                <PriceInput
                  name="sellPrice"
                  value={formData.sellPrice}
                  onChange={handlePriceChange}
                  required
                  className="!border-emerald-200 dark:!border-emerald-800/80 !bg-emerald-50 dark:!bg-emerald-950/30 focus:!ring-emerald-100 dark:focus:!ring-emerald-900/40 font-bold text-emerald-700 dark:text-emerald-400"
                />
              </div>
              <div>
                <FieldLabel>سعر الشراء</FieldLabel>
                <PriceInput
                  name="buyPrice"
                  value={formData.buyPrice}
                  onChange={handlePriceChange}
                  required
                  className="!border-rose-200 dark:!border-rose-800/80 !bg-rose-50 dark:!bg-rose-950/30 text-rose-700 dark:text-rose-400"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel optional>جملة</FieldLabel>
                <PriceInput
                  name="wholesalePrice"
                  value={formData.wholesalePrice}
                  onChange={handlePriceChange}
                />
              </div>
              <div>
                <FieldLabel optional>نصف جملة</FieldLabel>
                <PriceInput
                  name="semiWholesalePrice"
                  value={formData.semiWholesalePrice}
                  onChange={handlePriceChange}
                />
              </div>
              <div>
                <FieldLabel optional>دَيْن</FieldLabel>
                <PriceInput
                  name="creditPrice"
                  value={formData.creditPrice}
                  onChange={handlePriceChange}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Extra Barcodes */}
          <div className="space-y-4 pt-2">
            <FieldLabel optional>باركودات إضافية</FieldLabel>
            <div className="flex gap-2">
              <TextInput
                value={newBarcode}
                onChange={e => setNewBarcode(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addBarcode())}
                monospace
                placeholder="أدخل باركود إضافي"
              />
              <button
                type="button"
                onClick={addBarcode}
                className="px-3 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {formData.additionalBarcodes.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {formData.additionalBarcodes.map(b => (
                  <div
                    key={b}
                    className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-lg text-xs font-mono"
                  >
                    {b}{' '}
                    <button
                      type="button"
                      onClick={() =>
                        setFormData(prev => ({
                          ...prev,
                          additionalBarcodes: prev.additionalBarcodes.filter(x => x !== b),
                        }))
                      }
                      className="text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex gap-3">
        <button
          type="submit"
          form="quick-edit-form"
          disabled={!canEdit}
          className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 rounded-xl font-bold shadow-md shadow-indigo-200 dark:shadow-none transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Save className="w-4 h-4" /> حفظ التعديلات
        </button>
        <button
          type="button"
          onClick={handleSafeClose}
          className="px-5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-[0.98] transition-all"
        >
          إلغاء
        </button>
      </div>
    </Modal>
  );
};
