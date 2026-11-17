import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { PackageX, AlertOctagon, Sparkles } from 'lucide-react';
import { formatDZD, num } from '../../../shared/utils/format';
import { useStore, type AppState } from '../../../store/useStore';
import type { Product, ErpDocument } from '../../../shared/types';

interface DeadStockCardProps {
  documents: ErpDocument[];
  filters?: { from: string; to: string };
}

export function DeadStockCard({ documents }: DeadStockCardProps) {
  const products = useStore((state: AppState) => state.products) as Product[] | undefined;

  const { deadProducts, totalFrozenValue, totalFrozenUnits } = useMemo(() => {
    const allProds = Array.isArray(products) ? products : [];

    // Collect IDs of all products sold in the given period
    const soldProductIds = new Set<string>();

    for (const doc of documents) {
      const isCancelled =
        doc.status === 'cancelled' || doc.status === 'ملغاة' || doc.isVoided === true;
      if (isCancelled || doc.type === 'return') continue;

      let detailsObj: Record<string, unknown> = {};
      if (typeof doc.details === 'string') {
        try {
          detailsObj = JSON.parse(doc.details);
        } catch {
          /* ignore */
        }
      } else if (doc.details && typeof doc.details === 'object') {
        detailsObj = doc.details as Record<string, unknown>;
      }

      const cart = Array.isArray(detailsObj.cart)
        ? detailsObj.cart
        : Array.isArray(doc.details)
          ? doc.details
          : [];

      for (const item of cart) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const pid = rec.productId != null ? String(rec.productId) : String(rec.id || '');
          if (pid) {
            soldProductIds.add(pid);
          }
        }
      }
    }

    // Find products with positive stock that had zero sales in this period
    const dead: Array<{
      id: string | number;
      name: string;
      stock: number;
      cost: number;
      frozenValue: number;
    }> = [];

    let totalVal = 0;
    let totalUnits = 0;

    for (const p of allProds) {
      const currentStock = Number(p.shopStock ?? p.warehouseStock ?? 0);
      if (currentStock <= 0) continue;

      const pIdStr = String(p.id);
      if (!soldProductIds.has(pIdStr)) {
        // Unsold product with positive stock
        const cost = Number(
          p.buyPrice ?? (p.sellPrice ? p.sellPrice * 0.7 : p.price ? p.price * 0.7 : 0)
        );
        const frozen = currentStock * cost;

        dead.push({
          id: p.id,
          name: p.name || 'منتج غير معروف',
          stock: currentStock,
          cost,
          frozenValue: frozen,
        });

        totalVal += frozen;
        totalUnits += currentStock;
      }
    }

    // Sort by highest frozen capital
    dead.sort((a, b) => b.frozenValue - a.frozenValue);

    return {
      deadProducts: dead,
      totalFrozenValue: totalVal,
      totalFrozenUnits: totalUnits,
    };
  }, [products, documents]);

  const hasDeadStock = deadProducts.length > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-slate-100 text-slate-700 rounded-xl">
            <PackageX className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 text-lg">الأصناف الراكدة والمخزون المجمد</h3>
            <p className="text-xs text-slate-500 font-medium">
              أصناف متوفرة في الرفوف لم تسجل أي حركة بيع خلال الفترة المحددة
            </p>
          </div>
        </div>
      </div>

      {/* Frozen Capital Highlight Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl mb-4 text-xs">
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">
            القيمة المالية المجمدة:
          </span>
          <span className="font-mono font-black text-rose-600 text-sm">
            {formatDZD(totalFrozenValue)}
          </span>
        </div>
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">إجمالي القطع الراكدة:</span>
          <span className="font-mono font-black text-slate-800 text-sm">
            {num(totalFrozenUnits)} قطعة
          </span>
        </div>
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">
            عدد الأصناف غير المتحركة:
          </span>
          <span className="font-mono font-black text-indigo-700 text-sm">
            {deadProducts.length} صنف
          </span>
        </div>
      </div>

      {!hasDeadStock ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-emerald-50/50 rounded-2xl border border-dashed border-emerald-200">
          <Sparkles className="w-10 h-10 text-emerald-500 mb-2" />
          <h4 className="text-emerald-900 font-bold text-sm">دوران مخزون ممتاز!</h4>
          <p className="text-xs text-emerald-700">
            جميع الأصناف المتوفرة في المخزون شهدت حركة مبيعات خلال الفترة المحددة
          </p>
        </div>
      ) : (
        <div className="flex-1 space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 font-bold px-1">
            <span>أكثر الأصناف تجميداً للسيولة (Top 5):</span>
            <span className="text-[10px] text-amber-600 flex items-center gap-1">
              <AlertOctagon className="w-3.5 h-3.5" />
              يوصى بعمل عروض تصفية
            </span>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-100 text-slate-600 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">المنتج</th>
                  <th className="py-2.5 px-3 text-center">المخزون المتوفر</th>
                  <th className="py-2.5 px-3 text-center">تكلفة الوحدة</th>
                  <th className="py-2.5 px-3 text-left">القيمة المجمدة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deadProducts.slice(0, 5).map((p, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-medium text-slate-800 line-clamp-1">
                      {p.name}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                      {num(p.stock)}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono text-slate-600">
                      {formatDZD(p.cost)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono font-bold text-rose-600">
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
