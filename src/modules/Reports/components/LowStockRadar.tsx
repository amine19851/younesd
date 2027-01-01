import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Card } from '../../../shared/components/ui/Card';
import {
  AlertTriangle,
  PackageCheck,
  Printer,
  RefreshCw,
  Sparkles,
  ShoppingBag,
  TrendingDown,
  Loader2,
} from 'lucide-react';
import type { LowStockItem } from '../../../schemas/reports';
import { num } from '../../../shared/utils/format';
import { resolveVirtualTableSlice } from '../../../shared/utils/virtualTableSlice';
import { apiFetch } from '../../../api/client';
import { useStore } from '../../../store/useStore';
import { notify } from '../../../shared/notify';

interface RestockRecommendation {
  productId: number | string;
  productName: string;
  currentStock?: number;
  minStock?: number;
  dailyVelocity?: number;
  daysOfCover?: number | null;
  recommendedQty: number;
  reason?: string;
}

interface RestockApiResponse {
  success: boolean;
  source?: 'ai' | 'local';
  recommendations?: RestockRecommendation[];
  error?: string;
}

interface LowStockRadarProps {
  items: LowStockItem[];
  isLoading: boolean;
  error?: string | null;
  onRefresh?: () => void;
}

const LOW_STOCK_ROW_HEIGHT = 58;

