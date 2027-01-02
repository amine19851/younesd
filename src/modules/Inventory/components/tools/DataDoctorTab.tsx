import { logger } from '../../../../shared/utils/logger';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { notify } from '../../../../shared/notify';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Stethoscope,
  AlertTriangle,
  PackageX,
  TrendingDown,
  Tag,
  Loader2,
  Sparkles,
  Server,
  ChevronRight,
  Edit3,
  Merge,
  ArrowRight,
} from 'lucide-react';
import { InventoryAPI, ProductsAPI, AppError } from '../../../../api/client';
import { useStore, type AppState } from '../../../../store/useStore';
import { QuickEditProductModal } from '../../../Sales/POS/components/QuickEditProductModal';
import { SmartMergeModal } from './SmartMergeModal';
import type { Product } from '../../../../shared/types';
import { resolveVirtualTableSlice } from '../../../../shared/utils/virtualTableSlice';
import { normalizeArabic } from '../../../../shared/utils/normalizeArabic';
import { openPurchaseInvoiceForNegativeStock } from '../../utils/negativeStockPurchaseDraft';

function buildClientDedupKey(name: string): string {
  const preserved = String(name || '')
    .replace(/(\d+)\s*\*\s*(\d+)/g, '$1x$2')
    .replace(/(\d+)\s*\+\s*(\d+)/g, '$1plus$2');
  const norm = normalizeArabic(preserved)
    .replace(/[-_/.,()[\]{}:;'"\\|`~!@#$%^&*+=<>?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return '';
  return norm.split(' ').filter(Boolean).sort().join(' ');
}

type IssueKey =
  | 'loss'
  | 'barcode'
  | 'zeroPrice'
  | 'negativeStock'
  | 'zeroCost'
  | 'uncategorized'
  | 'missingImages'
  | 'duplicateNames';

type DiagnosisData = Record<IssueKey, Product[]>;
type FixResponse = { success?: boolean };

interface DataDoctorTabProps {
  onCloseModal?: () => void;
}

export const DataDoctorTab: React.FC<DataDoctorTabProps> = ({ onCloseModal }) => {
  const [loading, setLoading] = useState(true);
  const [fixing, setFixing] = useState<string | null>(null);
  const [data, setData] = useState<DiagnosisData | null>(null);
  const [negativeStockPolicyActive, setNegativeStockPolicyActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New States for Expert Features
  const [selectedIssue, setSelectedIssue] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [mergingProductGroup, setMergingProductGroup] = useState<Product[] | null>(null);
  const [dupFilterMode, setDupFilterMode] = useState<'all' | 'safe' | 'conflict'>('all');
  const [bulkConsolidating, setBulkConsolidating] = useState(false);
  const [duplicateSummary, setDuplicateSummary] = useState<{
    safeGroupCount: number;
    conflictGroupCount: number;
    rowsToMerge: number;
  } | null>(null);
  const [showAiAnalysis, setShowAiAnalysis] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiReport, setAiReport] = useState<string | null>(null);
  const drilldownScrollRef = useRef<HTMLDivElement>(null);

  const duplicateGroupsMeta = useMemo(() => {
    const groups = new Map<string, Product[]>();
    const keyById = new Map<string | number, string>();
    const isSafeKey = new Map<string, boolean>();
    if (!data?.duplicateNames) return { groups, keyById, isSafeKey };
    for (const p of data.duplicateNames) {
      const key = buildClientDedupKey(p.name) || p.name;
      const list = groups.get(key) ?? [];
      list.push(p);
      groups.set(key, list);
      keyById.set(p.id, key);
    }
    for (const [k, list] of groups.entries()) {
      const prices = new Set(
        list.map(item =>
          typeof item.sellPriceCents === 'number'
            ? item.sellPriceCents
            : Math.round((Number(item.sellPrice) || 0) * 100)
        )
      );
      const onlyPrice = prices.values().next().value;
      isSafeKey.set(k, list.length >= 2 && prices.size === 1 && Number(onlyPrice) > 0);
    }
    return { groups, keyById, isSafeKey };
  }, [data]);

  const activeDrilldownItems: Product[] = useMemo(() => {
    if (!selectedIssue || !data || !(selectedIssue in data)) return [];
    const base = data[selectedIssue as IssueKey] ?? [];
    if (selectedIssue !== 'duplicateNames' || dupFilterMode === 'all') return base;
    return base.filter(p => {
      const k = duplicateGroupsMeta.keyById.get(p.id) ?? p.name;
      const safe = Boolean(duplicateGroupsMeta.isSafeKey.get(k));
      return dupFilterMode === 'safe' ? safe : !safe;
    });
  }, [selectedIssue, data, dupFilterMode, duplicateGroupsMeta]);

  const duplicateGroupsByName = duplicateGroupsMeta.groups;

  useEffect(() => {
    if (drilldownScrollRef.current) {
      drilldownScrollRef.current.scrollTop = 0;
    }
  }, [selectedIssue]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const drilldownVirtualizer = useVirtualizer({
    count: selectedIssue ? activeDrilldownItems.length : 0,
    getScrollElement: () => drilldownScrollRef.current,
    estimateSize: () => 64,
    overscan: 8,
  });

  const {
    indices: renderedDrilldownIndices,
    paddingTop: drilldownPaddingTop,
    paddingBottom: drilldownPaddingBottom,
  } = resolveVirtualTableSlice(
    activeDrilldownItems.length,
    drilldownVirtualizer.getVirtualItems(),
    drilldownVirtualizer.getTotalSize(),
    64
  );

  const fetchDiagnosis = async () => {
    setLoading(true);
    try {
      const res = (await InventoryAPI.diagnose()) as Record<string, unknown> | null;
      const KEYS = [
        'loss',
        'barcode',
        'zeroPrice',
        'negativeStock',
        'zeroCost',
        'uncategorized',
        'missingImages',
        'duplicateNames',
      ] as const;
      const envelope =
        res && typeof res === 'object' && 'data' in res && res.data && typeof res.data === 'object'
          ? (res.data as Record<string, unknown>)
          : ((res ?? {}) as Record<string, unknown>);
      const safe = Object.fromEntries(
        KEYS.map(k => [k, Array.isArray(envelope[k]) ? (envelope[k] as Product[]) : []])
      ) as DiagnosisData;
      setNegativeStockPolicyActive(Boolean(res?.negativeStockPolicyActive));
      const dupSum =
        res && typeof res.duplicateSummary === 'object' && res.duplicateSummary
          ? (res.duplicateSummary as {
              safeGroupCount?: number;
              conflictGroupCount?: number;
              rowsToMerge?: number;
            })
          : null;
      setDuplicateSummary(
        dupSum
          ? {
              safeGroupCount: Number(dupSum.safeGroupCount) || 0,
              conflictGroupCount: Number(dupSum.conflictGroupCount) || 0,
              rowsToMerge: Number(dupSum.rowsToMerge) || 0,
            }
          : null
      );
      setData(safe);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDiagnosis();
  }, []);

  const refreshLocalProducts = async () => {
    try {
      const prodRes = await ProductsAPI.getAll();
      if (Array.isArray(prodRes)) {
        const { reconcileProducts } = await import('../../../../db/reconcile');
        const { parseProduct } = await import('../../../../shared/utils/parseProduct');
        const reconciled = await reconcileProducts(prodRes);
        const items =
          reconciled.success && reconciled.items ? reconciled.items : prodRes.map(parseProduct);
        await useStore.getState().setProducts(items);
      }
    } catch (syncErr) {
      logger.error('Failed to refresh products after DataDoctor action:', syncErr);
    }
  };

  const handleFix = async (type: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFixing(type);
    try {
      const res = (await InventoryAPI.fix({ type })) as FixResponse;
      if (res.success) {
        await fetchDiagnosis();
        await refreshLocalProducts();
      } else {
        notify.error('تعذر تنفيذ الإصلاح التلقائي.');
      }
    } catch (err: unknown) {
      const errObj = err as {
        status?: unknown;
        payload?: { code?: unknown; error?: unknown };
      } | null;
      const errCode =
        errObj?.payload && typeof errObj.payload === 'object' ? errObj.payload.code : undefined;
      if (
        type === 'negativeStock' &&
        errObj?.status === 409 &&
        errCode === 'NEGATIVE_STOCK_POLICY_ACTIVE'
      ) {
        const confirmed = await notify.confirm(
          `${String(errObj.payload?.error || 'سياسة البيع بالسالب مفعّلة في المتجر.')}\n\nسيؤدي تصفير المخزون السالب يدوياً إلى تسجيل فارق محاسبي (Inventory Gain) بدلاً من تغطيته بفاتورة شراء. هل تريد المتابعة وتصفير الأرصدة السالبة على مسؤوليتك؟`
        );
        if (confirmed) {
          try {
            const forced = (await InventoryAPI.fix({
              type: 'negativeStock',
              confirmAccountingVariance: true,
            })) as FixResponse;
            if (forced.success) {
              await fetchDiagnosis();
              await refreshLocalProducts();
              return;
            }
          } catch (forcedErr) {
            logger.error(forcedErr);
            notify.error(
              forcedErr instanceof Error ? forcedErr.message : 'فشل تصفير المخزون السالب.'
            );
            return;
          }
        }
        return;
      }
      logger.error(err);
      notify.error(err instanceof Error ? err.message : 'فشل تنفيذ الإصلاح التلقائي.');
    } finally {
      setFixing(null);
    }
  };

  const handleSaveEdit = async (updatedProduct: Product) => {
    const {
      shopStock: _omitShop,
      warehouseStock: _omitWh,
      expiryBatches: _omitBatches,
      ...safePayload
    } = updatedProduct;
    try {
      const res = await ProductsAPI.update(updatedProduct.id, safePayload);
      if (res && res.product) {
        await useStore.getState().upsertProduct(res.product);
        setEditingProduct(null);
        await fetchDiagnosis();
      } else {
        notify.error('حدث خطأ أثناء حفظ التعديلات.');
      }
    } catch (err: unknown) {
      const isAppErr = typeof AppError === 'function' && err instanceof AppError;
      const payloadCode =
        isAppErr && err.payload && typeof err.payload === 'object'
          ? (err.payload as { code?: string }).code
          : (err as { payload?: { code?: string } } | null)?.payload?.code;
      if (payloadCode === 'PRICE_BELOW_COST') {
        const confirmed = await notify.confirm(
          'سعر البيع أقل من سعر الشراء! هل تريد الحفظ رغم ذلك؟'
        );
        if (confirmed) {
          try {
            const resForce = await ProductsAPI.update(updatedProduct.id, {
              ...safePayload,
              forcePrice: true,
            });
            if (resForce && resForce.product) {
              await useStore.getState().upsertProduct(resForce.product);
              setEditingProduct(null);
              await fetchDiagnosis();
              return;
            }
          } catch (forceErr) {
            logger.error(forceErr);
          }
        }
        return;
      }
      logger.error(err);
      notify.error(err instanceof Error ? err.message : 'فشل الاتصال بالخادم.');
    }
  };

  const totalProductsCount = useStore((state: AppState) => state.products.length) || 1;

  const getHealthScore = () => {
    if (!data) return 100;
    const d = data as Record<string, unknown[] | undefined>;
    const n = (k: string) => (Array.isArray(d[k]) ? d[k]!.length : 0);

    // Weight the errors based on severity
    const criticalErrors = n('negativeStock') + n('loss'); // High severity
    const majorErrors = n('zeroPrice') + n('zeroCost') + n('barcode') + n('duplicateNames'); // Medium severity
    const minorErrors = n('uncategorized') + n('missingImages'); // Low severity

    const weightedErrorCount = criticalErrors * 1.0 + majorErrors * 0.5 + minorErrors * 0.2;

    // Calculate percentage based on total catalog size (so large catalogs aren't unfairly penalized)
    const errorRatio = weightedErrorCount / totalProductsCount;

    // Convert ratio to a 0-100 score, subtract from 100
    const rawScore = 100 - errorRatio * 100;

    return Math.max(0, Math.round(rawScore));
  };

  const issueTitles: Record<string, string> = {
    negativeStock: 'مخزون بالسالب',
    barcode: 'مشاكل الباركود',
    loss: 'بيع بخسارة',
    zeroPrice: 'سعر بيع مجاني',
    zeroCost: 'تكلفة صفرية',
    uncategorized: 'غير مصنف',
    missingImages: 'بدون صورة',
    duplicateNames: 'أسماء مكررة',
  };

  const handleBulkConsolidateSafe = async () => {
    if (bulkConsolidating || typeof InventoryAPI.consolidateDuplicates !== 'function') return;
    setBulkConsolidating(true);
    try {
      const preview = await InventoryAPI.consolidateDuplicates({
        dryRun: true,
        stockStrategy: 'keep_max',
      });
      if (!preview || preview.safeGroupCount <= 0) {
        notify.info('لا توجد مجموعات آمنة متطابقة السعر للتوحيد حالياً.');
        return;
      }
      const reversalAbs = Math.abs(Math.round(preview.valueReversalDzd || 0));
      const confirmed = await notify.confirm(
        `سيتم توحيد ${preview.safeGroupCount} مجموعة آمنة متطابقة السعر (دمج ${preview.rowsToMerge || 0} صفاً مكرراً) باستخدام استراتيجية الرصيد المنسوخ (keep_max).\n` +
          `• وحدات وهمية ستُزال: ${preview.unitsRemoved}\n` +
          `• أثر القيد العكسي في دفتر الأستاذ: -${reversalAbs.toLocaleString('en-US')} دج\n` +
          `• مجموعات تعارض الأسعار المستثناة للمراجعة اليدوية: ${preview.conflictGroupCount}\n\nهل تريد المتابعة؟`
      );
      if (!confirmed) return;
      const result = await InventoryAPI.consolidateDuplicates({
        dryRun: false,
        stockStrategy: 'keep_max',
      });
      if (result.success) {
        notify.success(
          `تم توحيد ${result.safeGroupCount} مجموعة (${result.mergedCount || 0} صفاً) وإزالة ${result.unitsRemoved} وحدة وهمية.`
        );
        await fetchDiagnosis();
        await refreshLocalProducts();
      }
    } catch (err) {
      logger.error('Bulk duplicate consolidation failed:', err);
      notify.error(err instanceof Error ? err.message : 'تعذر تنفيذ التوحيد الذكي الجماعي');
    } finally {
      setBulkConsolidating(false);
    }
  };

  // -------------------------------------------------------------
  // Drill-down View Component
  // -------------------------------------------------------------
  const renderDrillDown = () => {
    if (!selectedIssue || !data || !(selectedIssue in data)) return null;
    const items = activeDrilldownItems;

    return (
      <motion.div
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 20 }}
        className="flex flex-col h-full"
      >
        <div className="flex items-center justify-between mb-6 bg-slate-100 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shrink-0">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setSelectedIssue(null)}
              className="p-2 bg-white dark:bg-slate-900 rounded-xl shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowRight className="w-5 h-5 text-slate-700 dark:text-slate-200" />
            </button>
            <div>
              <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">
                {issueTitles[selectedIssue]}
              </h3>
              <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                تم العثور على {items.length} منتج متضرر
              </p>
            </div>
          </div>
          {selectedIssue === 'negativeStock' && (
            <div className="flex flex-wrap items-center gap-2">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    openPurchaseInvoiceForNegativeStock(items, 'data-doctor-bulk', onCloseModal)
                  }
                  className="bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all active:scale-95 shadow-sm"
                >
                  تغطية الكل بفاتورة شراء
                </button>
              )}
              <button
                onClick={(e: React.MouseEvent<HTMLButtonElement>) => handleFix('negativeStock', e)}
                disabled={fixing === 'negativeStock'}
                className="bg-red-600 hover:bg-red-700 text-white px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all active:scale-95 shadow-sm shadow-red-600/20"
              >
                {fixing === 'negativeStock' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                الإصلاح السحري الجماعي
              </button>
            </div>
          )}
          {selectedIssue === 'barcode' && (
            <button
              onClick={(e: React.MouseEvent<HTMLButtonElement>) => handleFix('barcode', e)}
              disabled={fixing === 'barcode'}
              className="bg-orange-600 hover:bg-orange-700 text-white px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all active:scale-95 shadow-sm shadow-orange-600/20"
            >
              {fixing === 'barcode' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              إصلاح وتوليد الباركودات آلياً
            </button>
          )}
          {selectedIssue === 'duplicateNames' && (
            <button
              type="button"
              onClick={() => void handleBulkConsolidateSafe()}
              disabled={bulkConsolidating}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all active:scale-95 shadow-sm disabled:opacity-50"
            >
              {bulkConsolidating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Merge className="w-4 h-4" />
              )}
              توحيد ذكي جماعي للمجموعات الآمنة (keep_max)
            </button>
          )}
        </div>

        {selectedIssue === 'duplicateNames' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `الكل (${data.duplicateNames.length})` },
                  {
                    id: 'safe',
                    label: `آمنة متطابقة السعر (${duplicateSummary?.safeGroupCount ?? 0} مجموعة)`,
                  },
                  {
                    id: 'conflict',
                    label: `تعارض أسعار للمراجعة (${duplicateSummary?.conflictGroupCount ?? 0} مجموعة)`,
                  },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDupFilterMode(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    dupFilterMode === tab.id
                      ? tab.id === 'conflict'
                        ? 'bg-rose-600 text-white'
                        : 'bg-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              يُمنع دمج مجموعات تعارض الأسعار آلياً
            </span>
          </div>
        )}

        {selectedIssue === 'negativeStock' && negativeStockPolicyActive && (
          <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl text-xs text-amber-900 dark:text-amber-200 font-bold leading-relaxed">
            سياسة البيع بالسالب مفعّلة في المتجر حالياً — الأرصدة السالبة هنا تمثل مبيعات بانتظار
            فاتورة الشراء. يُنصح باستخدام «تغطية بفاتورة شراء» بدلاً من التصفير اليدوي.
          </div>
        )}

        <div
          ref={drilldownScrollRef}
          className="flex-1 overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm custom-scrollbar relative"
        >
          <table className="w-full text-right text-sm relative">
            <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الباركود</th>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300">اسم المنتج</th>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300">التكلفة</th>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300">سعر البيع</th>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300">المخزون</th>
                <th className="p-4 font-bold text-slate-600 dark:text-slate-300 text-center">
                  الإجراء
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {drilldownPaddingTop > 0 && (
                <tr aria-hidden="true">
                  <td
                    colSpan={6}
                    style={{ height: `${drilldownPaddingTop}px`, padding: 0, border: 0 }}
                  />
                </tr>
              )}
              {renderedDrilldownIndices.map(rowIdx => {
                const item = items[rowIdx];
                if (!item) return null;
                return (
                  <tr
                    key={item.id}
                    data-index={rowIdx}
                    className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors group"
                  >
                    <td className="p-4 font-mono text-slate-500 dark:text-slate-400">
                      {item.barcode || 'بدون'}
                    </td>
                    <td className="p-4 font-bold text-slate-800 dark:text-slate-100">
                      {item.name}
                    </td>
                    <td
                      className={`p-4 font-black ${(item.buyPrice || 0) <= 0 ? 'text-red-500' : 'text-slate-700 dark:text-slate-200'}`}
                    >
                      {(item.buyPrice ?? 0).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      دج
                    </td>
                    <td
                      className={`p-4 font-black ${(item.sellPrice || 0) <= 0 || (item.sellPrice || 0) < (item.buyPrice || 0) ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}
                    >
                      {(item.sellPrice ?? 0).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      دج
                    </td>
                    <td className="p-4">
                      {(() => {
                        const shop = Number(item.shopStock ?? 0);
                        const wh = Number(item.warehouseStock ?? 0);
                        const hasNeg = shop < 0 || wh < 0;
                        return (
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`px-2.5 py-1 rounded-lg font-bold text-xs ${hasNeg ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}
                            >
                              {shop} حبة
                            </span>
                            {wh < 0 && (
                              <span className="px-2 py-1 rounded-lg font-bold text-xs bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                مستودع: {wh}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="p-4 text-center">
                      <div className="flex items-center justify-center gap-2">
                        {selectedIssue === 'negativeStock' && (
                          <button
                            type="button"
                            onClick={() =>
                              openPurchaseInvoiceForNegativeStock(
                                [item],
                                'data-doctor-row',
                                onCloseModal
                              )
                            }
                            className="px-2.5 py-1.5 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 hover:bg-amber-600 hover:text-white rounded-xl text-xs font-bold transition-all shadow-sm whitespace-nowrap"
                            title="تغطية بفاتورة شراء"
                          >
                            تغطية بفاتورة شراء
                          </button>
                        )}
                        <button
                          onClick={() => setEditingProduct(item)}
                          className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-600 hover:text-white rounded-xl transition-all shadow-sm opacity-50 group-hover:opacity-100 tooltip-trigger"
                          title="تعديل المنتج"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>

                        {selectedIssue === 'duplicateNames' && (
                          <button
                            onClick={() => {
                              const k = duplicateGroupsMeta.keyById.get(item.id) ?? item.name;
                              setMergingProductGroup(duplicateGroupsByName.get(k) ?? [item]);
                            }}
                            className="p-2 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white rounded-xl transition-all shadow-sm opacity-50 group-hover:opacity-100 tooltip-trigger"
                            title="دمج التكرارات"
                          >
                            <Merge className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {drilldownPaddingBottom > 0 && (
                <tr aria-hidden="true">
                  <td
                    colSpan={6}
                    style={{ height: `${drilldownPaddingBottom}px`, padding: 0, border: 0 }}
                  />
                </tr>
              )}
              {items.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="p-8 text-center text-slate-500 dark:text-slate-400 font-bold"
                  >
                    لا يوجد منتجات متضررة هنا! 🎉
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </motion.div>
    );
  };

  // -------------------------------------------------------------
  // Dashboard View Component
  // -------------------------------------------------------------
  const renderDashboard = () => {
    if (!data) return null;
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="space-y-6 pb-6"
      >
        {/* Health Score */}
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between shadow-sm">
          <div>
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              مؤشر صحة النظام
            </h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm mt-1 mb-4">
              نسبة سلامة البيانات من الأخطاء الحرجة
            </p>
            {/* Static smart analysis hidden per INV-CLEAN-1 (hide UI only; do not delete code) */}
            {import.meta.env.VITE_SHOW_AI_ANALYSIS === 'true' && (
              <button
                onClick={() => {
                  setShowAiAnalysis(true);
                  setAiAnalyzing(true);
                  setTimeout(() => {
                    setAiAnalyzing(false);
                    setAiReport(
                      'بناءً على تحليل البيانات الحالية: \n1. هناك منتجات تباع بخسارة، يُنصح بتعديل سعر البيع لتجنب فقدان رأس المال.\n2. المخزون السالب يشير إلى عمليات بيع تمت دون تسجيل المشتريات أولاً، يجب عمل جرد.\n3. بعض المنتجات تفتقر للباركود مما يعطل سرعة نقطة البيع.'
                    );
                  }, 2000);
                }}
                className="flex items-center gap-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-4 py-2 rounded-xl text-sm font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-all border border-indigo-100 dark:border-indigo-800 shadow-sm active:scale-95"
              >
                <Sparkles className="w-4 h-4" />✨ تحليل ذكي (اختياري)
              </button>
            )}
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-3xl font-black text-slate-800 dark:text-slate-100">
                {getHealthScore()}%
              </div>
              <div className="text-xs font-bold text-emerald-500">
                {getHealthScore() === 100 ? 'نظام مثالي!' : 'يوجد بعض المشاكل'}
              </div>
            </div>
            <div className="w-16 h-16 rounded-full border-4 border-slate-100 dark:border-slate-800 flex items-center justify-center relative">
              <svg className="absolute inset-0 w-full h-full transform -rotate-90">
                <circle
                  cx="32"
                  cy="32"
                  r="28"
                  fill="none"
                  stroke={
                    getHealthScore() > 80
                      ? '#10b981'
                      : getHealthScore() > 50
                        ? '#f59e0b'
                        : '#ef4444'
                  }
                  strokeWidth="8"
                  strokeDasharray="175"
                  strokeDashoffset={175 - (175 * getHealthScore()) / 100}
                  className="transition-all duration-1000 ease-out"
                />
              </svg>
              <Stethoscope
                className={`w-6 h-6 ${getHealthScore() > 80 ? 'text-emerald-500' : 'text-red-500'}`}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Negative Stock */}
          <div
            onClick={() => data.negativeStock.length > 0 && setSelectedIssue('negativeStock')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.negativeStock.length > 0 ? 'bg-red-50/50 dark:bg-red-950/30 border-red-200 dark:border-red-800 hover:shadow-md hover:border-red-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.negativeStock.length > 0 ? 'bg-red-100 dark:bg-red-900/60 text-red-600 dark:text-red-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <PackageX className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-red-700 dark:group-hover:text-red-400 transition-colors">
                    مخزون بالسالب
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    كميتها أقل من صفر
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.negativeStock.length > 0 ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.negativeStock.length} أخطاء
              </span>
              {data.negativeStock.length > 0 && (
                <ChevronRight className="w-5 h-5 text-red-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 2: Barcode Issues */}
          <div
            onClick={() => data.barcode.length > 0 && setSelectedIssue('barcode')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.barcode.length > 0 ? 'bg-orange-50/50 dark:bg-orange-950/30 border-orange-200 dark:border-orange-800 hover:shadow-md hover:border-orange-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.barcode.length > 0 ? 'bg-orange-100 dark:bg-orange-900/60 text-orange-600 dark:text-orange-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <Tag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-orange-700 dark:group-hover:text-orange-400 transition-colors">
                    مشاكل الباركود
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    بدون باركود أو مكرر
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.barcode.length > 0 ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.barcode.length} أخطاء
              </span>
              {data.barcode.length > 0 && (
                <ChevronRight className="w-5 h-5 text-orange-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 3: Loss (Cost > Price) */}
          <div
            onClick={() => data.loss.length > 0 && setSelectedIssue('loss')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.loss.length > 0 ? 'bg-rose-50/50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 hover:shadow-md hover:border-rose-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.loss.length > 0 ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <TrendingDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-rose-700 dark:group-hover:text-rose-400 transition-colors">
                    بيع بخسارة
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    التكلفة أعلى من البيع
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.loss.length > 0 ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.loss.length} أخطاء
              </span>
              {data.loss.length > 0 && (
                <ChevronRight className="w-5 h-5 text-rose-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 4: Zero Price */}
          <div
            onClick={() => data.zeroPrice.length > 0 && setSelectedIssue('zeroPrice')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.zeroPrice.length > 0 ? 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 hover:shadow-md hover:border-amber-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.zeroPrice.length > 0 ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                    سعر بيع مجاني
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    تباع بـ 0 دينار بالخطأ
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.zeroPrice.length > 0 ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.zeroPrice.length} أخطاء
              </span>
              {data.zeroPrice.length > 0 && (
                <ChevronRight className="w-5 h-5 text-amber-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 5: Zero Cost */}
          <div
            onClick={() => data.zeroCost?.length > 0 && setSelectedIssue('zeroCost')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.zeroCost?.length > 0 ? 'bg-purple-50/50 dark:bg-purple-950/30 border-purple-200 dark:border-purple-800 hover:shadow-md hover:border-purple-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.zeroCost?.length > 0 ? 'bg-purple-100 dark:bg-purple-900/60 text-purple-600 dark:text-purple-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <TrendingDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-purple-700 dark:group-hover:text-purple-400 transition-colors">
                    تكلفة صفرية
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    عدم إدخال سعر الشراء
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.zeroCost?.length > 0 ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.zeroCost?.length || 0} أخطاء
              </span>
              {data.zeroCost?.length > 0 && (
                <ChevronRight className="w-5 h-5 text-purple-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 6: Uncategorized */}
          <div
            onClick={() => data.uncategorized?.length > 0 && setSelectedIssue('uncategorized')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.uncategorized?.length > 0 ? 'bg-indigo-50/50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 hover:shadow-md hover:border-indigo-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.uncategorized?.length > 0 ? 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <PackageX className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-indigo-700 dark:group-hover:text-indigo-400 transition-colors">
                    غير مصنف
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    تفتقر لقسم محدد
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.uncategorized?.length > 0 ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.uncategorized?.length || 0} أخطاء
              </span>
              {data.uncategorized?.length > 0 && (
                <ChevronRight className="w-5 h-5 text-indigo-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 7: Missing Images */}
          <div
            onClick={() => data.missingImages?.length > 0 && setSelectedIssue('missingImages')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.missingImages?.length > 0 ? 'bg-blue-50/50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 hover:shadow-md hover:border-blue-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.missingImages?.length > 0 ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                    بدون صورة
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    لا تحتوي على غلاف
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.missingImages?.length > 0 ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.missingImages?.length || 0} أخطاء
              </span>
              {data.missingImages?.length > 0 && (
                <ChevronRight className="w-5 h-5 text-blue-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>

          {/* Card 8: Duplicate Names */}
          <div
            onClick={() => data.duplicateNames?.length > 0 && setSelectedIssue('duplicateNames')}
            className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.duplicateNames?.length > 0 ? 'bg-pink-50/50 dark:bg-pink-950/30 border-pink-200 dark:border-pink-800 hover:shadow-md hover:border-pink-300' : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70 pointer-events-none'}`}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.duplicateNames?.length > 0 ? 'bg-pink-100 dark:bg-pink-900/60 text-pink-600 dark:text-pink-400' : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400'}`}
                >
                  <Tag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-pink-700 dark:group-hover:text-pink-400 transition-colors">
                    أسماء مكررة
                  </h3>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    نفس الاسم بباركود مختلف
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span
                className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.duplicateNames?.length > 0 ? 'bg-pink-100 dark:bg-pink-950/60 text-pink-700 dark:text-pink-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'}`}
              >
                {data.duplicateNames?.length || 0} أخطاء
              </span>
              {data.duplicateNames?.length > 0 && (
                <ChevronRight className="w-5 h-5 text-pink-400 group-hover:translate-x-1 transition-transform" />
              )}
            </div>
          </div>
        </div>
      </motion.div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 overflow-hidden" dir="rtl">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col h-full">
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center relative z-10 shrink-0">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-red-50 dark:bg-red-950/60 rounded-full flex items-center justify-center">
              <Stethoscope className="w-6 h-6 text-red-500 dark:text-red-400" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                طبيب النظام المتقدم{' '}
                <span className="text-sm font-bold text-red-500 bg-red-50 dark:bg-red-950/60 px-2 py-0.5 rounded-full">
                  الفحص المتقدم
                </span>
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                فحص وإصلاح أخطاء قاعدة البيانات والمخزون
              </p>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden p-6 text-right flex flex-col">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full gap-4">
              <div className="relative">
                <div className="absolute inset-0 bg-red-200 dark:bg-red-900 rounded-full animate-ping opacity-75"></div>
                <div className="w-16 h-16 bg-red-50 dark:bg-red-950/60 rounded-full flex items-center justify-center relative shadow-lg">
                  <Server className="w-8 h-8 text-red-500 animate-pulse" />
                </div>
              </div>
              <h3 className="text-lg font-bold text-slate-700 dark:text-slate-200">
                جاري فحص قاعدة البيانات...
              </h3>
              <p className="text-slate-500 dark:text-slate-400 text-sm">
                البحث عن تسريبات الأرباح والمخزون السالب
              </p>
            </div>
          ) : error ? (
            <div className="bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 p-6 rounded-2xl flex items-center gap-4 border border-red-100 dark:border-red-900">
              <AlertTriangle className="w-8 h-8 flex-shrink-0" />
              <div>
                <h3 className="font-bold text-lg mb-1">فشل الاتصال بالخادم</h3>
                <p>{error}</p>
              </div>
            </div>
          ) : (
            <div className="flex-1 h-full overflow-hidden">
              <AnimatePresence mode="wait">
                {selectedIssue ? (
                  <motion.div
                    key="drilldown"
                    className="h-full"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    {renderDrillDown()}
                  </motion.div>
                ) : (
                  <motion.div
                    key="dashboard"
                    className="h-full overflow-y-auto"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    {renderDashboard()}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>

      {/* Quick Edit Modal for fixing products on the fly */}
      {editingProduct && (
        <QuickEditProductModal
          product={editingProduct}
          onClose={() => setEditingProduct(null)}
          onSave={handleSaveEdit}
        />
      )}

      {/* Smart Merge Modal */}
      {mergingProductGroup && (
        <SmartMergeModal
          products={mergingProductGroup}
          onClose={() => setMergingProductGroup(null)}
          onMergeComplete={async () => {
            setMergingProductGroup(null);
            await fetchDiagnosis();
            await refreshLocalProducts();
          }}
        />
      )}

      {/* AI Analysis Modal */}
      {showAiAnalysis && (
        <div className="absolute inset-0 z-[60] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden border border-slate-200 dark:border-slate-700"
          >
            <div className="bg-indigo-600 p-6 flex justify-between items-center text-white relative overflow-hidden">
              <div className="absolute -right-6 -top-6 w-24 h-24 bg-white/10 rounded-full blur-xl"></div>
              <div className="relative z-10 flex items-center gap-3">
                <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                  <Sparkles className="w-5 h-5 text-indigo-50" />
                </div>
                <div>
                  <h3 className="font-bold text-lg">التحليل الذكي المدعوم بـ AI</h3>
                  <p className="text-indigo-200 text-xs mt-0.5">مساعدك الافتراضي لتحليل المشاكل</p>
                </div>
              </div>
              <button
                onClick={() => setShowAiAnalysis(false)}
                className="relative z-10 p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
              >
                <X className="w-5 h-5 text-white" />
              </button>
            </div>

            <div className="p-6">
              {aiAnalyzing ? (
                <div className="py-12 flex flex-col items-center justify-center text-center">
                  <Loader2 className="w-12 h-12 text-indigo-600 animate-spin mb-4" />
                  <h4 className="font-bold text-slate-700 dark:text-slate-200 text-lg">
                    جاري تحليل البيانات...
                  </h4>
                  <p className="text-slate-500 dark:text-slate-400 text-sm mt-2">
                    يقوم الذكاء الاصطناعي الآن بربط الأخطاء والمشاكل لإعطائك نصائح مخصصة
                  </p>
                </div>
              ) : (
                <div>
                  <div className="bg-slate-50 dark:bg-slate-800 p-4 rounded-xl border border-slate-100 dark:border-slate-700 text-slate-700 dark:text-slate-200 leading-relaxed text-sm font-medium whitespace-pre-line">
                    {aiReport}
                  </div>
                  <div className="mt-6 flex justify-end gap-3">
                    <button
                      onClick={() => setShowAiAnalysis(false)}
                      className="px-5 py-2.5 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      إغلاق
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};
