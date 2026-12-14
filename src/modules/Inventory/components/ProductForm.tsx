import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, Sparkles, Plus, Trash2, Loader2, Upload, AlertTriangle, Camera } from 'lucide-react';
import { notify } from '../../../shared/notify';
import { motion, AnimatePresence } from 'framer-motion';
import { useStore, type AppState } from '../../../store/useStore';
import type { Product, ProductPackTier } from '../../../shared/types';
import { ProductsAPI, AiAPI } from '../../../api/client';
import { UnifiedCameraCapture } from '../../../shared/components/ocr/UnifiedCameraCapture';
import { optimizeOcrImage } from '../../../shared/utils/imageOptimizer';
import { uuid } from '../../../lib/uuid';
import { toCents } from '../../../core/financial/money';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import {
  getAdditionalBarcodes as getProductAdditionalBarcodes,
  getPackTiers as getProductPackTiers,
  getAllProductBarcodes,
  toProductMetadata,
} from '../../../shared/utils/scaleBarcode';
import {
  compressImageFile,
  getBase64SizeInBytes,
  formatBytesArabic,
} from '../../../utils/imageCompression';

type ProductFormData = {
  name: string;
  barcode: string;
  additionalBarcodes: string[];
  packTiers: ProductPackTier[];
  taxRatePct: string;
  category: string;
  unitType: string;
  unitsPerPack: number;
  wholesaleBarcode: string;
  buyPrice: number | string;
  buyPriceCarton: number | string;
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
  isComposite: boolean;
  components: Array<{ productId: string | number; quantity: number }>;
  allowNegativeStock: boolean;
};

import { PRODUCT_CATEGORIES } from '../../../shared/constants/productCategories';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../constants';

// ─── Category chips ────────────────────────────────────────────────────────────

const CATEGORIES = PRODUCT_CATEGORIES;

const UNIT_TYPES = [
  { value: 'piece', label: 'قطعة' },
  { value: 'carton', label: 'كرتون' },
  { value: 'kilo', label: 'كيلو' },
  { value: 'liter', label: 'لتر' },
];

// ─── Margin badge ──────────────────────────────────────────────────────────────

