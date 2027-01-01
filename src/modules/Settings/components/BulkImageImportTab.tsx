import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Sparkles,
  StopCircle,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch, ProductsAPI } from '../../../api/client';
import { getAllProductBarcodes } from '../../../shared/utils/scaleBarcode';
import { useStore } from '../../../store/useStore';
import type { Product } from '../../../shared/types';

export const BULK_IMAGE_CHUNK_SIZE = 40;
const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;
const MAX_SINGLE_IMAGE_BYTES = 5 * 1024 * 1024;

export type ImageMatchType = 'barcode' | 'name' | 'manual' | 'unmatched';

export interface BulkImageMatchRow {
  id: string;
  file: File;
  baseName: string;
  productId: string;
  matchType: ImageMatchType;
  confidence: number;
}

interface BulkUploadServerItemResult {
  file: string;
  matchedProduct?: string;
  matchedProductId?: string | number;
  matchType?: string;
  status: 'success' | 'failed' | 'unmatched';
  imageUrl?: string;
  error?: string;
}

export function normalizeImageMatchText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const gram = a.slice(i, i + 2);
    bigrams.set(gram, (bigrams.get(gram) || 0) + 1);
  }
  let intersections = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const gram = b.slice(i, i + 2);
    const count = bigrams.get(gram) || 0;
    if (count > 0) {
      bigrams.set(gram, count - 1);
      intersections++;
    }
  }
  return (2 * intersections) / (a.length - 1 + (b.length - 1));
}

export function matchImageFilesToProducts(files: File[], products: Product[]): BulkImageMatchRow[] {
  const activeProducts = products.filter(
    p => p && p.status !== 'deleted' && p.status !== 'archived'
  );
  const barcodeMap = new Map<string, Product>();
  const normalizedProducts: Array<{ product: Product; normName: string }> = [];

  for (const product of activeProducts) {
    for (const code of getAllProductBarcodes(product)) {
      const clean = code.trim();
      if (clean && !barcodeMap.has(clean)) {
        barcodeMap.set(clean, product);
      }
    }
    const normName = normalizeImageMatchText(product.name);
    if (normName) {
      normalizedProducts.push({ product, normName });
    }
  }

  return files.map((file, idx) => {
    const baseName = file.name.replace(/\.[^.]+$/, '').trim();
    const rowId = `${file.name}-${file.size}-${idx}`;

    // 1. Exact barcode match (primary, wholesale, additional, pack tiers)
    if (baseName && barcodeMap.has(baseName)) {
      const matched = barcodeMap.get(baseName)!;
      return {
        id: rowId,
        file,
        baseName,
        productId: String(matched.id),
        matchType: 'barcode',
        confidence: 1,
      };
    }

    // 2. Normalized exact / fuzzy name match
    const normBase = normalizeImageMatchText(baseName);
    if (normBase && normalizedProducts.length > 0) {
      let bestProduct: Product | null = null;
      let bestScore = 0;
      for (const candidate of normalizedProducts) {
        if (candidate.normName === normBase) {
          bestProduct = candidate.product;
          bestScore = 1;
          break;
        }
        const score = diceCoefficient(normBase, candidate.normName);
        if (score > bestScore) {
          bestScore = score;
          bestProduct = candidate.product;
        }
      }
      if (bestProduct && bestScore >= 0.45) {
        return {
          id: rowId,
          file,
          baseName,
          productId: String(bestProduct.id),
          matchType: 'name',
          confidence: bestScore,
        };
      }
    }

    return {
      id: rowId,
      file,
      baseName,
      productId: '',
      matchType: 'unmatched',
      confidence: 0,
    };
  });
}

