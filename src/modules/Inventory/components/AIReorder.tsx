import { logger } from '../../../shared/utils/logger';
import React, { useMemo, useState } from 'react';
import { TrendingUp, ShoppingCart, Check, BrainCircuit } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';
import { GeminiProvider } from '../../../ai/providers/GeminiProvider';
import { RestockAgent } from '../../../ai/agents/RestockAgent';
import toast from 'react-hot-toast';

type ReorderItem = {
  id: string | number;
  name: string;
  category: string;
  totalStock: number;
  minStock: number;
  avgDaily: string;
  daysLeft: number;
  recommendedQty: number;
  isUrgent: boolean;
  supplier: string;
  buyPrice: number;
};

export function AIReorder() {
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { products, lang } = useInventory();
  const [poGenerated, setPoGenerated] = useState(false);

  const aiReorderList = useMemo(() => {
    const liveUrgent: ReorderItem[] = products
      .filter(p => p.shopStock + p.warehouseStock <= p.minStock)
      .map(p => {
        const totalStock = p.shopStock + p.warehouseStock;
        const avgD =
          p.salesHistory && p.salesHistory.length > 0
            ? p.salesHistory.reduce((a: number, b: { qty: number }) => a + (b.qty || 0), 0) /
              p.salesHistory.length
            : 1;
        const daysLeft = avgD > 0 ? Math.round(totalStock / avgD) : 999;

        return {
          id: p.id,
          name: p.name,
          category: p.category,
          totalStock,
          minStock: p.minStock,
          avgDaily: avgD.toFixed(1),
          daysLeft,
          recommendedQty: Math.max(10, Math.round(avgD * 15 - totalStock + p.minStock)),
          isUrgent: true,
          supplier:
            p.category === 'ألبان'
              ? 'صومام للتوزيع'
              : p.category === 'مشروبات'
                ? 'حمود بوعلام SPA'
                : 'مورد عام',
          buyPrice: p.buyPrice,
        };
      });
    return liveUrgent.sort((a, b) => a.daysLeft - b.daysLeft);
  }, [products]);

  const handleGeneratePO = async () => {
    try {
      toast.loading('جاري تحليل المخزون وتوليد الطلبيات...', { id: 'po_loading' });
      const gemini = new GeminiProvider();
      const agent = new RestockAgent(gemini);
      const plans = await agent.predict(products);
      const orderText = agent.generatePurchaseOrder(plans);
      logger.debug(orderText);
      toast.dismiss('po_loading');
      toast.success('تم توليد أمر الشراء!');
      setPoGenerated(true);
      setTimeout(() => setPoGenerated(false), 3000);
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (e) {
      toast.dismiss('po_loading');
      toast.error('فشل توليد أمر الشراء');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-indigo-500 to-purple-600 rounded-2xl p-6 md:p-8 text-white shadow-lg relative overflow-hidden">
        <div className="relative z-10 max-w-2xl">
          <div className="flex items-center gap-3 mb-4">
            <BrainCircuit className="w-8 h-8 text-indigo-200" />
            <h2 className="text-2xl font-bold">محرك الطلب التنبؤي (AI Restock)</h2>
          </div>
          <p className="text-indigo-100 leading-relaxed mb-6 text-lg">
            يقوم النظام بتحليل وتيرة مبيعاتك اليومية (Sales Velocity) لتوقع مواعيد نفاد البضائع،
            ويقترح كميات الشراء المثالية لتغطية احتياجات 15 يوماً القادمة.
          </p>
          <button
            onClick={handleGeneratePO}
            disabled={aiReorderList.length === 0 || poGenerated}
            className="px-6 py-3 bg-white text-indigo-600 font-bold rounded-xl shadow-md hover:shadow-lg transition-all active:scale-95 flex items-center gap-2 disabled:opacity-80 disabled:cursor-not-allowed"
          >
            {poGenerated ? (
              <>
                <Check className="w-5 h-5 text-emerald-500" /> تم توليد أوامر الشراء
              </>
            ) : (
              <>
                <ShoppingCart className="w-5 h-5" /> توليد أوامر شراء للموردين تلقائياً
              </>
            )}
          </button>
        </div>
        <div className="absolute right-0 top-0 opacity-10 pointer-events-none">
          <TrendingUp className="w-64 h-64 -mr-12 -mt-12" />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 bg-slate-50">
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
            قائمة المشتريات العاجلة المقترحة
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-4 text-sm font-semibold text-slate-500">المنتج</th>
                <th className="p-4 text-sm font-semibold text-slate-500">المورد المقترح</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  المخزون الحالي
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الحد الأدنى
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  متوسط البيع اليومي
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  أيام للنفاد
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الكمية المقترحة
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  التكلفة المتوقعة
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {aiReorderList.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    لا توجد منتجات تحتاج لإعادة الطلب حالياً. المخزون في مستويات آمنة.
                  </td>
                </tr>
              ) : (
                <AnimatePresence>
                  {aiReorderList.map((item: ReorderItem) => (
                    <motion.tr
                      key={item.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="hover:bg-slate-50 transition-colors"
                    >
                      <td className="p-4 font-bold text-slate-800">{item.name}</td>
                      <td className="p-4 text-slate-600">{item.supplier}</td>
                      <td className="p-4 text-center">
                        <span className="px-2 py-1 bg-rose-100 text-rose-700 font-bold rounded-lg text-sm">
                          {item.totalStock}
                        </span>
                      </td>
                      <td className="p-4 text-center text-slate-500 font-medium">
                        {item.minStock}
                      </td>
                      <td className="p-4 text-center text-slate-700 font-bold">
                        {item.avgDaily} حبة
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2 py-1 rounded-lg text-xs font-bold ${item.daysLeft <= 2 ? 'bg-rose-500 text-white' : 'bg-amber-100 text-amber-700'}`}
                        >
                          {item.daysLeft} أيام
                        </span>
                      </td>
                      <td className="p-4 text-center font-bold text-indigo-600">
                        + {item.recommendedQty}
                      </td>
                      <td className="p-4 text-center font-bold text-slate-700">
                        {(item.recommendedQty * item.buyPrice).toLocaleString('en-US')} دج
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