export function LowStockRadar({ items, isLoading, error, onRefresh }: LowStockRadarProps) {
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [isPrintMounted, setIsPrintMounted] = useState(false);
  const [restockItems, setRestockItems] = useState<RestockRecommendation[]>([]);
  const [restockSource, setRestockSource] = useState<'ai' | 'local' | null>(null);
  const [restockLoading, setRestockLoading] = useState(false);
  const [restockError, setRestockError] = useState<string | null>(null);
  const [selectedRestockIds, setSelectedRestockIds] = useState<Set<string>>(new Set());

  const loadRestockRecommendations = async (mode: 'local' | 'auto') => {
    setRestockLoading(true);
    setRestockError(null);
    try {
      const res =
        mode === 'local'
          ? await apiFetch<RestockApiResponse>('/api/predictive-restock?mode=local', {
              timeoutMs: 25000,
              retries: 0,
            })
          : await apiFetch<RestockApiResponse>(`/api/predictive-restock?mode=${mode}`, {
              timeoutMs: 70000,
              retries: 0,
            });
      if (res?.success && Array.isArray(res.recommendations)) {
        setRestockItems(res.recommendations);
        setRestockSource(res.source || (mode === 'local' ? 'local' : 'ai'));
        setSelectedRestockIds(new Set(res.recommendations.map(r => String(r.productId))));
      } else {
        setRestockError(res?.error || 'تعذر تحميل توصيات إعادة التزويد');
      }
    } catch (err: unknown) {
      const errRec = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
      const isTimeoutErr =
        errRec?.code === 'REQUEST_TIMEOUT' ||
        errRec?.status === 504 ||
        (err instanceof Error && /timed out|انتهت مهلة/i.test(err.message));
      if (mode === 'auto' && isTimeoutErr) {
        try {
          const localRes = await apiFetch<RestockApiResponse>(
            '/api/predictive-restock?mode=local',
            {
              timeoutMs: 25000,
              retries: 0,
            }
          );
          if (localRes?.success && Array.isArray(localRes.recommendations)) {
            setRestockItems(localRes.recommendations);
            setRestockSource('local');
            setSelectedRestockIds(new Set(localRes.recommendations.map(r => String(r.productId))));
            setRestockError(
              'استغرق التحليل عبر Gemini وقتاً أطول من المعتاد؛ تم عرض توصيات التزويد المحلية تلقائياً.'
            );
            return;
          }
        } catch {
          // Keep original timeout message below
        }
      }
      setRestockError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التوصيات الذكية');
    } finally {
      setRestockLoading(false);
    }
  };

  const toggleRestockSelection = (productId: string | number) => {
    const key = String(productId);
    setSelectedRestockIds(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCreatePoFromRecommendations = () => {
    const chosen = restockItems.filter(r => selectedRestockIds.has(String(r.productId)));
    if (chosen.length === 0) {
      notify.warning('يرجى تحديد صنف واحد على الأقل لإنشاء طلب الشراء');
      return;
    }
    const storeState = useStore.getState();
    const productById = new Map(storeState.products.map(p => [String(p.id), p]));
    const draftItems = chosen.map(rec => {
      const prod = productById.get(String(rec.productId));
      return {
        productId: rec.productId,
        barcode: prod?.barcode || undefined,
        productName: rec.productName,
        qty: Math.max(1, Math.round(Number(rec.recommendedQty) || 1)),
        unitPrice: Math.max(0, Number(prod?.buyPrice ?? 0) || 0),
      };
    });
    storeState.setPendingPurchaseDraft?.({
      items: draftItems,
      source: 'predictive-restock',
    });
    try {
      window.sessionStorage.setItem('superpos:pending-suppliers-tab', 'purchaseOrders');
    } catch {
      /* ignore */
    }
    window.location.hash = '#/suppliers';
    window.dispatchEvent(new Event('open-supplier-po-tab'));
    notify.success(`تم تجهيز مسودة طلب شراء تضم ${draftItems.length} صنفاً`);
  };

  useEffect(() => {
    const handleBeforePrint = () => setIsPrintMounted(true);
    const handleAfterPrint = () => setIsPrintMounted(false);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => LOW_STOCK_ROW_HEIGHT,
    overscan: 6,
  });

  const {
    indices: renderedIndices,
    paddingTop: tablePaddingTop,
    paddingBottom: tablePaddingBottom,
  } = resolveVirtualTableSlice(
    items.length,
    rowVirtualizer.getVirtualItems(),
    rowVirtualizer.getTotalSize(),
    LOW_STOCK_ROW_HEIGHT
  );

  const handlePrint = () => {
    flushSync(() => setIsPrintMounted(true));
    window.print();
  };

  return (
    <Card className="p-6 !rounded-3xl flex flex-col bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm relative overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 no-print">
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-2xl ${
              items.length > 0
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {items.length > 0 ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <PackageCheck className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-black text-slate-800 dark:text-white text-lg">
                رادار نواقص المخزون
              </h3>
              {items.length > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                  {items.length} صنف بحاجة لإعادة طلب
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              المنتجات التي وصل رصيدها الحالي إلى الحد الأدنى المحدد أو أقل
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <button
              onClick={handlePrint}
              type="button"
              className="px-3.5 py-1.5 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 active:scale-95"
              title="طباعة قائمة النواقص لإصدار طلبات الشراء"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
              <span>طباعة قائمة النواقص</span>
            </button>
          )}
          {onRefresh && (
            <button
              onClick={onRefresh}
              disabled={isLoading}
              type="button"
              className="p-2 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition-all disabled:opacity-50"
              title="تحديث رادار النواقص"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="p-8 flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 no-print">
          <RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mb-2" />
          <p className="text-xs font-bold">جاري فحص أرصدة المخزون...</p>
        </div>
      ) : error ? (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 rounded-2xl border border-rose-200 dark:border-rose-800 text-xs font-bold no-print">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center bg-emerald-50/40 dark:bg-emerald-950/30 rounded-2xl border border-emerald-100 dark:border-emerald-800 flex flex-col items-center justify-center no-print">
          <PackageCheck className="w-10 h-10 text-emerald-500 mb-2" />
          <h4 className="font-bold text-emerald-900 dark:text-emerald-200 text-sm">
            المخزون في وضع آمن وممتاز
          </h4>
          <p className="text-xs text-emerald-700/80 dark:text-emerald-300 mt-0.5">
            كافة الأصناف المسجلة تفوق كمياتها الحد الأدنى المحدد لإعادة الطلب.
          </p>
        </div>
      ) : (
        <>
          <div
            ref={tableScrollRef}
            className="overflow-x-auto max-h-[300px] overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xs no-print"
          >
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700 text-xs font-bold">
                <tr>
                  <th className="px-4 py-3">المنتج</th>
                  <th className="px-4 py-3">الفئة</th>
                  <th className="px-4 py-3 text-center">المتجر</th>
                  <th className="px-4 py-3 text-center">المستودع</th>
                  <th className="px-4 py-3 text-center">الرصيد الكلي</th>
                  <th className="px-4 py-3 text-center">الحد الأدنى</th>
                  <th className="px-4 py-3 text-center text-rose-600 dark:text-rose-400">
                    العجز المطلوب
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-xs font-medium">
                {tablePaddingTop > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={7}
                      style={{ height: `${tablePaddingTop}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {renderedIndices.map(rowIdx => {
                  const item = items[rowIdx];
                  if (!item) return null;
                  const total = item.totalStock ?? item.shopStock + item.warehouseStock;
                  const min = item.minStock || 10;
                  const deficit = Math.max(0, min - total);
                  const isCritical = total <= 0;

                  return (
                    <tr
                      key={item.id}
                      data-index={rowIdx}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
                    >
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                        <p>{item.name}</p>
                        {item.barcode && (
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                            {item.barcode}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {item.category || 'عام'}
                      </td>
                      <td className="px-4 py-3 text-center text-slate-700 dark:text-slate-200 font-mono">
                        {num(item.shopStock)}
                      </td>
                      <td className="px-4 py-3 text-center text-slate-700 dark:text-slate-200 font-mono">
                        {num(item.warehouseStock)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md font-bold font-mono ${
                            isCritical
                              ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-700'
                              : 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                          }`}
                        >
                          {num(total)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center text-slate-600 dark:text-slate-300 font-mono">
                        {num(min)}
                      </td>
                      <td className="px-4 py-3 text-center font-bold font-mono text-rose-600 dark:text-rose-400">
                        +{num(deficit)}
                      </td>
                    </tr>
                  );
                })}
                {tablePaddingBottom > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={7}
                      style={{ height: `${tablePaddingBottom}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Printable Layout mounted lazily only during print dialog */}
          {isPrintMounted && (
            <div className="hidden print:block print:w-full print:p-4 print:text-black bg-white print-area">
              <div className="text-center pb-3 border-b-2 border-black mb-4">
                <h2 className="text-xl font-black">SuperPOS — كشف نواقص المخزون وأوامر التوريد</h2>
                <p className="text-xs">
                  تاريخ الطباعة:{' '}
                  {new Date().toLocaleString('ar-DZ', { dateStyle: 'long', timeStyle: 'short' })}
                </p>
              </div>
              <table className="w-full text-xs text-right border-collapse border border-black">
                <thead>
                  <tr className="bg-slate-200 border-b border-black">
                    <th className="p-2 border border-black">#</th>
                    <th className="p-2 border border-black">اسم المنتج</th>
                    <th className="p-2 border border-black text-center">الباركود</th>
                    <th className="p-2 border border-black text-center">الرصيد الحالي</th>
                    <th className="p-2 border border-black text-center">الحد الأدنى</th>
                    <th className="p-2 border border-black text-center">الكمية المقترح طلبها</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => {
                    const total = item.totalStock ?? item.shopStock + item.warehouseStock;
                    const min = item.minStock || 10;
                    const deficit = Math.max(0, min - total);
                    return (
                      <tr key={idx} className="border-b border-black">
                        <td className="p-2 border border-black text-center">{idx + 1}</td>
                        <td className="p-2 border border-black font-bold">{item.name}</td>
                        <td className="p-2 border border-black text-center font-mono">
                          {item.barcode || '—'}
                        </td>
                        <td className="p-2 border border-black text-center font-mono">
                          {num(total)}
                        </td>
                        <td className="p-2 border border-black text-center font-mono">
                          {num(min)}
                        </td>
                        <td className="p-2 border border-black text-center font-bold font-mono">
                          {num(deficit > 0 ? deficit : 10)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* AI-W4: Smart Predictive Restock Section (Local Velocity + Optional AI Enrichment -> 1-Click PO) */}
      <div
        data-testid="smart-restock-panel"
        className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-700 space-y-4 no-print"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <TrendingDown className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-black text-slate-800 dark:text-white text-sm flex items-center gap-2">
                توصيات إعادة التزويد الذكية (معدل السحب اليومي)
                {restockSource && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                    {restockSource === 'ai' ? 'مدعوم بـ Gemini AI' : 'تحليل محلي فوري'}
                  </span>
                )}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يحسب الكميات المقترح طلبها بناءً على المبيعات الفعلية لآخر 30 يوماً (المتجر +
                المستودع) مع إرسال مباشر إلى طلبات الشراء.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="restock-load-local-btn"
              disabled={restockLoading}
              onClick={() => void loadRestockRecommendations('local')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {restockLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>حساب التوصيات (محلي)</span>
            </button>
            <button
              type="button"
              data-testid="restock-load-ai-btn"
              disabled={restockLoading}
              onClick={() => void loadRestockRecommendations('auto')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>تحليل بالذكاء الاصطناعي</span>
            </button>
          </div>
        </div>

        {restockError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
            {restockError}
          </div>
        )}

        {restockItems.length > 0 && (
          <div className="space-y-3">
            <div className="overflow-x-auto max-h-[260px] overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-2xl">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 sticky top-0 border-b border-slate-200 dark:border-slate-700 font-bold">
                  <tr>
                    <th className="px-3 py-2.5 w-8 text-center">
                      <input
                        type="checkbox"
                        aria-label="تحديد جميع التوصيات"
                        checked={
                          restockItems.length > 0 && selectedRestockIds.size === restockItems.length
                        }
                        onChange={e => {
                          if (e.target.checked) {
                            setSelectedRestockIds(
                              new Set(restockItems.map(r => String(r.productId)))
                            );
                          } else {
                            setSelectedRestockIds(new Set());
                          }
                        }}
                      />
                    </th>
                    <th className="px-3 py-2.5">المنتج</th>
                    <th className="px-3 py-2.5 text-center">الرصيد</th>
                    <th className="px-3 py-2.5 text-center">البيع اليومي</th>
                    <th className="px-3 py-2.5 text-center">الكمية المقترحة</th>
                    <th className="px-3 py-2.5">السبب</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {restockItems.map(rec => {
                    const key = String(rec.productId);
                    const checked = selectedRestockIds.has(key);
                    return (
                      <tr
                        key={key}
                        className="hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors"
                      >
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            aria-label={`تحديد ${rec.productName}`}
                            checked={checked}
                            onChange={() => toggleRestockSelection(rec.productId)}
                          />
                        </td>
                        <td className="px-3 py-2 font-bold text-slate-900 dark:text-white">
                          {rec.productName}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-slate-700 dark:text-slate-200">
                          {num(rec.currentStock ?? 0)}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-indigo-600 dark:text-indigo-400">
                          {typeof rec.dailyVelocity === 'number'
                            ? rec.dailyVelocity.toFixed(1)
                            : '0.0'}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-black text-emerald-700 dark:text-emerald-400">
                          +{num(rec.recommendedQty)}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                          {rec.reason || 'تغطية مخزون أسبوعين'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="restock-create-po-btn"
                disabled={selectedRestockIds.size === 0}
                onClick={handleCreatePoFromRecommendations}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-2 shadow-sm disabled:opacity-40"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>إنشاء طلب شراء من التوصيات المحددة ({selectedRestockIds.size})</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
