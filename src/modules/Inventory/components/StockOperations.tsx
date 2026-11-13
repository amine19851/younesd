import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import { notify } from '../../../shared/notify';
import { normalizeArabic } from '../../../shared/utils/normalizeArabic';
import {
  Search,
  Save,
  History,
  Check,
  FileText,
  BarChart2,
  Trash2,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import { computeBulkReconciliationSummary } from '../sessions/logic/calcAdjustment';
import { useInventory } from '../hooks/useInventory';
import { useStore, type AppState } from '../../../store/useStore';
import { InventoryAPI, apiFetch } from '../../../api/client';
import type { ErpDocument, Product } from '../../../shared/types';

import { uuid } from '../../../lib/uuid';

type BulkItem = {
  product: Product;
  productId: string | number;
  shopStock: number;
  warehouseStock: number;
  buyPrice: number;
};

type InventoryAdjustmentResponse = {
  success?: boolean;
  product?: Product;
  error?: string;
};

type LedgerRow = {
  id: string | number;
  posting_date: string;
  productName: string;
  productBarcode: string;
  location: 'shop' | 'warehouse' | string;
  qty_change: number;
  valuation_rate: number;
  voucher_type: string;
  voucher_ref?: string | null;
};

type ValuationData = {
  totalValue: number;
  totalRetailValue?: number;
  expectedProfit?: number;
  marginPercent?: number;
  totalQty: number;
  categoryBreakdown: Record<
    string,
    { qty: number; value: number; retailValue?: number; profit?: number }
  >;
};

type ParsedScrapDetails = {
  productName?: string;
  reason?: string;
  diff?: number;
};

const parseScrapDetails = (details: ErpDocument['details']): ParsedScrapDetails => {
  if (typeof details === 'string') {
    try {
      const parsed = JSON.parse(details) as ParsedScrapDetails;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  return details && typeof details === 'object' ? (details as ParsedScrapDetails) : {};
};

export function StockOperations() {
  const { products } = useInventory();
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const [activeTab, setActiveTab] = useState<'single' | 'bulk' | 'ledger' | 'valuation'>('single');
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string | number | null>(null);

  const [auditForm, setAuditForm] = useState({
    actualShopStock: 0,
    actualWarehouseStock: 0,
    reason: 'عجز جرد',
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);

  // Bulk Reconciliation State
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkItems, setBulkItems] = useState<BulkItem[]>([]);
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);
  const [showBulkConfirmModal, setShowBulkConfirmModal] = useState(false);

  // Ledger Log State
  const [ledgerEntries, setLedgerEntries] = useState<LedgerRow[]>([]);
  const [ledgerFilter, setLedgerFilter] = useState('');
  const [isLedgerLoading, setIsLedgerLoading] = useState(false);

  // Valuation State
  const [valuationData, setValuationData] = useState<ValuationData | null>(null);
  const [isValuationLoading, setIsValuationLoading] = useState(false);

  const normSearch = normalizeArabic(search);
  const filteredProducts = products
    .filter((p: Product) => {
      if (!normSearch) return true;
      return (
        normalizeArabic(p.name).includes(normSearch) ||
        normalizeArabic(p.barcode).includes(normSearch)
      );
    })
    .slice(0, 10);

  const normBulkSearch = normalizeArabic(bulkSearch);
  const filteredBulkProducts = products
    .filter(
      (p: Product) =>
        (!normBulkSearch ||
          normalizeArabic(p.name).includes(normBulkSearch) ||
          normalizeArabic(p.barcode).includes(normBulkSearch)) &&
        !bulkItems.some((item: BulkItem) => item.productId === p.id)
    )
    .slice(0, 10);

  const selectedProductRecord = products.find((prod: Product) => prod.id === selectedProduct);
  const estimatedAdjustmentValue = selectedProductRecord
    ? (auditForm.actualShopStock -
        selectedProductRecord.shopStock +
        (auditForm.actualWarehouseStock - selectedProductRecord.warehouseStock)) *
      selectedProductRecord.buyPrice
    : 0;

  const handleSelect = (id: string | number) => {
    const p = products.find((prod: Product) => prod.id === id);
    if (p) {
      setSelectedProduct(id);
      setAuditForm({
        actualShopStock: p.shopStock,
        actualWarehouseStock: p.warehouseStock,
        reason: 'عجز جرد',
      });
      setSearch(p.name);
    }
  };

  const handleAuditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;

    const p = products.find((prod: Product) => prod.id === selectedProduct);
    if (!p) return;

    setIsSubmitting(true);

    try {
      const result = (await InventoryAPI.adjust({
        productId: p.id,
        countedShop: auditForm.actualShopStock,
        countedWarehouse: auditForm.actualWarehouseStock,
        reason: auditForm.reason,
        idempotencyKey: uuid(),
      })) as InventoryAdjustmentResponse;

      setSuccessMsg(true);
      if (result && result.success && result.product) {
        await upsertProduct(result.product);
      }
      setTimeout(() => {
        setSuccessMsg(false);
        setSelectedProduct(null);
        setSearch('');
      }, 2000);
    } catch (err) {
      logger.error(err);
      notify.error('خطأ في الاتصال بالخادم.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Bulk Reconciliation Functions
  const addBulkItem = (p: Product) => {
    if (bulkItems.some((item: BulkItem) => item.productId === p.id)) return;
    setBulkItems([
      ...bulkItems,
      {
        product: p,
        productId: p.id,
        shopStock: p.shopStock,
        warehouseStock: p.warehouseStock,
        buyPrice: p.buyPrice,
      },
    ]);
    setBulkSearch('');
  };

  const removeBulkItem = (productId: string | number) => {
    setBulkItems(bulkItems.filter((item: BulkItem) => item.productId !== productId));
  };

  const updateBulkItemStock = (
    productId: string | number,
    field: 'shopStock' | 'warehouseStock',
    val: number
  ) => {
    setBulkItems(
      bulkItems.map((item: BulkItem) => {
        if (item.productId === productId) {
          return { ...item, [field]: val };
        }
        return item;
      })
    );
  };

  const bulkSummary = React.useMemo(() => {
    return computeBulkReconciliationSummary(
      bulkItems.map(item => ({
        systemShop: item.product.shopStock,
        systemWarehouse: item.product.warehouseStock,
        countedShop: item.shopStock,
        countedWarehouse: item.warehouseStock,
        buyPrice: item.buyPrice,
      }))
    );
  }, [bulkItems]);

  const handleBulkSubmit = async () => {
    if (bulkItems.length === 0) return;
    setIsBulkSubmitting(true);
    try {
      const data = await apiFetch<InventoryAdjustmentResponse>('/api/inventory/reconcile', {
        method: 'POST',
        body: JSON.stringify({ reconciliationItems: bulkItems }),
      });
      if (data.success) {
        setBulkSuccess(true);
        setBulkItems([]);
        setShowBulkConfirmModal(false);
        setTimeout(() => setBulkSuccess(false), 2000);
      } else {
        notify.error('خطأ في معالجة الطلب: ' + data.error);
      }
    } catch (err) {
      logger.error(err);
      notify.error('خطأ في الاتصال بالخادم.');
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  // Fetch Ledger Log
  const fetchLedger = async () => {
    setIsLedgerLoading(true);
    try {
      const data = await apiFetch<LedgerRow[]>('/api/inventory/ledger');
      setLedgerEntries(Array.isArray(data) ? data : []);
    } catch (err) {
      logger.error(err);
    } finally {
      setIsLedgerLoading(false);
    }
  };

  // Fetch Valuation Data
  const fetchValuation = async () => {
    setIsValuationLoading(true);
    try {
      const data = await apiFetch<ValuationData>('/api/inventory/valuation');
      setValuationData(data);
    } catch (err) {
      logger.error(err);
    } finally {
      setIsValuationLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'ledger') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchLedger();
    } else if (activeTab === 'valuation') {
      fetchValuation();
    }
  }, [activeTab]);

  return (
    <div className="space-y-6">
      {/* Tabs Header */}
      <div className="flex bg-slate-100 p-1.5 rounded-2xl max-w-4xl mx-auto border border-slate-200">
        <button
          onClick={() => setActiveTab('single')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'single'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <Save className="w-4 h-4" />
          <span>تسوية صنف</span>
        </button>
        <button
          onClick={() => setActiveTab('bulk')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'bulk'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <Check className="w-4 h-4" />
          <span>تسوية جماعية (جرد)</span>
        </button>
        <button
          onClick={() => setActiveTab('ledger')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'ledger'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>دفتر قيود المخزن</span>
        </button>
        <button
          onClick={() => setActiveTab('valuation')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'valuation'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>تقييم المخزون المالي</span>
        </button>
      </div>

      {/* Tab 1: Single Reconciliation */}
      {activeTab === 'single' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-3xl mx-auto">
            <h2 className="text-xl font-bold text-slate-800 mb-6">تسوية جرد صنف منفرد</h2>

            <div className="mb-6 relative">
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                البحث عن المنتج لتسويته
              </label>
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
                <input
                  type="text"
                  placeholder="اكتب اسم المنتج أو الباركود..."
                  className="w-full pl-4 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={search}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setSearch(e.target.value);
                    setSelectedProduct(null);
                  }}
                />
              </div>

              {search && !selectedProduct && (
                <div className="absolute z-10 top-full mt-2 w-full bg-white border border-slate-200 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                  {filteredProducts.map((p: Product) => (
                    <div
                      key={p.id}
                      onClick={() => handleSelect(p.id)}
                      className="p-3 hover:bg-indigo-50 cursor-pointer flex items-center justify-between border-b border-slate-50 last:border-0"
                    >
                      <span className="font-bold text-slate-800">{p.name}</span>
                      <span className="text-sm font-mono text-slate-500">
                        محل: {p.shopStock} | مخزن: {p.warehouseStock}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedProduct && (
              <form
                onSubmit={handleAuditSubmit}
                className="space-y-6 animate-in fade-in slide-in-from-top-4"
              >
                <div className="grid grid-cols-2 gap-6 bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      الجرد الفعلي للمحل
                    </label>
                    <input
                      type="number"
                      required
                      value={auditForm.actualShopStock}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAuditForm({ ...auditForm, actualShopStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      الجرد الفعلي للمستودع
                    </label>
                    <input
                      type="number"
                      required
                      value={auditForm.actualWarehouseStock}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAuditForm({ ...auditForm, actualWarehouseStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      سبب التسوية / الفارق
                    </label>
                    <select
                      value={auditForm.reason}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setAuditForm({ ...auditForm, reason: e.target.value })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      <option value="عجز جرد">عجز جرد (نقص غير مبرر)</option>
                      <option value="تلف">تلف / انتهاء صلاحية</option>
                      <option value="استهلاك داخلي">استهلاك داخلي (عمال)</option>
                      <option value="سرقة">سرقة / ضياع</option>
                      <option value="فائض جرد">فائض جرد (زيادة غير مبررة)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      القيمة المالية المحسوبة للتسوية (دج)
                    </label>
                    <div
                      dir="ltr"
                      className={`w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-right ${
                        estimatedAdjustmentValue < 0
                          ? 'text-rose-600'
                          : estimatedAdjustmentValue > 0
                            ? 'text-emerald-600'
                            : 'text-slate-600'
                      }`}
                    >
                      {formatDZD(estimatedAdjustmentValue)}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-70"
                >
                  {successMsg ? (
                    <>
                      <Check className="w-5 h-5" /> تمت التسوية بنجاح
                    </>
                  ) : (
                    <>
                      <Save className="w-5 h-5" /> اعتماد التسوية والتأثير المحاسبي
                    </>
                  )}
                </button>
              </form>
            )}
          </div>

          {/* History */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-3xl mx-auto">
            <div className="flex items-center gap-3 mb-6">
              <History className="w-6 h-6 text-slate-400" />
              <h3 className="text-lg font-bold text-slate-800">سجل التسويات الأخيرة</h3>
            </div>
            <div className="space-y-3">
              {documents
                .filter((d: ErpDocument) => d.type === 'scrap')
                .slice(0, 5)
                .map((doc: ErpDocument) => {
                  const parsedDetails = parseScrapDetails(doc.details);
                  const diff = parsedDetails.diff ?? 0;
                  return (
                    <div
                      key={doc.id}
                      className="p-4 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-slate-800">
                          {parsedDetails.productName || 'تسوية مخزون'}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          السبب: {parsedDetails.reason || 'تحديث'} | التاريخ:{' '}
                          {new Date(doc.date).toLocaleString('ar-DZ')}
                        </p>
                      </div>
                      <div className="text-left">
                        <p
                          className={`font-bold ${diff < 0 ? 'text-rose-600' : 'text-emerald-600'}`}
                        >
                          {diff > 0 ? '+' : ''}
                          {diff} حبة
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {doc.amount.toLocaleString()} دج
                        </p>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Bulk Reconciliation */}
      {activeTab === 'bulk' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-800">
              تسوية المخزون الجماعية (جرد المخازن)
            </h2>
            <p className="text-slate-500 text-sm mt-1">
              امسح الباركود أو ابحث عن المنتجات وأدخل كمياتها الفعلية لحساب الفروقات بشكل جماعي.
            </p>
          </div>

          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
            <input
              type="text"
              placeholder="ابحث بالاسم أو الباركود لإضافة صنف للجرد..."
              className="w-full pl-4 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              value={bulkSearch}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBulkSearch(e.target.value)}
            />
            {bulkSearch && (
              <div className="absolute z-10 top-full mt-2 w-full bg-white border border-slate-200 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                {filteredBulkProducts.map((p: Product) => (
                  <div
                    key={p.id}
                    onClick={() => addBulkItem(p)}
                    className="p-3 hover:bg-indigo-50 cursor-pointer flex items-center justify-between border-b border-slate-50 last:border-0"
                  >
                    <div>
                      <span className="font-bold text-slate-800 block">{p.name}</span>
                      <span className="text-xs text-slate-400 font-mono">{p.barcode}</span>
                    </div>
                    <span className="text-sm font-semibold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg">
                      إضافة للجرد
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {bulkItems.length > 0 ? (
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 text-sm border-b border-slate-200">
                    <th className="p-3 font-semibold">المنتج</th>
                    <th className="p-3 font-semibold text-center">النظام (محل / مخزن)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المحل)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المخزن)</th>
                    <th className="p-3 font-semibold text-center">الفارق</th>
                    <th className="p-3 font-semibold text-center">قيمة الفارق</th>
                    <th className="p-3 font-semibold text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {bulkItems.map((item: BulkItem) => {
                    const systemTotal = item.product.shopStock + item.product.warehouseStock;
                    const actualTotal = item.shopStock + item.warehouseStock;
                    const variance = actualTotal - systemTotal;
                    const varianceValue = variance * item.buyPrice;

                    return (
                      <tr key={item.productId} className="hover:bg-slate-50">
                        <td className="p-3">
                          <span className="font-bold text-slate-800 block">
                            {item.product.name}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            {item.product.barcode}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono">
                          {item.product.shopStock} / {item.product.warehouseStock}
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            value={item.shopStock}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                              updateBulkItemStock(
                                item.productId,
                                'shopStock',
                                Number(e.target.value)
                              )
                            }
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-center font-bold outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            value={item.warehouseStock}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                              updateBulkItemStock(
                                item.productId,
                                'warehouseStock',
                                Number(e.target.value)
                              )
                            }
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-center font-bold outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${variance < 0 ? 'text-rose-600' : variance > 0 ? 'text-emerald-600' : 'text-slate-400'}`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${varianceValue < 0 ? 'text-rose-600' : varianceValue > 0 ? 'text-emerald-600' : 'text-slate-400'}`}
                        >
                          {varianceValue.toLocaleString()} دج
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => removeBulkItem(item.productId)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center p-12 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-slate-400">
              <AlertCircle className="w-12 h-12 mb-3" />
              <p className="font-semibold">قائمة الجرد فارغة حالياً.</p>
              <p className="text-xs text-slate-400 mt-1">
                ابحث عن أصناف وقم بإضافتها للبدء بالجرد.
              </p>
            </div>
          )}

          {bulkItems.length > 0 && (
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                onClick={() => setShowBulkConfirmModal(true)}
                disabled={isBulkSubmitting}
                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md disabled:opacity-70 flex items-center gap-2 transition-all active:scale-95"
              >
                {bulkSuccess ? (
                  <>
                    <Check className="w-5 h-5" /> تم اعتماد الجرد بنجاح
                  </>
                ) : (
                  <>
                    <Save className="w-5 h-5" /> اعتماد تسوية القائمة بالكامل
                  </>
                )}
              </button>
            </div>
          )}

          {/* Bulk Reconciliation Confirmation Modal */}
          {showBulkConfirmModal && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200"
            >
              <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-6">
                <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                      <AlertCircle className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-slate-800">
                        مراجعة واعتماد التسوية الجماعية
                      </h3>
                      <p className="text-xs text-slate-500">
                        يرجى التحقق من ملخص الفروقات قبل تحديث المخزون
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowBulkConfirmModal(false)}
                    className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
                    title="إلغاء"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <p className="text-xs text-slate-500 font-semibold mb-1">الأصناف المعدلة</p>
                    <p className="text-lg font-black text-slate-800">
                      {bulkSummary.changedItemsCount} من أصل {bulkSummary.totalItems}
                    </p>
                  </div>

                  <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                    <p className="text-xs text-emerald-700 font-semibold mb-1">إجمالي الفائض (+)</p>
                    <p className="text-lg font-black text-emerald-600">
                      +{bulkSummary.totalSurplusQty} حبة
                    </p>
                  </div>

                  <div className="p-3 bg-rose-50 rounded-xl border border-rose-100">
                    <p className="text-xs text-rose-700 font-semibold mb-1">إجمالي العجز (-)</p>
                    <p className="text-lg font-black text-rose-600">
                      -{bulkSummary.totalDeficitQty} حبة
                    </p>
                  </div>

                  <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100">
                    <p className="text-xs text-indigo-700 font-semibold mb-1">صافي الأثر المالي</p>
                    <p
                      className={`text-lg font-black ${
                        bulkSummary.netVarianceValue >= 0 ? 'text-indigo-700' : 'text-rose-600'
                      }`}
                    >
                      {formatDZD(bulkSummary.netVarianceValue)}
                    </p>
                  </div>
                </div>

                <p className="text-xs bg-amber-50 p-3 rounded-xl border border-amber-200/60 text-amber-800">
                  تنبيه: سيتم تسجيل هذه التسوية في دفتر قيود المخزن وتحديث أرصدة المحل والمستودع
                  فورياً لكافة الأصناف المدرجة.
                </p>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkConfirmModal(false)}
                    className="px-5 py-2.5 text-slate-600 hover:bg-slate-100 font-bold rounded-xl transition-colors"
                  >
                    إلغاء ومراجعة
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkSubmit}
                    disabled={isBulkSubmitting}
                    className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50 flex items-center gap-2 transition-all active:scale-95"
                  >
                    {isBulkSubmitting ? 'جاري الاعتماد...' : 'تأكيد التسوية والترحيل'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Stock Ledger Log */}
      {activeTab === 'ledger' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-5xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-800">دفتر قيود المخزن (Stock Ledger)</h2>
              <p className="text-slate-500 text-sm mt-1">
                سجل تفصيلي تاريخي لجميع حركات المنتجات (المبيعات، الشراء، والتسويات).
              </p>
            </div>
            <button
              onClick={fetchLedger}
              disabled={isLedgerLoading}
              className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-600 disabled:opacity-50 transition-all"
              title="تحديث البيانات"
            >
              <RefreshCw className={`w-5 h-5 ${isLedgerLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
            <input
              type="text"
              placeholder="تصفية الجدول باسم المنتج أو الباركود..."
              className="w-full pl-4 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              value={ledgerFilter}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLedgerFilter(e.target.value)}
            />
          </div>

          {isLedgerLoading ? (
            <div className="py-20 text-center text-slate-400">جاري تحميل سجل الحركة...</div>
          ) : ledgerEntries.length > 0 ? (
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 text-xs border-b border-slate-200 font-bold uppercase tracking-wider">
                    <th className="p-3">التاريخ والوقت</th>
                    <th className="p-3">المنتج</th>
                    <th className="p-3 text-center">الموقع</th>
                    <th className="p-3 text-center">كمية الحركة</th>
                    <th className="p-3 text-center">سعر التكلفة</th>
                    <th className="p-3 text-center">نوع الحركة</th>
                    <th className="p-3 text-center">المرجع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {ledgerEntries
                    .filter(
                      (row: LedgerRow) =>
                        row.productName?.includes(ledgerFilter) ||
                        row.productBarcode?.includes(ledgerFilter) ||
                        row.voucher_type?.includes(ledgerFilter)
                    )
                    .map((entry: LedgerRow) => (
                      <tr key={entry.id} className="hover:bg-slate-50">
                        <td className="p-3 text-xs text-slate-500 font-mono">
                          {new Date(entry.posting_date).toLocaleString('ar-DZ')}
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-slate-800 block">
                            {entry.productName}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            {entry.productBarcode}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-xs font-bold ${
                              entry.location === 'shop'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-blue-50 text-blue-700'
                            }`}
                          >
                            {entry.location === 'shop' ? 'محل' : 'مخزن'}
                          </span>
                        </td>
                        <td
                          className={`p-3 text-center font-bold font-mono ${
                            entry.qty_change > 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {entry.qty_change > 0 ? `+${entry.qty_change}` : entry.qty_change}
                        </td>
                        <td className="p-3 text-center font-mono">
                          {entry.valuation_rate.toLocaleString()} دج
                        </td>
                        <td className="p-3 text-center">
                          <span className="text-xs font-semibold text-slate-600">
                            {entry.voucher_type}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono text-xs text-slate-400">
                          {entry.voucher_ref || '-'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-center py-20 text-slate-400">
              لا توجد حركات مسجلة في المخزن حالياً.
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Inventory Valuation Report */}
      {activeTab === 'valuation' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-800">تقرير تقييم المخزون المالي</h2>
              <p className="text-slate-500 text-sm mt-1">
                تقرير فوري يوضح إجمالي حجم المخزون وقيمته المالية على مستوى الفئات والمحل.
              </p>
            </div>
            <button
              onClick={fetchValuation}
              disabled={isValuationLoading}
              className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-600 disabled:opacity-50 transition-all"
            >
              <RefreshCw className={`w-5 h-5 ${isValuationLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {isValuationLoading ? (
            <div className="py-20 text-center text-slate-400">
              جاري احتساب قيم المخازن والمنتجات...
            </div>
          ) : valuationData ? (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-slate-50 border border-slate-200/60 p-5 rounded-2xl">
                  <span className="text-xs font-semibold text-slate-500 block">
                    إجمالي كمية المخزون
                  </span>
                  <span className="text-2xl font-extrabold text-slate-800 mt-2 block font-mono">
                    {Number(valuationData.totalQty ?? 0).toLocaleString()}{' '}
                    <span className="text-sm font-bold text-slate-500">حبة</span>
                  </span>
                </div>
                <div className="bg-indigo-50/50 border border-indigo-100 p-5 rounded-2xl">
                  <span className="text-xs font-semibold text-indigo-500 block">
                    رأس المال المجمد (التكلفة)
                  </span>
                  <span className="text-2xl font-extrabold text-indigo-700 mt-2 block font-mono">
                    {Number(valuationData.totalValue ?? 0).toLocaleString()}{' '}
                    <span className="text-sm font-bold text-indigo-500">دج</span>
                  </span>
                </div>
                <div className="bg-emerald-50/50 border border-emerald-100 p-5 rounded-2xl">
                  <span className="text-xs font-semibold text-emerald-600 block">
                    القيمة البيعية المتوقعة
                  </span>
                  <span className="text-2xl font-extrabold text-emerald-700 mt-2 block font-mono">
                    {Number(
                      valuationData.totalRetailValue ?? valuationData.totalValue ?? 0
                    ).toLocaleString()}{' '}
                    <span className="text-sm font-bold text-emerald-600">دج</span>
                  </span>
                </div>
                <div className="bg-amber-50/50 border border-amber-100 p-5 rounded-2xl">
                  <span className="text-xs font-semibold text-amber-600 block">
                    الربح الإجمالي المتوقع
                  </span>
                  <span className="text-2xl font-extrabold text-amber-700 mt-2 block font-mono">
                    {Number(valuationData.expectedProfit ?? 0).toLocaleString()}{' '}
                    <span className="text-sm font-bold text-amber-600">دج</span>
                  </span>
                  {valuationData.marginPercent !== undefined && (
                    <span className="text-xs font-bold text-amber-600 mt-1 block">
                      الهامش: {valuationData.marginPercent}%
                    </span>
                  )}
                </div>
              </div>

              {/* Category breakdown */}
              <div className="border border-slate-100 rounded-2xl p-6 bg-slate-50/30">
                <h3 className="font-bold text-slate-800 mb-4">توزيع قيمة المخزون حسب الفئات</h3>
                <div className="space-y-4">
                  {(
                    Object.entries(valuationData.categoryBreakdown || {}) as Array<
                      [
                        string,
                        { qty: number; value: number; retailValue?: number; profit?: number },
                      ]
                    >
                  ).map(([category, stats]) => {
                    const totalVal = Number(valuationData.totalValue ?? 0);
                    const statsValue = Number(stats?.value ?? 0);
                    const statsQty = Number(stats?.qty ?? 0);
                    const pct = totalVal > 0 ? (statsValue / totalVal) * 100 : 0;
                    return (
                      <div key={category} className="space-y-1.5">
                        <div className="flex justify-between text-sm">
                          <span className="font-bold text-slate-700">{category}</span>
                          <span className="text-slate-500 font-mono">
                            {statsQty} حبة | تكلفة: {statsValue.toLocaleString()} دج
                            {stats.retailValue !== undefined &&
                              ` | بيع: ${stats.retailValue.toLocaleString()} دج`}{' '}
                            ({pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-indigo-600 h-full rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-20 text-slate-400">
              لا تتوفر بيانات حالياً. اضغط تحديث للبدء.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
