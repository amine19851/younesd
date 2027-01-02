import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { AppError, ProductsAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface BulkCategorizeTabProps {}

type BulkCategorizeResponse = {
  success?: boolean;
  message?: string;
  total?: number;
};

type BulkCategorizeLog = {
  name: string;
  status: 'success' | 'failed';
  category?: string;
};

export const BulkCategorizeTab: React.FC<BulkCategorizeTabProps> = () => {
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [logs, setLogs] = useState<BulkCategorizeLog[]>([]);
  const [isStarted, setIsStarted] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isRunningLocal, setIsRunningLocal] = useState(false);
  const [localResult, setLocalResult] = useState<{
    total: number;
    categorizedCount: number;
    unmatchedCount: number;
    breakdown: Record<string, number>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingUpdatesRef = useRef<Map<number, string>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushUpdates = () => {
    if (pendingUpdatesRef.current.size === 0) return;
    const state = useStore.getState();
    const updates: Partial<Product>[] = [];
    for (const [productId, category] of pendingUpdatesRef.current.entries()) {
      const existingProduct = state.products.find(
        (p: Product) => String(p.id) === String(productId)
      );
      if (existingProduct) {
        updates.push({ ...existingProduct, category });
      }
    }
    pendingUpdatesRef.current.clear();
    if (updates.length > 0) {
      state.updateProductsDelta(updates);
    }
  };

  useEffect(() => {
    if (typeof ProductsAPI.getBulkCategorizeStatus === 'function') {
      void ProductsAPI.getBulkCategorizeStatus()
        .then(st => {
          if (st?.running && (st.total || 0) > 0) {
            setIsStarted(true);
            setProgress({ current: st.current || 0, total: st.total || 0 });
          }
        })
        .catch(() => {});
    }

    const handleProgress = (event: Event) => {
      const data = (
        event as CustomEvent<{
          current: number;
          total: number;
          productId?: number;
          productName: string;
          status: 'success' | 'failed' | 'cancelled';
          category?: string;
          cancelled?: boolean;
        }>
      ).detail;
      if (!data) return;

      if (data.status === 'cancelled' || data.cancelled) {
        setIsCancelling(false);
        setProgress({ current: data.current, total: data.total });
        flushUpdates();
        return;
      }

      setIsStarted(true);
      setProgress({ current: data.current, total: data.total });
      setLogs((prev: BulkCategorizeLog[]) => [
        {
          name: data.productName,
          status: data.status === 'success' ? 'success' : 'failed',
          category: data.category,
        },
        ...prev.slice(0, 19),
      ]);

      if (data.status === 'success' && data.productId && data.category) {
        pendingUpdatesRef.current.set(data.productId, data.category);
        if (!flushTimerRef.current) {
          flushTimerRef.current = setTimeout(() => {
            flushTimerRef.current = null;
            flushUpdates();
          }, 800);
        }
      }

      if (data.current >= data.total && data.total > 0) {
        if (flushTimerRef.current) {
          clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        flushUpdates();
      }
    };

    window.addEventListener('bulk-categorize-progress', handleProgress);
    return () => {
      window.removeEventListener('bulk-categorize-progress', handleProgress);
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      flushUpdates();
    };
  }, []);

  const handleLocalCategorize = async () => {
    if (isRunningLocal || typeof ProductsAPI.bulkAutoCategorizeLocal !== 'function') return;
    setIsRunningLocal(true);
    setError(null);
    setLocalResult(null);
    try {
      const res = await ProductsAPI.bulkAutoCategorizeLocal({ dryRun: false });
      if (res && res.success) {
        setLocalResult({
          total: res.total || 0,
          categorizedCount: res.categorizedCount || 0,
          unmatchedCount: res.unmatchedCount || 0,
          breakdown: res.breakdown || {},
        });
        if ((res.categorizedCount || 0) > 0) {
          const allProducts = await ProductsAPI.getAll();
          if (Array.isArray(allProducts)) {
            const { reconcileProducts } = await import('../../../../db/reconcile');
            const { parseProduct } = await import('../../../../shared/utils/parseProduct');
            const reconciled = await reconcileProducts(allProducts);
            const items =
              reconciled.success && reconciled.items
                ? reconciled.items
                : allProducts.map(parseProduct);
            await useStore.getState().setProducts(items);
          }
        }
      } else {
        setError('تعذر تشغيل التصنيف المحلي الفوري');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم');
    } finally {
      setIsRunningLocal(false);
    }
  };

  const handleStart = async () => {
    setIsStarted(true);
    setError(null);
    try {
      const data = (await ProductsAPI.bulkAutoCategorize()) as BulkCategorizeResponse;
      if (!data.success) {
        if (data.message === 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.') {
          setError(null);
        } else {
          setError(data.message || 'حدث خطأ غير متوقع');
          setIsStarted(false);
        }
      } else {
        setProgress({ current: 0, total: data.total || 0 });
        if (data.total === 0) {
          setError('جميع المنتجات تمتلك تصنيفاً بالفعل!');
          setIsStarted(false);
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof AppError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'فشل الاتصال بالسيرفر';
      if (msg.includes('قيد التشغيل بالفعل')) {
        setError(null);
      } else {
        setError(msg);
        setIsStarted(false);
      }
    }
  };

  const handleCancel = async () => {
    if (isCancelling || typeof ProductsAPI.cancelBulkCategorize !== 'function') return;
    setIsCancelling(true);
    try {
      await ProductsAPI.cancelBulkCategorize();
    } catch {
      setIsCancelling(false);
    }
  };

  const percentage = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <div className="flex flex-col h-full" dir="rtl">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col h-[75vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-indigo-100 dark:border-slate-800 flex justify-between items-center bg-indigo-50 dark:bg-indigo-950/40">
          <div>
            <h2 className="text-lg font-black text-indigo-800 dark:text-indigo-200 flex items-center gap-2">
              <Sparkles className="text-indigo-600 dark:text-indigo-400 animate-pulse" />
              المصنف الذكي (AI Auto-Categorizer)
            </h2>
            <p className="text-xs text-indigo-600/70 dark:text-indigo-300/80 font-medium">
              تصنيف المنتجات غير المصنفة تلقائياً باستخدام الذكاء الاصطناعي
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden flex flex-col p-6 bg-slate-50/50 dark:bg-slate-900/50 gap-6 text-right">
          {!isStarted ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center">
              <div className="w-16 h-16 bg-indigo-100 dark:bg-indigo-950/60 rounded-full flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">
                  هل تريد ترتيب مخزنك سحرياً؟
                </h3>
                <p className="text-slate-500 dark:text-slate-400 max-w-sm text-sm">
                  سيقوم الذكاء الاصطناعي (Gemini) بالبحث عن كافة المنتجات غير المصنّفة (بما فيها
                  تصنيف «عام» و«أخرى»)، وتوزيعها على الأقسام المعيارية فوراً (مثال: حليب كانديا ➔
                  ألبان).
                </p>
              </div>

              {error && (
                <div className="bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 p-3 rounded-lg text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  {error}
                </div>
              )}

              {localResult && (
                <div className="w-full max-w-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 text-right space-y-2">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-black text-sm">
                    <CheckCircle className="w-5 h-5" />
                    <span>
                      تم تصنيف {localResult.categorizedCount} من أصل {localResult.total} منتجاً
                      فوراً!
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {Object.entries(localResult.breakdown).map(([cat, count]) => (
                      <span
                        key={cat}
                        className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-slate-700 dark:text-slate-200 font-bold"
                      >
                        {cat}: {count}
                      </span>
                    ))}
                  </div>
                  {localResult.unmatchedCount > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      بقي {localResult.unmatchedCount} منتجاً غير مطابق — يمكنك استكمالها عبر Gemini
                      AI أو التعديل الجماعي من جدول المنتجات.
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
                <button
                  type="button"
                  onClick={() => void handleLocalCategorize()}
                  disabled={isRunningLocal}
                  className="bg-emerald-600 text-white px-7 py-3 rounded-xl font-bold hover:bg-emerald-700 active:scale-95 transition-all shadow-lg shadow-emerald-200 dark:shadow-none flex items-center gap-2 disabled:opacity-50"
                >
                  {isRunningLocal ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <CheckCircle className="w-5 h-5" />
                  )}
                  تصنيف فوري محلي (بدون إنترنت)
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  className="bg-indigo-600 text-white px-7 py-3 rounded-xl font-bold hover:bg-indigo-700 active:scale-95 transition-all shadow-lg shadow-indigo-200 dark:shadow-none flex items-center gap-2"
                >
                  <Sparkles className="w-5 h-5" />
                  بدء التصنيف الذكي (Gemini AI)
                </button>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col gap-6">
              <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm text-center">
                <div className="flex justify-between text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                  <span>نسبة الإنجاز</span>
                  <span>{percentage}%</span>
                </div>
                <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-indigo-500 to-purple-500"
                    initial={{ width: 0 }}
                    animate={{ width: `${percentage}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <div className="mt-3 flex items-center justify-center gap-3 text-sm text-slate-500 dark:text-slate-400 font-medium">
                  <span>
                    تم تصنيف {progress.current} من أصل {progress.total} منتج
                  </span>
                  {progress.total > 0 && progress.current < progress.total && (
                    <button
                      type="button"
                      onClick={() => void handleCancel()}
                      disabled={isCancelling}
                      className="px-3 py-1 rounded-lg text-xs font-bold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 disabled:opacity-50"
                    >
                      {isCancelling ? 'جاري الإيقاف...' : 'إيقاف التصنيف'}
                    </button>
                  )}
                </div>
                {progress.current === progress.total && progress.total > 0 && (
                  <div className="mt-4 inline-flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/60 px-4 py-2 rounded-lg">
                    <CheckCircle className="w-5 h-5" />
                    تم إكمال جميع التصنيفات بنجاح!
                  </div>
                )}
              </div>

              <div className="flex-1 bg-slate-900 rounded-2xl p-4 overflow-y-auto font-mono text-sm shadow-inner relative">
                <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-slate-900 to-transparent z-10" />
                <div className="flex flex-col gap-2">
                  {logs.map((log: BulkCategorizeLog, i: number) => (
                    <motion.div
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      key={i}
                      className="flex items-center justify-between p-2 rounded-lg bg-slate-800/50 border border-slate-700/50"
                    >
                      <span className="text-slate-300 truncate pr-2 w-1/2">{log.name}</span>
                      {log.status === 'success' ? (
                        <div className="flex items-center gap-2">
                          <span className="text-indigo-400 font-bold bg-indigo-500/10 px-2 py-0.5 rounded text-xs truncate max-w-[120px]">
                            {log.category}
                          </span>
                          <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                        </div>
                      ) : (
                        <span className="text-red-400 flex items-center gap-1">
                          فشل <AlertTriangle className="w-3 h-3" />
                        </span>
                      )}
                    </motion.div>
                  ))}
                  {progress.current < progress.total && (
                    <div className="flex items-center gap-3 text-slate-500 p-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري التحليل باستخدام Gemini AI...</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
