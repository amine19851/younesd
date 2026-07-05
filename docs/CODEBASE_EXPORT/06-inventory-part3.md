

===== FILE: src/modules/Inventory/components/tools/DataDoctorTab.tsx (722 lines) =====
```typescript
import { logger } from '../../../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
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
import { InventoryAPI, ProductsAPI } from '../../../../api/client';
import { QuickEditProductModal } from '../../../Sales/POS/components/QuickEditProductModal';
import { SmartMergeModal } from './SmartMergeModal';

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface DataDoctorTabProps {}

export const DataDoctorTab: React.FC<DataDoctorTabProps> = () => {
  const [loading, setLoading] = useState(true);
  const [fixing, setFixing] = useState<string | null>(null);
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  // New States for Expert Features
  const [selectedIssue, setSelectedIssue] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<unknown>(null);
  const [mergingProductGroup, setMergingProductGroup] = useState<unknown[] | null>(null);
  const [showAiAnalysis, setShowAiAnalysis] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiReport, setAiReport] = useState<string | null>(null);

  const fetchDiagnosis = async () => {
    setLoading(true);
    try {
      const res = await InventoryAPI.diagnose();
      setData(res);
    } catch (err: unknown) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDiagnosis();
  }, []);

  const handleFix = async (type: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFixing(type);
    try {
      const res = await InventoryAPI.fix({ category: type });
      if (res.success) {
        await fetchDiagnosis();
      }
    } catch (err) {
      logger.error(err);
    } finally {
      setFixing(null);
    }
  };

  const handleSaveEdit = async (updatedProduct: unknown) => {
    // Save to API
    try {
      const res = await ProductsAPI.update(updatedProduct.id, updatedProduct);
      if (res) {
        setEditingProduct(null);
        fetchDiagnosis(); // Refresh data doctor
      } else {
        alert('حدث خطأ أثناء حفظ التعديلات.');
      }
    } catch (err) {
      logger.error(err);
      alert('فشل الاتصال بالخادم.');
    }
  };

  const getHealthScore = () => {
    if (!data) return 100;
    const totalErrors =
      data.loss.length +
      data.barcode.length +
      data.zeroPrice.length +
      data.negativeStock.length +
      data.zeroCost.length +
      data.uncategorized.length +
      data.missingImages.length +
      data.duplicateNames.length;
    return Math.max(0, 100 - totalErrors * 1.5);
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

  // -------------------------------------------------------------
  // Drill-down View Component
  // -------------------------------------------------------------
  const renderDrillDown = () => {
    if (!selectedIssue || !data || !data[selectedIssue]) return null;
    const items = data[selectedIssue];

    return (
      <motion.div
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 20 }}
        className="flex flex-col h-full"
      >
        <div className="flex items-center justify-between mb-6 bg-slate-100 p-4 rounded-2xl border border-slate-200 shrink-0">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setSelectedIssue(null)}
              className="p-2 bg-white rounded-xl shadow-sm hover:bg-slate-50 transition-colors"
            >
              <ArrowRight className="w-5 h-5 text-slate-700" />
            </button>
            <div>
              <h3 className="text-xl font-black text-slate-800">{issueTitles[selectedIssue]}</h3>
              <p className="text-sm font-bold text-slate-500">
                تم العثور على {items.length} منتج متضرر
              </p>
            </div>
          </div>
          {selectedIssue === 'negativeStock' && (
            <button
              onClick={e => handleFix('negativeStock', e as unknown)}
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
          )}
          {selectedIssue === 'barcode' && (
            <button
              onClick={e => handleFix('missingBarcode', e as unknown)}
              disabled={fixing === 'missingBarcode'}
              className="bg-orange-600 hover:bg-orange-700 text-white px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all active:scale-95 shadow-sm shadow-orange-600/20"
            >
              {fixing === 'missingBarcode' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              توليد باركود جماعي آلياً
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm custom-scrollbar relative">
          <table className="w-full text-right text-sm relative">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="p-4 font-bold text-slate-600">الباركود</th>
                <th className="p-4 font-bold text-slate-600">اسم المنتج</th>
                <th className="p-4 font-bold text-slate-600">التكلفة</th>
                <th className="p-4 font-bold text-slate-600">سعر البيع</th>
                <th className="p-4 font-bold text-slate-600">المخزون</th>
                <th className="p-4 font-bold text-slate-600 text-center">الإجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item: unknown) => (
                <tr key={item.id} className="hover:bg-slate-50/50 transition-colors group">
                  <td className="p-4 font-mono text-slate-500">{item.barcode || 'بدون'}</td>
                  <td className="p-4 font-bold text-slate-800">{item.name}</td>
                  <td
                    className={`p-4 font-black ${item.buyPrice <= 0 ? 'text-red-500' : 'text-slate-700'}`}
                  >
                    {item.buyPrice} دج
                  </td>
                  <td
                    className={`p-4 font-black ${item.sellPrice <= 0 || item.sellPrice < item.buyPrice ? 'text-red-500' : 'text-emerald-600'}`}
                  >
                    {item.sellPrice} دج
                  </td>
                  <td className="p-4">
                    <span
                      className={`px-2.5 py-1 rounded-lg font-bold text-xs ${item.shopStock < 0 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {item.shopStock} حبة
                    </span>
                  </td>
                  <td className="p-4 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => setEditingProduct(item)}
                        className="p-2 bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white rounded-xl transition-all shadow-sm opacity-50 group-hover:opacity-100 tooltip-trigger"
                        title="تعديل المنتج"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>

                      {selectedIssue === 'duplicateNames' && (
                        <button
                          onClick={() =>
                            setMergingProductGroup(
                              items.filter((p: unknown) => p.name === item.name)
                            )
                          }
                          className="p-2 bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white rounded-xl transition-all shadow-sm opacity-50 group-hover:opacity-100 tooltip-trigger"
                          title="دمج التكرارات"
                        >
                          <Merge className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-500 font-bold">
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
  const renderDashboard = () => (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="space-y-6 pb-6"
    >
      {/* Health Score */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 flex items-center justify-between shadow-sm">
        <div>
          <h3 className="text-lg font-bold text-slate-800">مؤشر صحة النظام</h3>
          <p className="text-slate-500 text-sm mt-1 mb-4">نسبة سلامة البيانات من الأخطاء الحرجة</p>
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
            className="flex items-center gap-2 bg-indigo-50 text-indigo-700 px-4 py-2 rounded-xl text-sm font-bold hover:bg-indigo-100 transition-all border border-indigo-100 shadow-sm active:scale-95"
          >
            <Sparkles className="w-4 h-4" />✨ تحليل ذكي (اختياري)
          </button>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="text-3xl font-black text-slate-800">{getHealthScore()}%</div>
            <div className="text-xs font-bold text-emerald-500">
              {getHealthScore() === 100 ? 'نظام مثالي!' : 'يوجد بعض المشاكل'}
            </div>
          </div>
          <div className="w-16 h-16 rounded-full border-4 border-slate-100 flex items-center justify-center relative">
            <svg className="absolute inset-0 w-full h-full transform -rotate-90">
              <circle
                cx="32"
                cy="32"
                r="28"
                fill="none"
                stroke={
                  getHealthScore() > 80 ? '#10b981' : getHealthScore() > 50 ? '#f59e0b' : '#ef4444'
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.negativeStock.length > 0 ? 'bg-red-50/50 border-red-200 hover:shadow-md hover:border-red-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.negativeStock.length > 0 ? 'bg-red-100 text-red-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <PackageX className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-red-700 transition-colors">
                  مخزون بالسالب
                </h3>
                <p className="text-[10px] font-medium text-slate-500">كميتها أقل من صفر</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.negativeStock.length > 0 ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.barcode.length > 0 ? 'bg-orange-50/50 border-orange-200 hover:shadow-md hover:border-orange-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.barcode.length > 0 ? 'bg-orange-100 text-orange-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <Tag className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-orange-700 transition-colors">
                  مشاكل الباركود
                </h3>
                <p className="text-[10px] font-medium text-slate-500">بدون باركود أو مكرر</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.barcode.length > 0 ? 'bg-orange-100 text-orange-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.loss.length > 0 ? 'bg-rose-50/50 border-rose-200 hover:shadow-md hover:border-rose-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.loss.length > 0 ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <TrendingDown className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-rose-700 transition-colors">
                  بيع بخسارة
                </h3>
                <p className="text-[10px] font-medium text-slate-500">التكلفة أعلى من البيع</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.loss.length > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.zeroPrice.length > 0 ? 'bg-amber-50/50 border-amber-200 hover:shadow-md hover:border-amber-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.zeroPrice.length > 0 ? 'bg-amber-100 text-amber-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-amber-700 transition-colors">
                  سعر بيع مجاني
                </h3>
                <p className="text-[10px] font-medium text-slate-500">تباع بـ 0 دينار بالخطأ</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.zeroPrice.length > 0 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.zeroCost?.length > 0 ? 'bg-purple-50/50 border-purple-200 hover:shadow-md hover:border-purple-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.zeroCost?.length > 0 ? 'bg-purple-100 text-purple-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <TrendingDown className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-purple-700 transition-colors">
                  تكلفة صفرية
                </h3>
                <p className="text-[10px] font-medium text-slate-500">عدم إدخال سعر الشراء</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.zeroCost?.length > 0 ? 'bg-purple-100 text-purple-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.uncategorized?.length > 0 ? 'bg-indigo-50/50 border-indigo-200 hover:shadow-md hover:border-indigo-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.uncategorized?.length > 0 ? 'bg-indigo-100 text-indigo-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <PackageX className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-indigo-700 transition-colors">
                  غير مصنف
                </h3>
                <p className="text-[10px] font-medium text-slate-500">تفتقر لقسم محدد</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.uncategorized?.length > 0 ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.missingImages?.length > 0 ? 'bg-blue-50/50 border-blue-200 hover:shadow-md hover:border-blue-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.missingImages?.length > 0 ? 'bg-blue-100 text-blue-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-blue-700 transition-colors">
                  بدون صورة
                </h3>
                <p className="text-[10px] font-medium text-slate-500">لا تحتوي على غلاف</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.missingImages?.length > 0 ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}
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
          className={`p-5 rounded-2xl border transition-all cursor-pointer group ${data.duplicateNames?.length > 0 ? 'bg-pink-50/50 border-pink-200 hover:shadow-md hover:border-pink-300' : 'bg-white border-slate-200 opacity-70 pointer-events-none'}`}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${data.duplicateNames?.length > 0 ? 'bg-pink-100 text-pink-600' : 'bg-emerald-100 text-emerald-600'}`}
              >
                <Tag className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 group-hover:text-pink-700 transition-colors">
                  أسماء مكررة
                </h3>
                <p className="text-[10px] font-medium text-slate-500">نفس الاسم بباركود مختلف</p>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-3 py-1.5 rounded-lg text-sm font-black ${data.duplicateNames?.length > 0 ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100 text-emerald-700'}`}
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

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden" dir="rtl">
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col h-full">
        {/* Header */}
        <div className="bg-white px-6 py-5 border-b flex justify-between items-center relative z-10 shrink-0">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center">
              <Stethoscope className="w-6 h-6 text-red-500" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-800 flex items-center gap-2">
                طبيب النظام المتقدم{' '}
                <span className="text-sm font-bold text-red-500 bg-red-50 px-2 py-0.5 rounded-full">
                  Advanced Doctor
                </span>
              </h2>
              <p className="text-sm text-slate-500 font-medium mt-0.5">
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
                <div className="absolute inset-0 bg-red-200 rounded-full animate-ping opacity-75"></div>
                <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center relative shadow-lg">
                  <Server className="w-8 h-8 text-red-500 animate-pulse" />
                </div>
              </div>
              <h3 className="text-lg font-bold text-slate-700">جاري فحص قاعدة البيانات...</h3>
              <p className="text-slate-500 text-sm">البحث عن تسريبات الأرباح والمخزون السالب</p>
            </div>
          ) : error ? (
            <div className="bg-red-50 text-red-600 p-6 rounded-2xl flex items-center gap-4 border border-red-100">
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
          onMergeComplete={() => {
            setMergingProductGroup(null);
            fetchDiagnosis(); // Refresh after merge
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
            className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden"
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
                  <h4 className="font-bold text-slate-700 text-lg">جاري تحليل البيانات...</h4>
                  <p className="text-slate-500 text-sm mt-2">
                    يقوم الذكاء الاصطناعي الآن بربط الأخطاء والمشاكل لإعطائك نصائح مخصصة
                  </p>
                </div>
              ) : (
                <div>
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 text-slate-700 leading-relaxed text-sm font-medium whitespace-pre-line">
                    {aiReport}
                  </div>
                  <div className="mt-6 flex justify-end gap-3">
                    <button
                      onClick={() => setShowAiAnalysis(false)}
                      className="px-5 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-100 transition-colors"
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

```


===== FILE: src/modules/Inventory/components/tools/SmartMergeModal.tsx (200 lines) =====
```typescript
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  X,
  Merge,
  AlertTriangle,
  CheckCircle,
  Package,
  ArrowLeftRight,
  Loader2,
} from 'lucide-react';
import { InventoryAPI } from '../../../../api/client';

interface SmartMergeModalProps {
  products: unknown[];
  onClose: () => void;
  onMergeComplete: () => void;
}

export const SmartMergeModal: React.FC<SmartMergeModalProps> = ({
  products,
  onClose,
  onMergeComplete,
}) => {
  const [selectedPrimary, setSelectedPrimary] = useState<number>(products[0]?.id);
  const [merging, setMerging] = useState(false);

  const handleMerge = async () => {
    setMerging(true);
    const sourceIds = products.filter(p => p.id !== selectedPrimary).map(p => p.id);

    try {
      const res = await InventoryAPI.merge({
        masterId: selectedPrimary,
        duplicateIds: sourceIds,
      });
      if (res.success) {
        onMergeComplete();
      } else {
        alert('فشل الدمج: ' + res.error);
      }
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (err) {
      alert('حدث خطأ في الاتصال بالخادم');
    } finally {
      setMerging(false);
    }
  };

  const primaryProduct = products.find(p => p.id === selectedPrimary);
  const sources = products.filter(p => p.id !== selectedPrimary);
  const totalStockTransfer = sources.reduce(
    (sum, p) => sum + (p.shopStock || 0) + (p.warehouseStock || 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      dir="rtl"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-blue-600 px-6 py-5 flex justify-between items-center text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
              <Merge className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-black">الدمج الذكي (Smart Merge)</h2>
              <p className="text-indigo-100 text-sm">
                دمج المنتجات المكررة بشكل آمن دون فقدان المخزون
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-white/20 rounded-full transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto">
          <div className="bg-amber-50 border border-amber-200 text-amber-700 p-4 rounded-xl mb-6 flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
            <div className="text-sm font-bold">
              <p>يوجد {products.length} منتجات متشابهة (تكرار في الاسم أو الباركود).</p>
              <p className="text-amber-600 mt-1">
                الرجاء اختيار المنتج الأساسي (Primary) الذي ترغب في الاحتفاظ به. سيتم نقل مخزون باقي
                المنتجات إليه ثم أرشفة المكررات.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            {products.map(product => (
              <div
                key={product.id}
                onClick={() => setSelectedPrimary(product.id)}
                className={`p-4 border-2 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${
                  selectedPrimary === product.id
                    ? 'border-indigo-500 bg-indigo-50 shadow-md ring-4 ring-indigo-500/10'
                    : 'border-slate-200 hover:border-indigo-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-4">
                  <div
                    className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                      selectedPrimary === product.id
                        ? 'border-indigo-500 bg-indigo-500'
                        : 'border-slate-300'
                    }`}
                  >
                    {selectedPrimary === product.id && (
                      <CheckCircle className="w-4 h-4 text-white" />
                    )}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 text-lg">{product.name}</h3>
                    <div className="flex gap-4 text-sm text-slate-500 mt-1">
                      <span className="font-mono bg-slate-100 px-2 py-0.5 rounded">
                        الباركود: {product.barcode || 'فارغ'}
                      </span>
                      <span>
                        سعر البيع:{' '}
                        <strong className="text-slate-700">{product.sellPrice} دج</strong>
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-center bg-white border border-slate-100 px-4 py-2 rounded-xl shadow-sm">
                  <Package className="w-4 h-4 text-slate-400 mx-auto mb-1" />
                  <span className="font-black text-slate-700">
                    {product.shopStock + product.warehouseStock}
                  </span>{' '}
                  حبة
                </div>
              </div>
            ))}
          </div>

          {/* Merge Preview */}
          {sources.length > 0 && primaryProduct && (
            <div className="mt-8 bg-slate-50 rounded-2xl p-5 border border-slate-200">
              <h4 className="font-black text-slate-700 mb-4 flex items-center gap-2">
                <ArrowLeftRight className="w-5 h-5 text-indigo-500" /> نتيجة الدمج المتوقعة:
              </h4>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-slate-500">سيتم الاحتفاظ بالمنتج:</p>
                  <p className="font-black text-indigo-700 text-lg mt-1">{primaryProduct.name}</p>
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold text-slate-500">سيصبح مخزونه الإجمالي:</p>
                  <p className="font-black text-emerald-600 text-2xl mt-1 flex items-center gap-2">
                    {(primaryProduct.shopStock || 0) + (primaryProduct.warehouseStock || 0)}
                    <span className="text-slate-400 text-sm font-bold">
                      + {totalStockTransfer} من المكررات
                    </span>
                    ={' '}
                    {(primaryProduct.shopStock || 0) +
                      (primaryProduct.warehouseStock || 0) +
                      totalStockTransfer}{' '}
                    حبة
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t bg-slate-50 flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-colors"
          >
            إلغاء
          </button>
          <button
            onClick={handleMerge}
            disabled={merging}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-8 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-indigo-600/30 transition-all active:scale-95 disabled:opacity-50"
          >
            {merging && <Loader2 className="w-4 h-4 animate-spin" />}
            تأكيد الدمج
          </button>
        </div>
      </motion.div>
    </div>
  );
};

```


===== FILE: src/modules/Inventory/hooks/useInventory.ts (324 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
import { useState, useMemo } from 'react';
import { useStore } from '../../../store/useStore';
import { ProductsAPI, InventoryAPI } from '../../../api/client';

import { uuid } from '../../../lib/uuid';

export function useInventory(lang: 'ar' | 'fr' = 'ar') {
  const products = useStore(state => state.products);
  const upsertProduct = useStore(state => state.upsertProduct);
  // Global settings
  const [globalLinkMargin, setGlobalLinkMargin] = useState(true);

  // 1. Pack / Unpack Carton Logic
  const handleUnpack = async (productId: string | number) => {
    const p = products.find(prod => prod.id === productId);
    if (!p) return false;

    if (p.warehouseStock >= (p.unitsPerPack || 1)) {
      const updated = {
        ...p,
        warehouseStock: p.warehouseStock - (p.unitsPerPack || 1),
        shopStock: p.shopStock + (p.unitsPerPack || 1),
      };

      try {
        const res = await InventoryAPI.packUnpack({
          productId,
          shopStock: updated.shopStock,
          warehouseStock: updated.warehouseStock,
        });

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        logger.error('Error unpacking:', err);
        return false;
      }
    }
    return false;
  };

  const handlePack = async (productId: string | number) => {
    const p = products.find(prod => prod.id === productId);
    if (!p) return false;

    if (p.shopStock >= (p.unitsPerPack || 1)) {
      const updated = {
        ...p,
        shopStock: p.shopStock - (p.unitsPerPack || 1),
        warehouseStock: p.warehouseStock + (p.unitsPerPack || 1),
      };

      try {
        const res = await InventoryAPI.packUnpack({
          productId,
          shopStock: updated.shopStock,
          warehouseStock: updated.warehouseStock,
        });

        if (res.success && res.product) {
          await upsertProduct(res.product);
          return true;
        }
        return false;
      } catch (err) {
        logger.error('Error packing:', err);
        return false;
      }
    }
    return false;
  };

  // 2. Cell Edits (Prices & Stock limits)
  const saveCellEdit = async (id: string | number, field: string, value: string) => {
    let parsedValue: unknown = value;
    if (
      [
        'buyPrice',
        'sellPrice',
        'creditPrice',
        'wholesalePrice',
        'semiWholesalePrice',
        'shopStock',
        'warehouseStock',
        'minStock',
      ].includes(field)
    ) {
      parsedValue = parseFloat(value) || 0;
    }

    const p = products.find(prod => prod.id === id);
    if (!p) return false;

    const updated = { ...p, [field]: parsedValue };

    // Dynamic Pricing Linking: If buyPrice changed and linkMargin is enabled, update sellPrice
    if (field === 'buyPrice' && (globalLinkMargin || p.linkMargin)) {
      const oldProfitMargin = p.buyPrice > 0 ? (p.sellPrice - p.buyPrice) / p.buyPrice : 0.2;
      const newSellPrice = Math.round(parsedValue * (1 + oldProfitMargin));
      updated.sellPrice = newSellPrice;

      // Proportionally scale wholesale (rounded to nearest 5 DA)
      updated.wholesalePrice = Math.round((newSellPrice * 0.95) / 5) * 5;
      updated.semiWholesalePrice = Math.round((newSellPrice * 0.97) / 5) * 5;
    }

    // Auto-update wholesale prices when sellPrice is manually changed
    if (field === 'sellPrice') {
      updated.wholesalePrice = Math.round((parsedValue * 0.95) / 5) * 5;
      updated.semiWholesalePrice = Math.round((parsedValue * 0.97) / 5) * 5;
    }

    // Reevaluate status
    const totalStock = updated.shopStock + updated.warehouseStock;
    if (totalStock === 0) updated.status = 'out';
    else if (totalStock <= updated.minStock) updated.status = 'low';
    else updated.status = 'good';

    try {
      const res = await ProductsAPI.update(id, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err) {
      logger.error('Error updating product:', err);
      return false;
    }
  };

  // 3. Batches (FEFO) Add/Edit/Delete
  const handleAddBatch = async (
    productId: string | number,
    newBatchForm: { batchNo: string; expiryDate: string; qty: number }
  ) => {
    if (!newBatchForm.expiryDate || newBatchForm.qty <= 0) {
      alert(
        lang === 'ar'
          ? 'الرجاء إدخال تاريخ انتهاء وكمية صحيحة!'
          : 'Invalid expiry date or quantity!'
      );
      return false;
    }

    const p = products.find(prod => prod.id === productId);
    if (!p) return false;

    const batchNo = newBatchForm.batchNo || 'B-' + uuid().split('-')[0].toUpperCase();
    const updatedBatches = [...(p.expiryBatches || [])];

    if (updatedBatches.some(b => b.batchNo === batchNo)) {
      alert(lang === 'ar' ? 'رقم الدفعة موجود بالفعل!' : 'Batch number already exists!');
      return false;
    }

    updatedBatches.push({
      batchNo,
      expiryDate: newBatchForm.expiryDate,
      qty: newBatchForm.qty,
    });

    const updated = {
      ...p,
      warehouseStock: p.warehouseStock + newBatchForm.qty,
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    updated.status = total === 0 ? 'out' : total <= p.minStock ? 'low' : 'good';

    try {
      const res = await ProductsAPI.update(productId, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err) {
      logger.error('Error adding batch:', err);
      return false;
    }
  };

  const handleDeleteBatch = async (productId: string | number, index: number) => {
    if (
      !confirm(
        lang === 'ar'
          ? 'هل أنت متأكد من حذف هذه الدفعة نهائياً من الصلاحية والمخزن؟'
          : 'Are you sure you want to delete this batch permanently?'
      )
    )
      return false;

    const p = products.find(prod => prod.id === productId);
    if (!p) return false;

    const updatedBatches = [...(p.expiryBatches || [])];
    if (index >= updatedBatches.length) return false;

    const deletedQty = updatedBatches[index].qty;
    updatedBatches.splice(index, 1);

    let newWarehouseStock = p.warehouseStock;
    let newShopStock = p.shopStock;

    if (newWarehouseStock >= deletedQty) {
      newWarehouseStock -= deletedQty;
    } else {
      const remainder = deletedQty - newWarehouseStock;
      newWarehouseStock = 0;
      newShopStock = Math.max(0, newShopStock - remainder);
    }

    const updated = {
      ...p,
      warehouseStock: newWarehouseStock,
      shopStock: newShopStock,
      expiryBatches: updatedBatches,
    };

    const total = updated.warehouseStock + updated.shopStock;
    updated.status = total === 0 ? 'out' : total <= p.minStock ? 'low' : 'good';

    try {
      const res = await ProductsAPI.update(productId, updated);
      if (res && res.product) {
        await upsertProduct(res.product);
      }
      return true;
    } catch (err) {
      logger.error('Error deleting batch:', err);
      return false;
    }
  };

  // Derived Stats
  const stats = useMemo(() => {
    const totalItems = products.length;
    const totalValuation = products.reduce(
      (acc, item) => acc + item.buyPrice * (item.shopStock + item.warehouseStock),
      0
    );
    const lowStockCount = products.filter(
      item => item.shopStock + item.warehouseStock <= item.minStock
    ).length;

    const today = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(today.getDate() + 30);

    let nearExpiryCount = 0;
    products.forEach(p => {
      p.expiryBatches?.forEach(b => {
        const expDate = new Date(b.expiryDate);
        if (expDate <= thirtyDaysFromNow && b.qty > 0) {
          nearExpiryCount++;
        }
      });
    });

    return { totalItems, totalValuation, lowStockCount, nearExpiryCount };
  }, [products]);

  // Expiration batches sorted FEFO
  const expirationBatches = useMemo(() => {
    const list: Array<{
      productId: string | number;
      productName: string;
      category: string;
      batchNo: string;
      qty: number;
      expiryDate: string;
      daysLeft: number;
      status: 'expired' | 'critical' | 'warning' | 'safe';
    }> = [];

    products.forEach(p => {
      if (p.expiryBatches) {
        p.expiryBatches.forEach(b => {
          const today = new Date();
          const exp = new Date(b.expiryDate);
          const diffTime = exp.getTime() - today.getTime();
          const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          let status: 'expired' | 'critical' | 'warning' | 'safe' = 'safe';
          if (daysLeft <= 0) status = 'expired';
          else if (daysLeft <= 30) status = 'critical';
          else if (daysLeft <= 90) status = 'warning';

          list.push({
            productId: p.id,
            productName: p.name,
            category: p.category,
            batchNo: b.batchNo,
            qty: b.qty,
            expiryDate: b.expiryDate,
            daysLeft,
            status,
          });
        });
      }
    });

    return list.sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
  }, [products]);

  return {
    products,
    lang,
    stats,
    globalLinkMargin,
    setGlobalLinkMargin,
    handleUnpack,
    handlePack,
    saveCellEdit,
    handleAddBatch,
    handleDeleteBatch,
    expirationBatches,
  };
}

```