const MarginBadge = ({ buyPrice, sellPrice }: { buyPrice: number; sellPrice: number }) => {
  if (!buyPrice || !sellPrice || buyPrice <= 0) return null;
  const margin = ((sellPrice - buyPrice) / buyPrice) * 100;
  const isNeg = margin < 0;
  const color = isNeg
    ? 'bg-red-100 text-red-600 border-red-200'
    : margin < 10
      ? 'bg-orange-100 text-orange-600 border-orange-200'
      : margin < 30
        ? 'bg-yellow-100 text-yellow-700 border-yellow-200'
        : 'bg-emerald-100 text-emerald-700 border-emerald-200';

  return (
    <motion.span
      key={Math.round(margin)}
      initial={{ scale: 0.85, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className={`inline-flex items-center gap-1 border text-xs font-bold px-2.5 py-1 rounded-full ${color}`}
    >
      {isNeg ? '▼' : '▲'} {Math.abs(margin).toFixed(1)}% هامش
    </motion.span>
  );
};

// ─── Shared input components ───────────────────────────────────────────────────

const FieldLabel = ({
  children,
  required,
  optional,
}: {
  children: React.ReactNode;
  required?: boolean;
  optional?: boolean;
}) => (
  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
    {children}
    {required && <span className="text-rose-500 mr-1">*</span>}
    {optional && (
      <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500 mr-1">
        (اختياري)
      </span>
    )}
  </label>
);

const PriceField = ({
  value,
  onChange,
  onFocus,
  onMouseUp,
  onBlur,
  required,
  className = '',
}: {
  value: number | string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => void;
  onMouseUp: (e: React.MouseEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  required?: boolean;
  className?: string;
}) => (
  <div className="relative">
    <input
      type="text"
      inputMode="decimal"
      required={required}
      value={value}
      onChange={onChange}
      onFocus={onFocus}
      onMouseUp={onMouseUp}
      onBlur={onBlur}
      className={[
        'w-full px-4 py-2.5 pe-14 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-sm',
        'outline-none transition-all duration-200',
        'focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:shadow-sm',
        'font-semibold',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
    <span className="absolute end-0 top-0 bottom-0 flex items-center px-3 text-xs font-bold text-slate-400 dark:text-slate-400 border-s border-slate-200 dark:border-slate-700 rounded-e-xl bg-slate-50 dark:bg-slate-800 pointer-events-none">
      دج
    </span>
  </div>
);

// ─── Main component ────────────────────────────────────────────────────────────

interface ProductFormProps {
  isOpen: boolean;
  onClose: () => void;
  productId?: string | number | null;
  lang?: 'ar' | 'fr';
  onOpenStockOperations?: (productId?: string | number | null) => void;
}

export function ProductForm({
  isOpen,
  onClose,
  productId,
  lang: _lang = 'ar',
  onOpenStockOperations,
}: ProductFormProps) {
  const products = useStore((state: AppState) => state.products);
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const storeSettings = useStore((state: AppState) => state?.settings);
  const negativeStockMode = storeSettings?.negativeStockMode ?? 'off';
  const negativeStockBlockFefo =
    storeSettings?.negativeStockBlockFefo === undefined
      ? true
      : Boolean(storeSettings.negativeStockBlockFefo);

  const [formData, setFormData] = useState<ProductFormData>({
    name: '',
    barcode: '',
    additionalBarcodes: [] as string[],
    packTiers: [] as ProductPackTier[],
    taxRatePct: '',
    category: 'مواد أساسية',
    unitType: 'piece',
    unitsPerPack: 1,
    wholesaleBarcode: '',
    buyPrice: 0,
    buyPriceCarton: 0,
    sellPrice: 0,
    creditPrice: 0,
    wholesalePrice: 0,
    semiWholesalePrice: 0,
    shopStock: 0,
    warehouseStock: 0,
    minStock: DEFAULT_LOW_STOCK_THRESHOLD,
    expiryDate: '',
    batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
    imageUrl: '',
    isComposite: false,
    components: [],
    allowNegativeStock: false,
  });

  useBarcodeScanner(scannedBarcode => {
    if (isOpen) {
      setFormData(prev => ({ ...prev, barcode: scannedBarcode }));
    }
  }, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handlePhoneScan = (event: Event) => {
      const detail = (event as CustomEvent<{ barcode?: string } | undefined>).detail;
      if (detail?.barcode) {
        setFormData(prev => ({ ...prev, barcode: detail.barcode as string }));
      }
    };
    window.addEventListener('phone_scan_barcode', handlePhoneScan);
    return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
  }, [isOpen]);

  const [newBarcode, setNewBarcode] = useState('');
  const [newPackTier, setNewPackTier] = useState<{
    label: string;
    units: string;
    barcode: string;
    unitPrice: string;
  }>({ label: '', units: '6', barcode: '', unitPrice: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [compressionStats, setCompressionStats] = useState<{
    originalSize: number;
    compressedSize: number;
    savingsPercentage: number;
  } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [showOcrCapture, setShowOcrCapture] = useState(false);
  const [ocrCaptureMode, setOcrCaptureMode] = useState<'label' | 'expiry'>('label');
  const [isScanningOcr, setIsScanningOcr] = useState(false);

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      notify.error('يرجى اختيار ملف صورة صالح');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      notify.error('حجم الصورة يجب ألا يتجاوز 5 ميجابايت');
      return;
    }

    try {
      setIsCompressingImage(true);
      const result = await compressImageFile(file, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.82,
        mimeType: 'image/jpeg',
      });

      if (result.dataUrl) {
        setFormData(prev => ({ ...prev, imageUrl: result.dataUrl }));
        if (result.savingsPercentage > 0) {
          setCompressionStats({
            originalSize: result.originalSize,
            compressedSize: result.compressedSize,
            savingsPercentage: result.savingsPercentage,
          });
          notify.success(
            `تم ضغط وتحسين الصورة بنجاح (وفر ${result.savingsPercentage}% من المساحة)`
          );
        } else {
          setCompressionStats(null);
        }
      }
    } catch (err) {
      logger.error('Failed to compress image:', err);
      // Fallback: direct FileReader in case of unexpected rejection
      const reader = new FileReader();
      reader.onload = event => {
        const dataUrl = event.target?.result as string;
        if (dataUrl) {
          setFormData(prev => ({ ...prev, imageUrl: dataUrl }));
        }
      };
      reader.readAsDataURL(file);
    } finally {
      setIsCompressingImage(false);
      e.target.value = '';
    }
  };

  const handleClearImage = () => {
    setFormData(prev => ({ ...prev, imageUrl: '' }));
    setCompressionStats(null);
  };

  const findConflictingProduct = (
    barcodeToCheck: string,
    currentId?: string | number | null
  ): Product | undefined => {
    if (!barcodeToCheck || !barcodeToCheck.trim()) return undefined;
    const clean = barcodeToCheck.trim();
    return products.find(p => {
      if (currentId && String(p.id) === String(currentId)) return false;
      return getAllProductBarcodes(p).includes(clean);
    });
  };

  const addPackTier = () => {
    const cleanBc = newPackTier.barcode.trim();
    const units = Math.round(Number(newPackTier.units));
    const unitPriceNum = newPackTier.unitPrice.trim() ? Number(newPackTier.unitPrice) : undefined;
    if (!cleanBc) {
      notify.warning('يرجى إدخال باركود الوحدة/العبوة');
      return;
    }
    if (!Number.isFinite(units) || units <= 1) {
      notify.warning('عدد الوحدات في العبوة يجب أن يكون أكبر من 1');
      return;
    }
    if (
      cleanBc === formData.barcode.trim() ||
      cleanBc === formData.wholesaleBarcode.trim() ||
      formData.additionalBarcodes.includes(cleanBc) ||
      formData.packTiers.some(t => t.barcode === cleanBc)
    ) {
      notify.warning('هذا الباركود مستخدم بالفعل ضمن نفس المنتج.');
      return;
    }
    const conflict = findConflictingProduct(cleanBc, productId);
    if (conflict) {
      notify.error(`باركود العبوة "${cleanBc}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }
    const tier: ProductPackTier = {
      barcode: cleanBc,
      label: newPackTier.label.trim() || `عبوة ×${units}`,
      units,
      ...(unitPriceNum !== undefined && Number.isFinite(unitPriceNum) && unitPriceNum > 0
        ? { unitPrice: unitPriceNum, unitPriceCents: toCents(unitPriceNum) }
        : {}),
    };
    setFormData(prev => ({ ...prev, packTiers: [...prev.packTiers, tier] }));
    setNewPackTier({ label: '', units: '6', barcode: '', unitPrice: '' });
  };

  const removePackTier = (bc: string) => {
    setFormData(prev => ({
      ...prev,
      packTiers: prev.packTiers.filter(t => t.barcode !== bc),
    }));
  };

  const addBarcode = () => {
    const trimmedBarcode = newBarcode.trim();
    if (!trimmedBarcode) return;
    if (
      formData.additionalBarcodes.includes(trimmedBarcode) ||
      formData.barcode === trimmedBarcode
    ) {
      notify.warning('هذا الباركود مضاف بالفعل لهذا المنتج.');
      return;
    }
    const conflict = findConflictingProduct(trimmedBarcode, productId);
    if (conflict) {
      notify.error(`الباركود "${trimmedBarcode}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }
    setFormData((prev: ProductFormData) => ({
      ...prev,
      additionalBarcodes: [...prev.additionalBarcodes, trimmedBarcode],
    }));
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
  const stockStatusPreview: 'negative' | 'out' | 'low' | 'good' =
    computedTotalStock < 0
      ? 'negative'
      : computedTotalStock === 0
        ? 'out'
        : computedTotalStock <= Number(formData.minStock || 0)
          ? 'low'
          : 'good';

  const lastInitKeyRef = useRef<string | null>(null);
  const [initialData, setInitialData] = useState<ProductFormData | null>(null);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!isOpen) {
      lastInitKeyRef.current = null;
      setInitialData(null);
      return;
    }

    const initKey = `${productId || 'new'}`;
    if (lastInitKeyRef.current === initKey) {
      return;
    }
    lastInitKeyRef.current = initKey;

    setIdempotencyKey(`prod-submit-${uuid()}`);

    let loadedInitialData: ProductFormData;
    if (productId) {
      const p = products.find((prod: Product) => prod.id === productId);
      if (p) {
        loadedInitialData = {
          name: p.name,
          barcode: p.barcode || '',
          additionalBarcodes: getProductAdditionalBarcodes(p),
          packTiers: getProductPackTiers(p),
          taxRatePct:
            toProductMetadata(p.metadata).taxRatePct !== undefined &&
            toProductMetadata(p.metadata).taxRatePct !== null
              ? String(toProductMetadata(p.metadata).taxRatePct)
              : '',
          isComposite: toProductMetadata(p.metadata).isComposite || false,
          components: toProductMetadata(p.metadata).components || [],
          category: p.category,
          unitType: p.unitType || 'piece',
          unitsPerPack: p.unitsPerPack || 1,
          wholesaleBarcode: p.wholesaleBarcode || '',
          buyPrice: Number(p.buyPrice || 0),
          buyPriceCarton: Number(p.buyPrice || 0) * (p.unitsPerPack || 1),
          sellPrice: Number(p.sellPrice || 0),
          creditPrice: Number(p.creditPrice || 0),
          wholesalePrice: Number(p.wholesalePrice || 0),
          semiWholesalePrice: Number(p.semiWholesalePrice || 0),
          shopStock: p.shopStock || 0,
          warehouseStock: p.warehouseStock || 0,
          minStock: p.minStock || DEFAULT_LOW_STOCK_THRESHOLD,
          expiryDate: p.expiryBatches?.[0]?.expiryDate || '',
          batchNo:
            p.expiryBatches?.[0]?.batchNo ||
            `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
          imageUrl: p.imageUrl || '',
          allowNegativeStock:
            p.allowNegativeStock === true || Number(p.allowNegativeStock || 0) === 1,
        };
      } else {
        loadedInitialData = {
          name: '',
          barcode: '',
          additionalBarcodes: [],
          packTiers: [],
          taxRatePct: '',
          isComposite: false,
          components: [],
          category: 'مواد أساسية',
          unitType: 'piece',
          unitsPerPack: 1,
          wholesaleBarcode: '',
          buyPrice: 0,
          buyPriceCarton: 0,
          sellPrice: 0,
          creditPrice: 0,
          wholesalePrice: 0,
          semiWholesalePrice: 0,
          shopStock: 0,
          warehouseStock: 0,
          minStock: DEFAULT_LOW_STOCK_THRESHOLD,
          expiryDate: '',
          batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
          imageUrl: '',
          allowNegativeStock: false,
        };
      }
    } else {
      loadedInitialData = {
        name: '',
        barcode: '',
        additionalBarcodes: [],
        packTiers: [],
        taxRatePct: '',
        isComposite: false,
        components: [],
        category: 'مواد أساسية',
        unitType: 'piece',
        unitsPerPack: 1,
        wholesaleBarcode: '',
        buyPrice: 0,
        buyPriceCarton: 0,
        sellPrice: 0,
        creditPrice: 0,
        wholesalePrice: 0,
        semiWholesalePrice: 0,
        shopStock: 0,
        warehouseStock: 0,
        minStock: DEFAULT_LOW_STOCK_THRESHOLD,
        expiryDate: '',
        batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
        imageUrl: '',
        allowNegativeStock: false,
      };
    }
    setFormData(loadedInitialData);
    setInitialData(loadedInitialData);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [isOpen, productId, products]);

  const isDirty = useMemo(() => {
    if (!initialData) return false;
    return JSON.stringify(formData) !== JSON.stringify(initialData);
  }, [formData, initialData]);

  const handleSafeClose = React.useCallback(async () => {
    if (isDirty) {
      const confirmed = await notify.confirm(
        'هل أنت متأكد من الإغلاق؟ توجد تعديلات غير محفوظة ستفقد.'
      );
      if (!confirmed) return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleSafeClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleSafeClose]);

  const handleAIFill = () => {
    if (!formData.name) return;
    const name = formData.name.toLowerCase();
    let category = formData.category;

    if (
      name.includes('حليب') ||
      name.includes('ياغورت') ||
      name.includes('جبن') ||
      name.includes('لبن') ||
      name.includes('زبدة') ||
      name.includes('كريم')
    ) {
      category = 'ألبان';
    } else if (
      name.includes('مشروب') ||
      name.includes('عصير') ||
      name.includes('ماء') ||
      name.includes('كوكا') ||
      name.includes('بيبسي') ||
      name.includes('حمود') ||
      name.includes('رامي')
    ) {
      category = 'مشروبات';
    } else if (
      name.includes('قهوة') ||
      name.includes('شاي') ||
      name.includes('نسكافيه') ||
      name.includes('بن')
    ) {
      category = 'قهوة وشاي';
    } else if (
      name.includes('بسكويت') ||
      name.includes('شوكولاتة') ||
      name.includes('حلوى') ||
      name.includes('كيك') ||
      name.includes('بيمو') ||
      name.includes('شيبس')
    ) {
      category = 'حلويات';
    } else if (
      name.includes('شامبو') ||
      name.includes('صابون') ||
      name.includes('إيزيس') ||
      name.includes('غسيل') ||
      name.includes('معجون') ||
      name.includes('ورق')
    ) {
      category = 'منظفات';
    } else if (
      name.includes('زيت') ||
      name.includes('سكر') ||
      name.includes('سميد') ||
      name.includes('طماطم') ||
      name.includes('مقرون') ||
      name.includes('طحين') ||
      name.includes('فرينة')
    ) {
      category = 'مواد أساسية';
    } else if (
      name.includes('لحم') ||
      name.includes('دجاج') ||
      name.includes('سكالوب') ||
      name.includes('كفتة')
    ) {
      category = 'مواد أساسية';
    }

    setFormData(prev => ({ ...prev, category }));
  };

  const handleOcrProductCapture = async (dataUrl: string) => {
    const mode = ocrCaptureMode;
    setShowOcrCapture(false);
    setIsScanningOcr(true);
    try {
      const optimized = await optimizeOcrImage(dataUrl, { preset: 'label' });
      if (mode === 'expiry') {
        if (typeof AiAPI.extractDate !== 'function') {
          notify.error('خدمة استخراج تاريخ الصلاحية غير متاحة حالياً.');
          return;
        }
        const expRes = await AiAPI.extractDate(optimized.base64Data, optimized.mimeType);
        if (expRes && expRes.success && expRes.data) {
          const { expiryDate, batchNumber } = expRes.data;
          setFormData(prev => ({
            ...prev,
            expiryDate: expiryDate || prev.expiryDate,
            batchNo: batchNumber || prev.batchNo,
          }));
          if (expiryDate || batchNumber) {
            notify.success('تم استخراج تاريخ الصلاحية ورقم الدفعة بنجاح عبر OCR');
          } else {
            notify.warning('لم يتم العثور على تاريخ صلاحية واضح في الصورة');
          }
        } else {
          notify.error(expRes?.error || 'تعذر قراءة تاريخ الصلاحية، يرجى المحاولة بصورة أوضح');
        }
        return;
      }

      const response = await AiAPI.scanProductLabel(optimized.base64Data, optimized.mimeType);

      if (response && response.success && response.data) {
        const data = response.data;
        setFormData(prev => {
          const next = { ...prev };
          if (data.productName) {
            const cleanName = data.productName.trim();
            const weight = data.netWeightOrVolume ? String(data.netWeightOrVolume).trim() : '';
            next.name =
              weight && !cleanName.toLowerCase().includes(weight.toLowerCase())
                ? `${cleanName} ${weight}`
                : cleanName;
          }
          if (data.barcode && !next.barcode) {
            next.barcode = data.barcode;
          } else if (data.barcode && next.barcode && data.barcode !== next.barcode) {
            if (!next.additionalBarcodes.includes(data.barcode)) {
              next.additionalBarcodes = [...next.additionalBarcodes, data.barcode];
            }
          }
          if (data.expiryDate) {
            next.expiryDate = data.expiryDate;
          }
          if (data.batchNumber) {
            next.batchNo = data.batchNumber;
          }
          if (data.suggestedCategory) {
            const catRaw = data.suggestedCategory.trim().toLowerCase();
            const match =
              CATEGORIES.find(c => c.label.toLowerCase() === catRaw) ||
              CATEGORIES.find(
                c =>
                  (catRaw.includes('غذائ') && c.label === 'مواد أساسية') ||
                  (catRaw.includes('تنظيف') && c.label === 'منظفات') ||
                  c.label.toLowerCase().includes(catRaw) ||
                  catRaw.includes(c.label.toLowerCase())
              );
            if (match) {
              next.category = match.label;
            }
          }
          if (
            !next.imageUrl &&
            optimized.dataUrl &&
            optimized.mimeType.startsWith('image/') &&
            optimized.dataUrl.startsWith('data:image/')
          ) {
            next.imageUrl = optimized.dataUrl;
          }
          return next;
        });
        notify.success('تم استخراج بيانات عبوة المنتج والصلاحية بنجاح عبر OCR');
      } else {
        notify.error(response?.error || 'تعذر التعرف على بيانات العبوة، يرجى المحاولة بصورة أوضح');
      }
    } catch (err) {
      logger.error('Product label OCR scan failed:', err);
      notify.error('حدث خطأ أثناء مسح عبوة المنتج بالذكاء الاصطناعي');
    } finally {
      setIsScanningOcr(false);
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
      bPrice = Number(formData.buyPrice || 0);
      sPrice = Number(formData.sellPrice || 0);
      wholesalePrice = formData.wholesalePrice ? Number(formData.wholesalePrice) : 0;
      semiWholesalePrice = formData.semiWholesalePrice ? Number(formData.semiWholesalePrice) : 0;
    } catch {
      notify.error('صيغة السعر غير صحيحة');
      setIsSubmitting(false);
      return;
    }

    if (bPrice < 0) {
      notify.warning('يجب أن يكون سعر الشراء أكبر من أو يساوي الصفر');
      setIsSubmitting(false);
      return;
    }

    // Validate barcode uniqueness before submit
    if (formData.barcode && formData.barcode.trim()) {
      const conflict = findConflictingProduct(formData.barcode, productId);
      if (conflict) {
        notify.error(
          `الباركود الرئيسي "${formData.barcode.trim()}" مستخدم بالفعل للمنتج: "${conflict.name}"`
        );
        setIsSubmitting(false);
        return;
      }
    }

    if (formData.wholesaleBarcode && formData.wholesaleBarcode.trim()) {
      const conflict = findConflictingProduct(formData.wholesaleBarcode, productId);
      if (conflict) {
        notify.error(
          `باركود الكرتون "${formData.wholesaleBarcode.trim()}" مستخدم بالفعل للمنتج: "${conflict.name}"`
        );
        setIsSubmitting(false);
        return;
      }
    }

    for (const b of formData.additionalBarcodes) {
      const conflict = findConflictingProduct(b, productId);
      if (conflict) {
        notify.error(`الباركود الإضافي "${b}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
        setIsSubmitting(false);
        return;
      }
    }

    for (const tier of formData.packTiers) {
      const conflict = findConflictingProduct(tier.barcode, productId);
      if (conflict) {
        notify.error(`باركود العبوة "${tier.barcode}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
        setIsSubmitting(false);
        return;
      }
    }

    // The frontend block for selling below buy price was removed
    const cPrice = Number(formData.creditPrice || 0);

    // Instead of mutating formData, we create a normalized version
    const normalizedFormData = {
      ...formData,
      sellPrice: sPrice,
      sellPriceCents: toCents(sPrice),
      creditPrice: cPrice || undefined,
      creditPriceCents: cPrice ? toCents(cPrice) : undefined,
      wholesalePrice: wholesalePrice || undefined,
      wholesalePriceCents: wholesalePrice ? toCents(wholesalePrice) : undefined,
      semiWholesalePrice: semiWholesalePrice || undefined,
      semiWholesalePriceCents: semiWholesalePrice ? toCents(semiWholesalePrice) : undefined,
      buyPrice: bPrice,
      buyPriceCents: toCents(bPrice),
    };

    const totalStock = Number(formData.shopStock) + Number(formData.warehouseStock);

    if (productId) {
      // Edit mode
      const existing = products.find((p: Product) => p.id === productId);
      if (!existing) {
        setIsSubmitting(false);
        return;
      }

      const existingBatches = Array.isArray(existing.expiryBatches) ? existing.expiryBatches : [];
      const firstBatchLoc =
        existingBatches[0]?.location ||
        (Number(formData.warehouseStock) > 0 && Number(formData.shopStock) === 0
          ? 'warehouse'
          : 'shop');
      const updatedExpiryBatches = normalizedFormData.expiryDate
        ? existingBatches.length > 1
          ? [
              {
                ...existingBatches[0],
                batchNo:
                  normalizedFormData.batchNo ||
                  existingBatches[0]?.batchNo ||
                  `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
                expiryDate: normalizedFormData.expiryDate,
              },
              ...existingBatches.slice(1),
            ]
          : [
              {
                batchNo:
                  normalizedFormData.batchNo ||
                  existingBatches[0]?.batchNo ||
                  `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
                qty: totalStock,
                expiryDate: normalizedFormData.expiryDate,
                location: firstBatchLoc,
              },
            ]
        : existingBatches;

      const updated = {
        ...existing,
        ...normalizedFormData,
        creditPrice: normalizedFormData.creditPrice,
        creditPriceCents: normalizedFormData.creditPriceCents,
        expiryBatches: updatedExpiryBatches,
        metadata: {
          ...toProductMetadata(existing.metadata),
          additionalBarcodes: normalizedFormData.additionalBarcodes,
          packTiers: normalizedFormData.packTiers,
          taxRatePct:
            normalizedFormData.taxRatePct.trim() !== ''
              ? Math.max(0, Math.min(100, Number(normalizedFormData.taxRatePct) || 0))
              : undefined,
          isComposite: normalizedFormData.isComposite,
          components: normalizedFormData.components,
        },
        allowNegativeStock: Boolean(normalizedFormData.allowNegativeStock),
        status: (totalStock <= 0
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
              const resForce = await ProductsAPI.update(productId, {
                ...updated,
                forcePrice: true,
              });
              if (resForce && resForce.product) {
                await upsertProduct(resForce.product);
              }
              onClose();
            } catch (forceErr) {
              logger.error('Error updating product (forced):', forceErr);
              notify.error('فشل التحديث.');
            }
          }
        } else {
          logger.error('Error updating product:', err);
          notify.error('فشل تحديث المنتج. تحقق من البيانات أو الاتصال بالخادم.');
        }
      } finally {
        setIsSubmitting(false);
      }
    } else {
      const newId = `tmp_${uuid()}`;
      const generatedBarcode = Math.floor(10000000 + Math.random() * 90000000).toString();
      const item: Product & { idempotencyKey?: string } = {
        id: newId,
        idempotencyKey,
        barcode: normalizedFormData.barcode?.trim() || generatedBarcode,
        wholesaleBarcode:
          normalizedFormData.wholesaleBarcode ||
          (normalizedFormData.barcode ? normalizedFormData.barcode + '-W' : ''),
        name: normalizedFormData.name,
        category: normalizedFormData.category,
        unitType: normalizedFormData.unitType,
        unitsPerPack: Number(normalizedFormData.unitsPerPack) || 1,
        buyPrice: bPrice,
        buyPriceCents: toCents(bPrice),
        sellPrice: sPrice,
        sellPriceCents: toCents(sPrice),
        creditPrice: normalizedFormData.creditPrice,
        creditPriceCents: normalizedFormData.creditPriceCents,
        wholesalePrice: wholesalePrice || undefined,
        wholesalePriceCents: wholesalePrice ? toCents(wholesalePrice) : undefined,
        semiWholesalePrice: semiWholesalePrice || undefined,
        semiWholesalePriceCents: semiWholesalePrice ? toCents(semiWholesalePrice) : undefined,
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
        allowNegativeStock: Boolean(normalizedFormData.allowNegativeStock),
        status: (totalStock <= 0
          ? 'out'
          : totalStock <= Number(normalizedFormData.minStock)
            ? 'low'
            : 'good') as 'out' | 'low' | 'good',
        linkMargin: true,
        imageUrl: normalizedFormData.imageUrl || '',
        metadata: {
          additionalBarcodes: normalizedFormData.additionalBarcodes,
          packTiers: normalizedFormData.packTiers,
          ...(normalizedFormData.taxRatePct.trim() !== ''
            ? {
                taxRatePct: Math.max(0, Math.min(100, Number(normalizedFormData.taxRatePct) || 0)),
              }
            : {}),
          isComposite: normalizedFormData.isComposite,
          components: normalizedFormData.components,
        },
      };

      try {
        const res = await ProductsAPI.create(item);
        if (res && res.product) {
          await upsertProduct(res.product); // Cache server truth!
        }
        onClose();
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
              const resForce = await ProductsAPI.create({ ...item, forcePrice: true });
              if (resForce && resForce.product) {
                await upsertProduct(resForce.product);
              }
              onClose();
            } catch (forceErr) {
              logger.error('Error saving new product (forced):', forceErr);
              notify.error('فشل الحفظ.');
            }
          }
        } else {
          logger.error('Error saving new product:', err);
          notify.error('فشل حفظ المنتج. تحقق من البيانات أو الاتصال بالخادم.');
        }
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  if (!isOpen) return null;

  // ── Computed margin for badge ──
  const buyNum = Number(formData.buyPrice) || 0;
  const sellNum = Number(formData.sellPrice) || 0;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" dir="rtl">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          onClick={handleSafeClose}
        />

        {/* Modal */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 16 }}
          transition={{ type: 'spring', stiffness: 360, damping: 30 }}
          className="relative w-full max-w-4xl bg-white dark:bg-slate-900 border border-transparent dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
          style={{ maxHeight: '92vh' }}
        >
          {/* ── Header ── */}
          <div
            className="px-6 py-5 flex items-center justify-between flex-shrink-0"
            style={{
              background: 'linear-gradient(135deg, hsl(245 55% 22%) 0%, hsl(270 50% 30%) 100%)',
            }}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-white/15 backdrop-blur flex items-center justify-center text-2xl shadow-lg">
                📦
              </div>
              <div>
                <p className="text-[11px] font-semibold text-white/50 uppercase tracking-widest">
                  {productId ? 'تعديل منتج' : 'إضافة منتج جديد'}
                </p>
                <h2 className="text-lg font-black text-white leading-tight">
                  {formData.name || 'منتج جديد'}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSafeClose}
              className="p-2 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-all"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* ── Body ── */}
          <form
            id="product-form"
            onSubmit={handleSubmit}
            className="flex-1 overflow-y-auto p-6 bg-slate-50/40 dark:bg-slate-950/50"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* ═══════════ العمود الأيمن ═══════════ */}
              <div className="space-y-5">
                {/* ── Section 1: المعلومات الأساسية ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-sm font-black">
                        1
                      </div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100">
                        المعلومات الأساسية
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOcrCaptureMode('label');
                        setShowOcrCapture(true);
                      }}
                      disabled={isScanningOcr}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white font-bold text-xs shadow-sm transition-all active:scale-95 disabled:opacity-50"
                      title="مسح وتصوير عبوة المنتج بالذكاء الاصطناعي لاستخراج الاسم والباركود وتاريخ الصلاحية"
                    >
                      {isScanningOcr ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      <span>{isScanningOcr ? 'جارٍ تحليل العبوة...' : 'مسح العبوة (OCR)'}</span>
                    </button>
                  </div>

                  {/* اسم المنتج */}
                  <div>
                    <FieldLabel required>اسم المنتج</FieldLabel>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        autoFocus
                        value={formData.name}
                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                        placeholder="مثال: عصير برتقال 1 لتر"
                        className="flex-1 px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 font-medium text-sm"
                      />
                      <button
                        type="button"
                        onClick={handleAIFill}
                        className="px-3 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900/50 rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/80 transition-colors"
                        title="إكمال تلقائي ذكي للتصنيف"
                      >
                        <Sparkles className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {/* التصنيف — chips */}
                  <div>
                    <FieldLabel required>التصنيف</FieldLabel>
                    <div className="flex flex-wrap gap-2">
                      {CATEGORIES.map(cat => (
                        <button
                          key={cat.label}
                          type="button"
                          onClick={() => setFormData({ ...formData, category: cat.label })}
                          className={[
                            'flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition-all duration-200',
                            formData.category === cat.label
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 ring-2 ring-indigo-100 dark:ring-indigo-900/40 shadow-sm'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600',
                          ].join(' ')}
                        >
                          <span>{cat.emoji}</span>
                          <span>{cat.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* نوع الوحدة — pills */}
                  <div className="grid grid-cols-1 gap-4">
                    <div>
                      <FieldLabel>نوع الوحدة</FieldLabel>
                      <div className="flex gap-1.5">
                        {UNIT_TYPES.map(u => (
                          <button
                            key={u.value}
                            type="button"
                            onClick={() => setFormData({ ...formData, unitType: u.value })}
                            className={[
                              'flex-1 py-2 rounded-lg text-xs font-bold border transition-all duration-200',
                              formData.unitType === u.value
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                                : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700',
                            ].join(' ')}
                          >
                            {u.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── Section 2: الباركودات ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="w-8 h-8 rounded-lg bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 flex items-center justify-center text-sm font-black">
                      2
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100">الباركودات</h3>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        يمكنك تمرير الماسح الضوئي وسيتم التقاط الباركود تلقائياً
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <FieldLabel>الباركود الرئيسي</FieldLabel>
                      <input
                        type="text"
                        value={formData.barcode}
                        onChange={e => setFormData({ ...formData, barcode: e.target.value })}
                        placeholder="مسح الباركود..."
                        className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all"
                      />
                    </div>
                    <div>
                      <FieldLabel optional>باركود الكرتون</FieldLabel>
                      <input
                        type="text"
                        value={formData.wholesaleBarcode}
                        onChange={e =>
                          setFormData({ ...formData, wholesaleBarcode: e.target.value })
                        }
                        placeholder="مسح الباركود..."
                        className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all"
                      />
                    </div>
                  </div>

                  {/* باركودات إضافية */}
                  <div>
                    <FieldLabel optional>باركودات إضافية</FieldLabel>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newBarcode}
                        onChange={e => setNewBarcode(e.target.value)}
                        onKeyDown={handleAddBarcode}
                        placeholder="اضغط Enter لإضافة باركود..."
                        className="flex-1 px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all"
                      />
                      <button
                        type="button"
                        onClick={addBarcode}
                        className="flex-shrink-0 bg-indigo-600 text-white p-2.5 rounded-xl hover:bg-indigo-700 active:scale-95 transition-all duration-150 shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>

                    {formData.additionalBarcodes.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        {formData.additionalBarcodes.map((b, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-1.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-800 px-3 py-1.5 rounded-lg text-xs font-mono shadow-sm"
                          >
                            <span className="font-bold">{b}</span>
                            <button
                              type="button"
                              onClick={() => removeBarcode(b)}
                              className="text-indigo-400 hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* تعدد وحدات القياس والعبوات الإضافية (Multi-UoM) */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    <FieldLabel optional>وحدات التعبئة الإضافية (حزمة / علبة / كرتون)</FieldLabel>
                    <div className="grid grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={newPackTier.label}
                        onChange={e => setNewPackTier(p => ({ ...p, label: e.target.value }))}
                        placeholder="التسمية (مثال: ربطة 6)"
                        className="col-span-3 px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
                      />
                      <input
                        type="number"
                        min="2"
                        value={newPackTier.units}
                        onChange={e => setNewPackTier(p => ({ ...p, units: e.target.value }))}
                        placeholder="الوحدات"
                        title="عدد الحبات داخل هذه العبوة"
                        className="col-span-2 px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-center font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
                      />
                      <input
                        type="text"
                        value={newPackTier.barcode}
                        onChange={e => setNewPackTier(p => ({ ...p, barcode: e.target.value }))}
                        placeholder="باركود العبوة..."
                        className="col-span-4 px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
                      />
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={newPackTier.unitPrice}
                        onChange={e => setNewPackTier(p => ({ ...p, unitPrice: e.target.value }))}
                        placeholder="سعر الحبة (دج)"
                        title="سعر الحبة داخل هذه العبوة (اختياري)"
                        className="col-span-2 px-2 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
                      />
                      <button
                        type="button"
                        onClick={addPackTier}
                        title="إضافة وحدة تعبئة"
                        className="col-span-1 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 flex items-center justify-center transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                    {formData.packTiers.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {formData.packTiers.map(tier => (
                          <div
                            key={tier.barcode}
                            className="flex items-center gap-2 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5 rounded-lg text-xs"
                          >
                            <span className="font-bold">📦 {tier.label}</span>
                            <span className="font-mono text-[11px] opacity-80">×{tier.units}</span>
                            <span className="font-mono text-[11px]">{tier.barcode}</span>
                            {tier.unitPrice ? (
                              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                                ({tier.unitPrice} دج/وحدة)
                              </span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => removePackTier(tier.barcode)}
                              className="text-amber-500 hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* ── Section: المنتج المركب ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="w-8 h-8 rounded-lg bg-fuchsia-50 dark:bg-fuchsia-950/60 text-fuchsia-600 dark:text-fuchsia-400 flex items-center justify-center text-sm font-black">
                      🍔
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100">
                        المنتج المركب (وجبات / تجميعات)
                      </h3>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        هل هذا المنتج يتكون من منتجات أخرى؟
                      </p>
                    </div>
                    <div className="flex-1 flex justify-end">
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={formData.isComposite}
                          onChange={e =>
                            setFormData({ ...formData, isComposite: e.target.checked })
                          }
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-slate-700 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-fuchsia-500"></div>
                      </label>
                    </div>
                  </div>

                  {formData.isComposite && (
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        <select
                          id="comp-select"
                          className="flex-1 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-sm outline-none focus:border-fuchsia-400"
                        >
                          <option value="">-- اختر مكوناً --</option>
                          {products
                            .filter(p => !productId || String(p.id) !== String(productId))
                            .map(p => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                        <input
                          id="comp-qty"
                          type="number"
                          min="0.1"
                          step="any"
                          placeholder="الكمية"
                          className="w-24 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-sm outline-none focus:border-fuchsia-400"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const selectEl = document.getElementById(
                              'comp-select'
                            ) as HTMLSelectElement | null;
                            const qtyEl = document.getElementById(
                              'comp-qty'
                            ) as HTMLInputElement | null;
                            const pId = selectEl?.value;
                            const pQty = parseFloat(qtyEl?.value || '0');

                            if (!pId) {
                              notify.warning('يرجى اختيار مكون أولاً');
                              return;
                            }
                            if (productId && String(pId) === String(productId)) {
                              notify.error('لا يمكن إضافة المنتج كمكون لنفسه!');
                              return;
                            }
                            if (pQty <= 0 || isNaN(pQty)) {
                              notify.warning('يرجى تحديد كمية صالحة أكبر من الصفر');
                              return;
                            }

                            const existingIdx = formData.components.findIndex(
                              c => String(c.productId) === String(pId)
                            );
                            let updatedComponents;
                            if (existingIdx >= 0) {
                              updatedComponents = [...formData.components];
                              const prevQty = updatedComponents[existingIdx]?.quantity || 0;
                              updatedComponents[existingIdx] = {
                                productId: pId,
                                quantity: parseFloat((prevQty + pQty).toFixed(3)),
                              };
                            } else {
                              updatedComponents = [
                                ...formData.components,
                                { productId: pId, quantity: pQty },
                              ];
                            }

                            setFormData({
                              ...formData,
                              components: updatedComponents,
                            });
                            if (selectEl) selectEl.value = '';
                            if (qtyEl) qtyEl.value = '';
                          }}
                          className="bg-fuchsia-100 dark:bg-fuchsia-950/60 text-fuchsia-700 dark:text-fuchsia-300 px-4 py-2 rounded-xl text-sm font-bold hover:bg-fuchsia-200 dark:hover:bg-fuchsia-900/60 transition-colors"
                        >
                          إضافة
                        </button>
                      </div>

                      {formData.components.length > 0 && (
                        <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-700 overflow-hidden mt-3">
                          {formData.components.map((c, i) => {
                            const p = products.find(
                              prod => String(prod.id) === String(c.productId)
                            );
                            return (
                              <div
                                key={i}
                                className="flex items-center justify-between p-3 border-b border-slate-100 dark:border-slate-700 last:border-0"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                                    {p ? p.name : 'Unknown'}
                                  </span>
                                  <span className="text-[10px] bg-slate-200 dark:bg-slate-700 px-2 py-0.5 rounded-full text-slate-600 dark:text-slate-300">
                                    × {c.quantity}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const newComps = [...formData.components];
                                    newComps.splice(i, 1);
                                    setFormData({ ...formData, components: newComps });
                                  }}
                                  className="text-rose-400 hover:text-rose-600 p-1"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* ── Section: تواريخ وصلاحية ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center text-sm font-black">
                        📅
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-800 dark:text-slate-100">
                          تواريخ وصلاحية
                        </h3>
                        {productId && (
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                            تعديل تاريخ الانتهاء ورقم الدفعة
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOcrCaptureMode('expiry');
                        setShowOcrCapture(true);
                      }}
                      disabled={isScanningOcr}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 font-bold text-xs transition-all active:scale-95 disabled:opacity-50"
                      title="تصوير تاريخ الصلاحية فقط"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>مسح الصلاحية</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <FieldLabel optional>تاريخ الصلاحية</FieldLabel>
                      <input
                        type="date"
                        value={formData.expiryDate}
                        onChange={e => setFormData({ ...formData, expiryDate: e.target.value })}
                        className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all text-sm"
                      />
                    </div>
                    <div>
                      <FieldLabel optional>رقم الدفعة</FieldLabel>
                      <input
                        type="text"
                        value={formData.batchNo}
                        onChange={e => setFormData({ ...formData, batchNo: e.target.value })}
                        placeholder="رقم الدفعة..."
                        className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 font-mono text-sm focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* ═══════════ العمود الأيسر ═══════════ */}
              <div className="space-y-5">
                {/* ── Section 3: التسعير ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-sm font-black">
                        3
                      </div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100">التسعير</h3>
                    </div>
                    <MarginBadge buyPrice={buyNum} sellPrice={sellNum} />
                  </div>

                  {/* سعر الشراء + البيع */}
                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <FieldLabel>الوحدات في الكرتون</FieldLabel>
                      <input
                        type="number"
                        min="1"
                        value={formData.unitsPerPack}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        onChange={e => {
                          const units = Number(e.target.value) || 1;
                          setFormData({
                            ...formData,
                            unitsPerPack: units,
                            buyPriceCarton: parseFloat(
                              ((Number(formData.buyPrice) || 0) * units).toFixed(2)
                            ),
                          });
                        }}
                        className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 outline-none transition-all font-medium text-sm"
                      />
                    </div>
                    <div>
                      <FieldLabel required>سعر الشراء (التكلفة)</FieldLabel>
                      <PriceField
                        value={formData.buyPrice}
                        onChange={e => {
                          const val = e.target.value;
                          setFormData({
                            ...formData,
                            buyPrice: val,
                            buyPriceCarton: parseFloat(
                              ((Number(val) || 0) * (formData.unitsPerPack || 1)).toFixed(2)
                            ),
                          });
                        }}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        required
                        className="text-rose-700 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/30 border-rose-100 dark:border-rose-900/40 focus:border-rose-400 focus:ring-rose-100"
                      />
                    </div>
                    <div>
                      <FieldLabel>سعر الكرتونة</FieldLabel>
                      <PriceField
                        value={formData.buyPriceCarton}
                        onChange={e => {
                          const cartonVal = e.target.value;
                          const units = formData.unitsPerPack || 1;
                          setFormData({
                            ...formData,
                            buyPriceCarton: cartonVal,
                            buyPrice:
                              cartonVal === ''
                                ? ''
                                : parseFloat((Number(cartonVal) / units).toFixed(2)),
                          });
                        }}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                        className="text-rose-800 dark:text-rose-300 bg-rose-50/50 dark:bg-rose-950/30 border-rose-100 dark:border-rose-900/40 focus:border-rose-400 focus:ring-rose-100"
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel required>سعر البيع (تجزئة)</FieldLabel>
                    <PriceField
                      value={formData.sellPrice}
                      onChange={e => setFormData({ ...formData, sellPrice: e.target.value })}
                      onFocus={selectNumericInputOnFocus}
                      onMouseUp={keepNumericSelectionOnMouseUp}
                      onBlur={() => {
                        try {
                          const val = Number(formData.sellPrice || 0);
                          if (val > 0 && !formData.wholesalePrice && !formData.semiWholesalePrice) {
                            setFormData(prev => ({
                              ...prev,
                              wholesalePrice: Math.round((val * 0.95) / 5) * 5,
                              semiWholesalePrice: Math.round((val * 0.97) / 5) * 5,
                            }));
                          }
                        } catch {
                          // ignore invalid format on blur
                        }
                      }}
                      required
                      className="text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 focus:border-emerald-400 focus:ring-emerald-100 font-bold"
                    />
                  </div>

                  {buyNum > 0 && sellNum > 0 && sellNum < buyNum && (
                    <div className="flex items-center gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span>
                        تنبيه: سعر البيع أقل من سعر التكلفة (خسارة {(buyNum - sellNum).toFixed(0)}{' '}
                        د.ج لكل قطعة)! سيُطلب تأكيد الحفظ.
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      أسعار اختيارية
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const val = Number(formData.sellPrice || 0);
                        if (val > 0) {
                          setFormData(prev => ({
                            ...prev,
                            wholesalePrice: Math.round((val * 0.95) / 5) * 5,
                            semiWholesalePrice: Math.round((val * 0.97) / 5) * 5,
                          }));
                          notify.success('تم احتساب أسعار الجملة ونصف الجملة تلقائياً بنجاح.');
                        } else {
                          notify.warning('يرجى إدخال سعر البيع أولاً.');
                        }
                      }}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-100 dark:border-indigo-800 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 shadow-sm"
                      title="احتساب أسعار الجملة ونصف الجملة تلقائياً"
                    >
                      ⚡ احتساب أسعار الجملة تلقائياً
                    </button>
                  </div>

                  {/* أسعار اختيارية */}
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <FieldLabel optional>جملة</FieldLabel>
                      <PriceField
                        value={formData.wholesalePrice}
                        onChange={e => setFormData({ ...formData, wholesalePrice: e.target.value })}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                      />
                    </div>
                    <div>
                      <FieldLabel optional>نصف جملة</FieldLabel>
                      <PriceField
                        value={formData.semiWholesalePrice}
                        onChange={e =>
                          setFormData({ ...formData, semiWholesalePrice: e.target.value })
                        }
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                      />
                    </div>
                    <div>
                      <FieldLabel optional>دَيْن</FieldLabel>
                      <PriceField
                        value={formData.creditPrice}
                        onChange={e => setFormData({ ...formData, creditPrice: e.target.value })}
                        onFocus={selectNumericInputOnFocus}
                        onMouseUp={keepNumericSelectionOnMouseUp}
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel optional>نسبة الضريبة المخصصة للمنتج (% TVA)</FieldLabel>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="افتراضي (إعدادات المتجر)"
                      value={formData.taxRatePct}
                      onChange={e => setFormData({ ...formData, taxRatePct: e.target.value })}
                      className="w-full max-w-xs px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-800 dark:text-slate-100"
                      dir="ltr"
                    />
                  </div>
                </div>

                {/* ── Section 4: المخزون ── */}
                <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-50 dark:border-slate-800/80">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center text-sm font-black">
                      4
                    </div>
                    <h3 className="font-bold text-slate-800 dark:text-slate-100">المخزون</h3>
                  </div>

                  {/* مؤشر المخزون */}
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
                        onChange={e =>
                          setFormData({ ...formData, shopStock: Number(e.target.value) })
                        }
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
                        onChange={e =>
                          setFormData({ ...formData, warehouseStock: Number(e.target.value) })
                        }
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

                  {/* السماح بالبيع بالسالب على مستوى المنتج */}
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        id="product-allow-negative-stock"
                        type="checkbox"
                        checked={Boolean(formData.allowNegativeStock)}
                        onChange={e =>
                          setFormData({ ...formData, allowNegativeStock: e.target.checked })
                        }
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

                  {/* صورة المنتج */}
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
                          onChange={handleImageFileChange}
                          className="hidden"
                          id="product-image-upload"
                          data-testid="product-image-upload"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={isCompressingImage}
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
                      </div>

                      {formData.imageUrl && (
                        <div className="flex items-center gap-3 p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
                          <img
                            src={formData.imageUrl}
                            alt="معاينة صورة المنتج"
                            className="w-14 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex-shrink-0"
                            onError={e => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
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
                                  الحجم المخزن:{' '}
                                  {formatBytesArabic(getBase64SizeInBytes(formData.imageUrl))}
                                </p>
                              </div>
                            ) : (
                              <p
                                className="text-xs text-slate-500 dark:text-slate-400 truncate"
                                dir="ltr"
                              >
                                {formData.imageUrl}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={handleClearImage}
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
              </div>
            </div>
          </form>

          {/* ── Footer ── */}
          <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex justify-end gap-3 flex-shrink-0">
            <button
              type="button"
              onClick={handleSafeClose}
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 active:scale-[0.97] transition-all duration-200 disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              form="product-form"
              disabled={isSubmitting}
              className="px-8 py-2.5 rounded-xl text-sm font-black text-white shadow-md shadow-indigo-200 dark:shadow-none transition-all duration-200 hover:shadow-lg hover:shadow-indigo-300 active:scale-[0.97] disabled:opacity-50 flex items-center gap-2"
              style={{
                background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
              }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  جاري الحفظ...
                </>
              ) : productId ? (
                'حفظ التعديلات'
              ) : (
                'إضافة المنتج'
              )}
            </button>
          </div>
        </motion.div>

        {showOcrCapture && (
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
                  onClick={() => setShowOcrCapture(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <UnifiedCameraCapture
                onCapture={handleOcrProductCapture}
                onCancel={() => setShowOcrCapture(false)}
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
        )}
      </div>
    </AnimatePresence>
  );
}
