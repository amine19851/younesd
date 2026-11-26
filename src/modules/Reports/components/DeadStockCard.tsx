import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { PackageX, AlertOctagon, Sparkles } from 'lucide-react';
import { formatDZD, num } from '../../../shared/utils/format';
import { useStore, type AppState } from '../../../store/useStore';
import type { Product, ErpDocument } from '../../../shared/types';
import { fromCents, mulCents, toCents } from '../../../core/financial/money';
import {
  extractDocumentItems,
  isCancelledDocument,
  isSaleDocument,
  safeParseJsonObject,
} from '../utils/reportDocUtils';

interface DeadStockCardProps {
  documents: ErpDocument[];
  filters?: { from: string; to: string };
}

export function DeadStockCard({ documents }: DeadStockCardProps) {
  const products = useStore((state: AppState) => state.products) as Product[] | undefined;

  const { deadProducts, totalFrozenValue, totalFrozenUnits } = useMemo(() => {
    const allProds = Array.isArray(products) ? products : [];

    // Collect IDs of all products sold in active sale documents during the given period
    const soldProductIds = new Set<string>();

    for (const doc of documents) {
      if (isCancelledDocument(doc) || !isSaleDocument(doc)) continue;

      const cart = extractDocumentItems(doc);
      for (const item of cart) {
        const pid = item.productId != null ? String(item.productId) : String(item.id || '');
        if (pid) {
          soldProductIds.add(pid);
        }
      }
    }

    // Find active physical products with positive stock (shop + warehouse) that had zero sales in this period
    const dead: Array<{
      id: string | number;
      name: string;
      stock: number;
      cost: number;
      frozenValue: number;
    }> = [];

    let totalValCents = 0;
    let totalUnits = 0;

    for (const p of allProds) {
      if (p.status === 'archived' || p.status === 'deleted') continue;
      const meta = safeParseJsonObject(p.metadata);
      if (meta.isComposite === true || meta.isComposite === 'true' || meta.isComposite === 1) {
        continue;
      }

      const currentStock = Math.max(
        0,
        (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0)
      );
      if (currentStock <= 0) continue;

      const pIdStr = String(p.id);
      if (!soldProductIds.has(pIdStr)) {
        const costCents =
          typeof p.buyPriceCents === 'number' && Number.isFinite(p.buyPriceCents)
            ? p.buyPriceCents
            : toCents(Number(p.buyPrice || 0));
        const frozenCents = mulCents(costCents, currentStock);

        dead.push({
          id: p.id,
          name: p.name || 'منتج غير معروف',
          stock: currentStock,
          cost: fromCents(costCents),
          frozenValue: fromCents(frozenCents),
        });

        totalValCents += frozenCents;
        totalUnits += currentStock;
      }
    }

    // Sort by highest frozen capital
    dead.sort((a, b) => b.frozenValue - a.frozenValue);

    return {
      deadProducts: dead,
      totalFrozenValue: fromCents(totalValCents),
      totalFrozenUnits: totalUnits,
    };
  }, [products, documents]);

  const hasDeadStock = deadProducts.length > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl">
            <PackageX className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              الأصناف الراكدة والمخزون المجمد
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              أصناف متوفرة في الرفوف لم تسجل أي حركة بيع خلال الفترة المحددة
            </p>
          </div>
        </div>
      </div>

      {/* Frozen Capital Highlight Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700 rounded-2xl mb-4 text-xs">
        <div>
          <span className="text-slate-400 dark:text-slate-400 block text-[10px] font-bold">
            القيمة المالية المجمدة:
          </span>
          <span className="font-mono font-black text-rose-600 dark:text-rose-400 text-sm">
            {formatDZD(totalFrozenValue)}
          </span>
        </div>
        <div>
          <span className="text-slate-400 dark:text-slate-400 block text-[10px] font-bold">
            إجمالي القطع الراكدة:
          </span>
          <span className="font-mono font-black text-slate-800 dark:text-white text-sm">
            {num(totalFrozenUnits)} قطعة
          </span>
        </div>
        <div>
          <span className="text-slate-400 dark:text-slate-400 block text-[10px] font-bold">
            عدد الأصناف غير المتحركة:
          </span>
          <span className="font-mono font-black text-indigo-700 dark:text-indigo-400 text-sm">
            {deadProducts.length} صنف
          </span>
        </div>
      </div>

      {!hasDeadStock ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-emerald-50/50 dark:bg-emerald-950/30 rounded-2xl border border-dashed border-emerald-200 dark:border-emerald-800">
          <Sparkles className="w-10 h-10 text-emerald-500 mb-2" />
          <h4 className="text-emerald-900 dark:text-emerald-200 font-bold text-sm">
            دوران مخزون ممتاز!
          </h4>
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
            جميع الأصناف المتوفرة في المخزون شهدت حركة مبيعات خلال الفترة المحددة
          </p>
        </div>
      ) : (
        <div className="flex-1 space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-bold px-1">
            <span>أكثر الأصناف تجميداً للسيولة (Top 5):</span>
            <span className="text-[10px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
              <AlertOctagon className="w-3.5 h-3.5" />
              يوصى بعمل عروض تصفية
            </span>
          </div>

          <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-2xs">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-100 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="py-2.5 px-3">المنتج</th>
                  <th className="py-2.5 px-3 text-center">المخزون المتوفر</th>
                  <th className="py-2.5 px-3 text-center">تكلفة الوحدة</th>
                  <th className="py-2.5 px-3 text-left">القيمة المجمدة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {deadProducts.slice(0, 5).map((p, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/50">
                    <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-white line-clamp-1">
                      {p.name}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700 dark:text-slate-200">
                      {num(p.stock)}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono text-slate-600 dark:text-slate-300">
                      {formatDZD(p.cost)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono font-bold text-rose-600 dark:text-rose-400">
                      {formatDZD(p.frozenValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