export default function BulkImageImportTab() {
  const products = useStore(state => state.products);
  const activeProducts = useMemo(
    () => products.filter(p => p && p.status !== 'deleted' && p.status !== 'archived'),
    [products]
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<BulkImageMatchRow[]>([]);
  const [filter, setFilter] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [uploadSummary, setUploadSummary] = useState<{
    succeeded: number;
    failed: number;
    unmatched: number;
    errors: string[];
  } | null>(null);
  const [autoFetchState, setAutoFetchState] = useState<{
    running: boolean;
    current: number;
    total: number;
    succeeded: number;
    failed: number;
    cancelled: boolean;
    lastProductName?: string;
  } | null>(null);
  const [isStartingAutoFetch, setIsStartingAutoFetch] = useState(false);

  const missingImagesCount = useMemo(
    () => activeProducts.filter(p => !p.imageUrl || !String(p.imageUrl).trim()).length,
    [activeProducts]
  );

  useEffect(() => {
    if (typeof ProductsAPI.getBulkAutoFetchStatus !== 'function') return;
    let active = true;
    void ProductsAPI.getBulkAutoFetchStatus()
      .then(st => {
        if (!active || !st) return;
        if (st.running || (st.total || 0) > 0) {
          setAutoFetchState({
            running: Boolean(st.running),
            current: st.current || 0,
            total: st.total || 0,
            succeeded: st.succeeded || 0,
            failed: st.failed || 0,
            cancelled: Boolean(st.cancelled),
            lastProductName: st.lastProductName,
          });
        }
      })
      .catch(() => {});

    const onRealtimeProgress = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{
          current?: number;
          total?: number;
          succeeded?: number;
          failed?: number;
          cancelled?: boolean;
          productName?: string;
        }>
      ).detail;
      if (!detail || !active) return;
      const cur = detail.current ?? 0;
      const tot = detail.total ?? 0;
      const cancelled = Boolean(detail.cancelled);
      setAutoFetchState({
        running: !cancelled && (tot === 0 || cur < tot),
        current: cur,
        total: tot,
        succeeded: detail.succeeded ?? 0,
        failed: detail.failed ?? 0,
        cancelled,
        lastProductName: detail.productName,
      });
    };

    window.addEventListener('bulk-image-progress', onRealtimeProgress);
    return () => {
      active = false;
      window.removeEventListener('bulk-image-progress', onRealtimeProgress);
    };
  }, []);

  useEffect(() => {
    if (!autoFetchState?.running) return;
    if (typeof ProductsAPI.getBulkAutoFetchStatus !== 'function') return;
    let active = true;
    const poll = async () => {
      try {
        const st = await ProductsAPI.getBulkAutoFetchStatus();
        if (!active || !st) return;
        setAutoFetchState({
          running: Boolean(st.running),
          current: st.current || 0,
          total: st.total || 0,
          succeeded: st.succeeded || 0,
          failed: st.failed || 0,
          cancelled: Boolean(st.cancelled),
          lastProductName: st.lastProductName,
        });
        if (!st.running) {
          if ((st.succeeded || 0) > 0) {
            toast.success(`اكتمل الجلب الذكي: تم تحديث ${st.succeeded} صورة منتج بنجاح`);
            try {
              const prodRes = await ProductsAPI.getAll();
              if (Array.isArray(prodRes)) {
                const { reconcileProducts } = await import('../../../db/reconcile');
                const { parseProduct } = await import('../../../shared/utils/parseProduct');
                const reconciled = await reconcileProducts(prodRes);
                if (reconciled.success) {
                  await useStore
                    .getState()
                    .setProducts(reconciled.items ?? prodRes.map(parseProduct), {
                      persist: false,
                    });
                }
              }
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* ignore polling hiccup */
      }
    };
    const timer = window.setInterval(() => void poll(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [autoFetchState?.running]);

  const handleStartSmartAutoFetch = async () => {
    if (isStartingAutoFetch || autoFetchState?.running) return;
    if (typeof ProductsAPI.startBulkAutoFetchImages !== 'function') return;
    setIsStartingAutoFetch(true);
    try {
      const res = await ProductsAPI.startBulkAutoFetchImages();
      if (res?.success && (res.total ?? 0) > 0) {
        setAutoFetchState({
          running: true,
          current: 0,
          total: res.total || missingImagesCount,
          succeeded: 0,
          failed: 0,
          cancelled: false,
        });
        toast.success(`بدء الجلب الذكي لصور ${res.total} منتج بالباركود في الخلفية`);
      } else if (res?.success && (res.total ?? 0) === 0) {
        toast.success('جميع منتجات الكتالوج لديها صور بالفعل');
      } else {
        toast.error(res?.message || 'عملية الجلب الذكي قيد التشغيل بالفعل');
      }
    } catch {
      toast.error('تعذر بدء الجلب التلقائي للصور');
    } finally {
      setIsStartingAutoFetch(false);
    }
  };

  const handleCancelSmartAutoFetch = async () => {
    if (typeof ProductsAPI.cancelBulkAutoFetchImages !== 'function') return;
    try {
      await ProductsAPI.cancelBulkAutoFetchImages();
      toast('جاري إيقاف عملية الجلب الذكي...');
    } catch {
      /* ignore */
    }
  };

  const handleSelectFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const validImages: File[] = [];
    let rejectedType = 0;
    let rejectedSize = 0;

    for (const file of incoming) {
      const isImageMime = file.type.startsWith('image/');
      const hasValidExt = ALLOWED_IMAGE_EXTENSIONS.test(file.name);
      if (!isImageMime && !hasValidExt) {
        rejectedType++;
        continue;
      }
      if (file.size > MAX_SINGLE_IMAGE_BYTES) {
        rejectedSize++;
        continue;
      }
      validImages.push(file);
    }

    if (rejectedType > 0) {
      toast.error(`تم تجاهل ${rejectedType} ملف غير مدعوم (يُسمح بصور JPG/PNG/WEBP/GIF فقط)`);
    }
    if (rejectedSize > 0) {
      toast.error(`تم تجاهل ${rejectedSize} صورة تتجاوز الحد الأقصى 5MB للصورة الواحدة`);
    }
    if (validImages.length === 0) return;

    const matched = matchImageFilesToProducts(validImages, activeProducts);
    setRows(matched);
    setUploadSummary(null);
    setFilter('all');
    setSearchQuery('');
  };

  const handleProductOverride = (rowId: string, nextProductId: string) => {
    setRows(prev =>
      prev.map(row =>
        row.id === rowId
          ? {
              ...row,
              productId: nextProductId,
              matchType: nextProductId ? 'manual' : 'unmatched',
              confidence: nextProductId ? 1 : 0,
            }
          : row
      )
    );
  };

  const handleRemoveRow = (rowId: string) => {
    setRows(prev => prev.filter(r => r.id !== rowId));
  };

  const stats = useMemo(() => {
    let barcode = 0;
    let name = 0;
    let manual = 0;
    let unmatched = 0;
    for (const row of rows) {
      if (row.productId && row.matchType === 'barcode') barcode++;
      else if (row.productId && row.matchType === 'name') name++;
      else if (row.productId && row.matchType === 'manual') manual++;
      else unmatched++;
    }
    return {
      total: rows.length,
      matched: barcode + name + manual,
      barcode,
      name,
      manual,
      unmatched,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter(row => {
      if (filter === 'matched' && !row.productId) return false;
      if (filter === 'unmatched' && row.productId) return false;
      if (!q) return true;
      if (row.file.name.toLowerCase().includes(q)) return true;
      const product = activeProducts.find(p => String(p.id) === row.productId);
      if (product && product.name.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [activeProducts, filter, rows, searchQuery]);

  const handleUploadMatched = async () => {
    if (isUploading) return;
    const readyRows = rows.filter(r => Boolean(r.productId));
    if (readyRows.length === 0) {
      toast.error('لا توجد صور مرتبطة بمنتجات للرفع — اربط صورة واحدة على الأقل أولاً');
      return;
    }

    setIsUploading(true);
    setUploadSummary(null);
    setUploadProgress({ done: 0, total: readyRows.length });

    let succeeded = 0;
    let failed = 0;
    let unmatched = 0;
    const errors: string[] = [];

    try {
      for (let i = 0; i < readyRows.length; i += BULK_IMAGE_CHUNK_SIZE) {
        const chunk = readyRows.slice(i, i + BULK_IMAGE_CHUNK_SIZE);
        const formData = new FormData();
        const mappings: Record<string, string> = {};
        chunk.forEach((row, idx) => {
          formData.append('images', row.file, row.file.name);
          mappings[String(idx)] = row.productId;
        });
        formData.append('mappings', JSON.stringify(mappings));

        const res = await apiFetch<{
          success?: boolean;
          results?: BulkUploadServerItemResult[];
        }>('/api/upload-bulk', {
          method: 'POST',
          body: formData,
          timeoutMs: 60000,
          retries: 0,
        });

        const chunkResults = Array.isArray(res?.results) ? res.results : [];
        for (const item of chunkResults) {
          if (item.status === 'success') succeeded++;
          else if (item.status === 'unmatched') unmatched++;
          else {
            failed++;
            errors.push(`${item.file}: ${item.error || 'فشل معالجة الصورة'}`);
          }
        }
        setUploadProgress({
          done: Math.min(i + chunk.length, readyRows.length),
          total: readyRows.length,
        });
      }

      // Refresh local products store so POS/Inventory immediately show new images
      try {
        const prodRes = await ProductsAPI.getAll();
        if (Array.isArray(prodRes)) {
          const { reconcileProducts } = await import('../../../db/reconcile');
          const { parseProduct } = await import('../../../shared/utils/parseProduct');
          const reconciled = await reconcileProducts(prodRes);
          if (reconciled.success) {
            await useStore
              .getState()
              .setProducts(reconciled.items ?? prodRes.map(parseProduct), { persist: false });
          }
        }
      } catch {
        /* best-effort store refresh */
      }

      setUploadSummary({ succeeded, failed, unmatched, errors });
      if (succeeded > 0) {
        toast.success(`تم رفع وربط ${succeeded} صورة منتج بنجاح!`);
      }
      if (failed > 0) {
        toast.error(`فشل رفع ${failed} صورة — راجع التفاصيل أدناه`);
      }
      if (failed === 0 && unmatched === 0) {
        setRows([]);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر رفع الصور إلى الخادم';
      toast.error(msg);
      setUploadSummary({ succeeded, failed: failed + 1, unmatched, errors: [...errors, msg] });
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="space-y-5" data-testid="bulk-image-import-tab" dir="rtl">
      <div
        data-testid="smart-barcode-autofetch-card"
        className="p-4 rounded-2xl bg-gradient-to-l from-emerald-50 to-teal-50/60 dark:from-emerald-950/40 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/70 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-emerald-950 dark:text-emerald-100">
                الجلب التلقائي الذكي لصور المنتجات بالباركود (OpenFoodFacts + بحث ذكي)
              </h3>
              <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                منتجات بدون صورة حالياً:{' '}
                <strong className="font-sans tabular-nums">{missingImagesCount}</strong> منتج — يتم
                الجلب بالباركود أولاً ثم تحويل كل صورة محلياً إلى WebP خفيف.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {autoFetchState?.running ? (
              <button
                type="button"
                data-testid="cancel-smart-autofetch-btn"
                onClick={() => void handleCancelSmartAutoFetch()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors"
              >
                <StopCircle className="w-4 h-4" />
                <span>إيقاف الجلب</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="start-smart-autofetch-btn"
                disabled={isStartingAutoFetch || missingImagesCount === 0}
                onClick={() => void handleStartSmartAutoFetch()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
              >
                {isStartingAutoFetch ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>جلب صور الكتالوج تلقائياً ({missingImagesCount})</span>
              </button>
            )}
          </div>
        </div>

        {autoFetchState && autoFetchState.total > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
              <span>
                {autoFetchState.running
                  ? `جاري الجلب: ${autoFetchState.lastProductName || '...'}`
                  : autoFetchState.cancelled
                    ? 'تم إيقاف الجلب بطلبك'
                    : 'اكتملت عملية الجلب الذكي'}
              </span>
              <span className="font-sans tabular-nums">
                {autoFetchState.current} / {autoFetchState.total} (نجح: {autoFetchState.succeeded} ·
                تعذر: {autoFetchState.failed})
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-200/70 dark:bg-emerald-950 overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((autoFetchState.current / Math.max(1, autoFetchState.total)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed flex items-start gap-2.5">
        <ImageIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div>
          <p className="font-bold mb-0.5">الربط الذكي التلقائي لصور المنتجات بالباركود أو الاسم:</p>
          <p>
            اختر عدة صور دفعة واحدة (JPG / PNG / WEBP). يطابق النظام اسم كل ملف تلقائياً مع{' '}
            <span className="font-bold">باركود المنتج أولاً</span> (الرئيسي أو الجملة أو الإضافي)،
            ثم مع اسم المنتج، ويمكنك تعديل أي مطابقة يدوياً قبل الرفع (يتم الرفع تلقائياً على دفعات
            آمنة من 40 صورة).
          </p>
        </div>
      </div>

      {rows.length === 0 ? (
        <div
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault();
            if (e.dataTransfer.files?.length) handleSelectFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 flex flex-col items-center justify-center text-center bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <div className="w-16 h-16 bg-white dark:bg-slate-900 rounded-full flex items-center justify-center shadow-sm mb-4">
            <UploadCloud className="w-8 h-8 text-indigo-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-1">
            اسحب وأفلت صور المنتجات هنا
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            مثال للتسمية المثالية: <span className="font-mono">6130001001.jpg</span> أو{' '}
            <span className="font-mono">حليب كانديا.png</span> (الحد الأقصى 5MB لكل صورة).
          </p>
          <button
            type="button"
            className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors"
          >
            اختيار صور المنتجات
          </button>
          <input
            ref={fileInputRef}
            data-testid="bulk-image-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={e => {
              if (e.target.files?.length) handleSelectFiles(e.target.files);
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي الصور</div>
              <div className="text-xl font-black text-slate-800 dark:text-slate-100">
                {stats.total}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
              <div className="text-xs text-emerald-700 dark:text-emerald-300">مطابقة بالباركود</div>
              <div
                data-testid="bulk-image-barcode-count"
                className="text-xl font-black text-emerald-700 dark:text-emerald-300"
              >
                {stats.barcode}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
              <div className="text-xs text-indigo-700 dark:text-indigo-300">
                مطابقة بالاسم / يدوي
              </div>
              <div className="text-xl font-black text-indigo-700 dark:text-indigo-300">
                {stats.name + stats.manual}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
              <div className="text-xs text-amber-700 dark:text-amber-300">غير مطابقة</div>
              <div
                data-testid="bulk-image-unmatched-count"
                className="text-xl font-black text-amber-700 dark:text-amber-300"
              >
                {stats.unmatched}
              </div>
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
            <div className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-900/70 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`px-2.5 py-1 rounded-md font-bold ${
                      filter === 'all'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    الكل ({stats.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('matched')}
                    className={`px-2.5 py-1 rounded-md font-bold ${
                      filter === 'matched'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    مطابقة ({stats.matched})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('unmatched')}
                    className={`px-2.5 py-1 rounded-md font-bold ${
                      filter === 'unmatched'
                        ? 'bg-amber-600 text-white shadow-sm'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    غير مطابقة ({stats.unmatched})
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="بحث باسم الصورة أو المنتج..."
                    className="w-52 pr-8 pl-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => {
                  setRows([]);
                  setUploadSummary(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="text-xs font-bold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
              >
                مسح القائمة
              </button>
            </div>

            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700 sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5">اسم ملف الصورة</th>
                    <th className="px-4 py-2.5">نوع المطابقة</th>
                    <th className="px-4 py-2.5">المنتج المرتبط</th>
                    <th className="px-4 py-2.5 text-center">إزالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRows.map(row => (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-100">
                        <div>{row.file.name}</div>
                        <div className="text-[10px] text-slate-400">
                          {(row.file.size / 1024).toFixed(1)} KB
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        {row.matchType === 'barcode' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            باركود مطابق
                          </span>
                        )}
                        {row.matchType === 'name' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-bold">
                            اسم ({Math.round(row.confidence * 100)}%)
                          </span>
                        )}
                        {row.matchType === 'manual' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 font-bold">
                            تحديد يدوي
                          </span>
                        )}
                        {row.matchType === 'unmatched' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold">
                            <XCircle className="w-3 h-3" />
                            غير مطابق
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <select
                          aria-label={`ربط الصورة ${row.file.name}`}
                          value={row.productId}
                          disabled={isUploading}
                          onChange={e => handleProductOverride(row.id, e.target.value)}
                          className="w-full max-w-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                        >
                          <option value="">— تخطي (بدون منتج) —</option>
                          {activeProducts.map(p => (
                            <option key={p.id} value={String(p.id)}>
                              {p.name} {p.barcode ? `(${p.barcode})` : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <button
                          type="button"
                          disabled={isUploading}
                          onClick={() => handleRemoveRow(row.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                          title="إزالة الصورة"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {uploadProgress && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                <span>جاري رفع وضغط الصور على الخادم...</span>
                <span>
                  {uploadProgress.done} / {uploadProgress.total}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-200"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              disabled={isUploading || stats.matched === 0}
              data-testid="upload-matched-images-btn"
              onClick={() => void handleUploadMatched()}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors disabled:opacity-50"
            >
              {isUploading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              <span>رفع وربط الصور المطابقة ({stats.matched})</span>
            </button>
          </div>
        </div>
      )}

      {uploadSummary && (
        <div
          data-testid="bulk-image-upload-summary"
          className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs space-y-1.5"
        >
          <p className="font-bold text-emerald-900 dark:text-emerald-200">
            نتيجة الرفع: تم تحديث {uploadSummary.succeeded} صورة بنجاح
            {uploadSummary.failed > 0 ? ` — فشل ${uploadSummary.failed}` : ''}
            {uploadSummary.unmatched > 0 ? ` — غير مطابقة ${uploadSummary.unmatched}` : ''}.
          </p>
          {uploadSummary.errors.length > 0 && (
            <ul className="list-disc list-inside text-rose-700 dark:text-rose-300 space-y-0.5">
              {uploadSummary.errors.map((errMsg, idx) => (
                <li key={idx}>{errMsg}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
