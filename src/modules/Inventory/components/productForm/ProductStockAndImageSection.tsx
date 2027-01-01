import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Download, Loader2, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { UnifiedCameraCapture } from '../../../../shared/components/ocr/UnifiedCameraCapture';
import { formatBytesArabic, getBase64SizeInBytes } from '../../../../utils/imageCompression';
import * as ApiClient from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { FieldLabel, type ProductFormData } from './ProductFormPrimitives';

interface ProductStockAndImageSectionProps {
  productId?: string | number | null;
  formData: ProductFormData;
  setFormData: React.Dispatch<React.SetStateAction<ProductFormData>>;
  computedTotalStock: number;
  stockStatusPreview: string;
  negativeStockMode: string;
  negativeStockBlockFefo: boolean;
  onOpenStockOperations?: (productId?: string | number | null) => void;
  selectNumericInputOnFocus: (e: React.FocusEvent<HTMLInputElement>) => void;
  keepNumericSelectionOnMouseUp: (e: React.MouseEvent<HTMLInputElement>) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isCompressingImage: boolean;
  compressionStats: { savingsPercentage: number } | null;
  onImageFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onClearImage: () => void;
}

export function ProductStockAndImageSection({
  productId,
  formData,
  setFormData,
  computedTotalStock,
  stockStatusPreview,
  negativeStockMode,
  negativeStockBlockFefo,
  onOpenStockOperations,
  selectNumericInputOnFocus,
  keepNumericSelectionOnMouseUp,
  fileInputRef,
  isCompressingImage,
  compressionStats,
  onImageFileChange,
  onClearImage,
}: ProductStockAndImageSectionProps) {
  const [isSmartFetchingImage, setIsSmartFetchingImage] = useState(false);
  const [isImportingRemoteUrl, setIsImportingRemoteUrl] = useState(false);
  const [previewFailedUrl, setPreviewFailedUrl] = useState<string | null>(null);

  const isExternalHttpUrl = /^https?:\/\//i.test((formData.imageUrl || '').trim());
  const previewFailed = Boolean(previewFailedUrl && previewFailedUrl === formData.imageUrl);

  const handleImportRemoteImageUrl = async () => {
    const rawUrl = (formData.imageUrl || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) return;
    setIsImportingRemoteUrl(true);
    try {
      const importFn = ApiClient.ProductsAPI?.importRemoteImage;
      if (typeof importFn !== 'function') {
        notify.warning('ميزة استيراد الروابط الخارجية غير متاحة حالياً');
        return;
      }
      const res = await importFn(rawUrl);
      const localUrl = res?.imageUrl || res?.url || '';
      if (res?.success && localUrl) {
        setFormData(prev => ({ ...prev, imageUrl: localUrl }));
        setPreviewFailedUrl(null);
        notify.success('تم استيراد الصورة محلياً بصيغة WebP لتعمل أوفلاين');
      } else {
        notify.warning(res?.error || 'تعذر تحميل الصورة من الرابط المحدد');
      }
    } catch {
      notify.warning('تعذر استيراد الرابط الخارجي — تحقق من صحته أو ارفع الصورة من الجهاز');
    } finally {
      setIsImportingRemoteUrl(false);
    }
  };

  const handleSmartFetchImage = async () => {
    const query = (formData.name || '').trim();
    const barcode = (formData.barcode || '').trim();
    if (!query && !barcode) {
      notify.warning('أدخل اسم المنتج أو الباركود أولاً لجلب الصورة تلقائياً');
      return;
    }
    setIsSmartFetchingImage(true);
    try {
      const fetchTemp = ApiClient.ProductsAPI?.fetchTempImage;
      if (typeof fetchTemp !== 'function') {
        notify.warning('ميزة الجلب التلقائي غير متاحة حالياً');
        return;
      }
      const res = await fetchTemp(query || barcode, barcode || undefined);
      const resolvedUrl = res?.imageUrl || res?.url || '';
      if (resolvedUrl) {
        setFormData(prev => ({ ...prev, imageUrl: resolvedUrl }));
        notify.success('تم جلب صورة المنتج وضغطها بصيغة WebP بنجاح');
      } else {
        notify.warning('لم يتم العثور على صورة مناسبة لهذا المنتج');
      }
    } catch {
      notify.warning('تعذر جلب صورة للمنتج حالياً — تحقق من الاتصال أو جرّب الرفع اليدوي');
    } finally {
      setIsSmartFetchingImage(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-50 dark:border-slate-800/80">
        <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center text-sm font-black">
          4
        </div>
        <h3 className="font-bold text-slate-800 dark:text-slate-100">المخزون</h3>
      </div>

      <div className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-700">
        <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
          إجمالي المخزون
        </span>
        <div className="flex items-center gap-3">
          <motion.span
            key={computedTotalStock}
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="font-bold text-lg text-slate-800 dark:text-slate-100"
          >
            {computedTotalStock.toLocaleString('en-US')}
          </motion.span>
          {stockStatusPreview === 'negative' && (
            <span className="px-2 py-1 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-bold rounded-lg">
              مخزون بالسالب
            </span>
          )}
          {stockStatusPreview === 'out' && (
            <span className="px-2 py-1 bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-bold rounded-lg">
              نفد
            </span>
          )}
          {stockStatusPreview === 'low' && (
            <span className="px-2 py-1 bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs font-bold rounded-lg">
              منخفض
            </span>
          )}
          {stockStatusPreview === 'good' && (
            <span className="px-2 py-1 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold rounded-lg">
              متوفر
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel required>مخزون المحل</FieldLabel>
          <input
            type="number"
            required
            disabled={!!productId || formData.isComposite}
            value={formData.shopStock}
            onFocus={selectNumericInputOnFocus}
            onMouseUp={keepNumericSelectionOnMouseUp}
            onChange={e => setFormData({ ...formData, shopStock: Number(e.target.value) })}
            className={[
              'w-full px-4 py-2.5 border rounded-xl focus:ring-2 focus:ring-amber-100 focus:border-amber-400 outline-none transition-all font-medium text-sm',
              productId
                ? 'bg-slate-100 dark:bg-slate-850 text-slate-500 dark:text-slate-500 border-slate-200 dark:border-slate-700 cursor-not-allowed'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100',
            ].join(' ')}
            title={productId ? 'استخدم تسوية الجرد لتعديل المخزون' : ''}
          />
        </div>
        <div>
          <FieldLabel optional>مخزون المخزن</FieldLabel>
          <input
            type="number"
            disabled={!!productId || formData.isComposite}
            value={formData.warehouseStock}
            onFocus={selectNumericInputOnFocus}
            onMouseUp={keepNumericSelectionOnMouseUp}
            onChange={e => setFormData({ ...formData, warehouseStock: Number(e.target.value) })}
            className={[
              'w-full px-4 py-2.5 border rounded-xl focus:ring-2 focus:ring-amber-100 focus:border-amber-400 outline-none transition-all font-medium text-sm',
              productId
                ? 'bg-slate-100 dark:bg-slate-850 text-slate-500 dark:text-slate-500 border-slate-200 dark:border-slate-700 cursor-not-allowed'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100',
            ].join(' ')}
            title={productId ? 'استخدم تسوية الجرد لتعديل المخزون' : ''}
          />
        </div>
      </div>

      {productId && (
        <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/50 text-xs">
          <span className="text-amber-800 dark:text-amber-300 font-medium">
            تعديل أرصدة المخزون يتم رسمياً عبر عمليات الجرد والتسوية لضمان دقة الدفاتر.
          </span>
          {onOpenStockOperations && (
            <button
              type="button"
              onClick={() => onOpenStockOperations(productId)}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold rounded-lg transition-all flex items-center gap-1 shrink-0 shadow-sm"
            >
              تسوية الرصيد ↗
            </button>
          )}
        </div>
      )}

      <div>
        <FieldLabel>حد التنبيه (أدنى مستوى)</FieldLabel>
        <input
          type="number"
          value={formData.minStock}
          onFocus={selectNumericInputOnFocus}
          onMouseUp={keepNumericSelectionOnMouseUp}
          onChange={e => setFormData({ ...formData, minStock: Number(e.target.value) })}
          className="w-full px-4 py-2.5 bg-amber-50/50 dark:bg-amber-950/20 border border-amber-100 dark:border-amber-900/40 rounded-xl focus:ring-2 focus:ring-amber-100 focus:border-amber-400 outline-none transition-all font-medium text-amber-800 dark:text-amber-300 text-sm"
        />
      </div>

      <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1.5">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            id="product-allow-negative-stock"
            type="checkbox"
            checked={Boolean(formData.allowNegativeStock)}
            onChange={e => setFormData({ ...formData, allowNegativeStock: e.target.checked })}
            className="w-4 h-4 mt-0.5 text-amber-600 rounded border-slate-300 dark:border-slate-600"
          />
          <div className="flex-1">
            <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">
              السماح بالبيع بالسالب لهذا المنتج
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {negativeStockMode === 'off'
                ? 'ملاحظة: السياسة العامة في الإعدادات مغلقة حالياً، سيُفعّل هذا الإذن عند اختيار وضع «حسب المنتج».'
                : negativeStockMode === 'global'
                  ? 'الوضع العام مفعّل حالياً لجميع الأصناف — حفظ هذا الخيار يُبقي الإذن جاهزاً لوضع «حسب المنتج».'
                  : 'مفعّل على وضع «حسب المنتج» في إعدادات المتجر.'}
            </span>
            {negativeStockBlockFefo && formData.expiryDate && (
              <span className="block text-[11px] text-amber-700 dark:text-amber-300 font-bold mt-0.5">
                تنبيه: الأصناف ذات دفعات الصلاحية (FEFO) تبقى محمية حسب سياسة المتجر.
              </span>
            )}
          </div>
        </label>
      </div>

      <div>
        <FieldLabel optional>صورة المنتج</FieldLabel>
        <div className="space-y-3">
          <div className="flex gap-2 items-center">
            <input
              type="text"
              value={formData.imageUrl}
              onChange={e => setFormData({ ...formData, imageUrl: e.target.value })}
              placeholder="رابط الصورة (URL) أو ارفع ملف..."
              className="flex-1 px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all font-mono"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={onImageFileChange}
              className="hidden"
              id="product-image-upload"
              data-testid="product-image-upload"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isCompressingImage || isSmartFetchingImage}
              className="px-3 py-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900/50 rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/80 transition-colors flex items-center gap-1.5 text-xs font-bold shrink-0 disabled:opacity-50"
              title="رفع صورة من الجهاز"
              aria-label="رفع صورة من الجهاز"
            >
              {isCompressingImage ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                  <span>جاري الضغط...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>رفع</span>
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="smart-fetch-product-image-btn"
              onClick={() => void handleSmartFetchImage()}
              disabled={isCompressingImage || isSmartFetchingImage}
              className="px-3 py-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 rounded-xl hover:bg-emerald-100 dark:hover:bg-emerald-900/70 transition-colors flex items-center gap-1.5 text-xs font-bold shrink-0 disabled:opacity-50"
              title="جلب صورة ذكية بالباركود أو الاسم"
              aria-label="جلب صورة ذكية بالباركود"
            >
              {isSmartFetchingImage ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الجلب...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>جلب ذكي</span>
                </>
              )}
            </button>
          </div>

          {formData.imageUrl && (
            <div className="flex items-center gap-3 p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
              {!previewFailed && (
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
                  alt="معاينة صورة المنتج"
                  className="w-14 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex-shrink-0"
                  onError={() => setPreviewFailedUrl(formData.imageUrl)}
                />
              )}
              <div className="flex-1 min-w-0">
                {formData.imageUrl.startsWith('data:') ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        صورة محلية مضغوطة
                      </span>
                      {compressionStats && compressionStats.savingsPercentage > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 rounded">
                          وفر {compressionStats.savingsPercentage}%
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      الحجم المخزن: {formatBytesArabic(getBase64SizeInBytes(formData.imageUrl))}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate" dir="ltr">
                      {formData.imageUrl}
                    </p>
                    {previewFailed && (
                      <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                        تعذر عرض المعاينة (قد يكون الرابط خارجياً محجوباً بسياسة الأمان) — اضغط «حفظ
                        محلياً» لاستيرادها.
                      </p>
                    )}
                  </div>
                )}
              </div>
              {isExternalHttpUrl && (
                <button
                  type="button"
                  data-testid="import-remote-image-btn"
                  onClick={() => void handleImportRemoteImageUrl()}
                  disabled={isImportingRemoteUrl}
                  className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {isImportingRemoteUrl ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  حفظ محلياً
                </button>
              )}
              <button
                type="button"
                onClick={onClearImage}
                className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors shrink-0"
                title="حذف الصورة"
                aria-label="حذف الصورة"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface ProductOcrCaptureModalProps {
  ocrCaptureMode: 'label' | 'expiry';
  onCapture: (capturedDataUrl: string) => void | Promise<void>;
  onClose: () => void;
}

export function ProductOcrCaptureModal({
  ocrCaptureMode,
  onCapture,
  onClose,
}: ProductOcrCaptureModalProps) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
      dir="rtl"
    >
      <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl p-6 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <h3 className="font-black text-slate-800 dark:text-slate-100 text-base">
            {ocrCaptureMode === 'expiry'
              ? 'مسح تاريخ الصلاحية ورقم الدفعة (OCR)'
              : 'مسح عبوة المنتج بالذكاء الاصطناعي (OCR)'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <UnifiedCameraCapture
          onCapture={onCapture}
          onCancel={onClose}
          title={
            ocrCaptureMode === 'expiry'
              ? 'تصوير تاريخ الانتهاء (EXP / DLUO)'
              : 'تصوير عبوة المنتج أو ملصق الباركود'
          }
          description={
            ocrCaptureMode === 'expiry'
              ? 'وجه الكاميرا نحو منطقة تاريخ انتهاء الصلاحية ورقم الدفعة فقط'
              : 'وجه الكاميرا بوضوح نحو ملصق العبوة أو الباركود وتاريخ الصلاحية لاستخراج البيانات تلقائياً'
          }
          acceptPdf={false}
        />
      </div>
    </div>
  );
}
