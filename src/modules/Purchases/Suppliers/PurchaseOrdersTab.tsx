import React, { useState } from 'react';
import { notify } from '../../../shared/notify';
import { useStore, type AppState } from '../../../store/useStore';
import {
  Package,
  FileText,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  X,
  Trash2,
  Printer,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../../shared/utils/format';
import { sumMoney, lineTotal } from '../../../core/financial/money';
import { escapeHtml } from '../../../shared/utils/escapeHtml';
import type { Product } from '../../../shared/types';
import type { PurchaseOrder, PurchaseOrderItem, Supplier } from '../../../data/procurementTypes';

import { uuid } from '../../../lib/uuid';
import { enqueue } from '../../../db/outbox';

type NewPoItem = {
  barcode?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  expiryDate?: string;
};

type NewItemForm = {
  barcode: string;
  productName: string;
  qty: string;
  unitPrice: string;
  expiryDate: string;
};
export default function PurchaseOrdersTab({ _lang = 'ar' }: { _lang?: 'ar' | 'fr' }) {
  const purchaseOrders = useStore((state: AppState) => state.purchaseOrders) as PurchaseOrder[];
  const suppliers = useStore((state: AppState) => state.suppliers) as Supplier[];
  const setPurchaseOrders = useStore((state: AppState) => state.setPurchaseOrders);
  const products = useStore((state: AppState) => state.products) as Product[];
  const updateProductsDelta = useStore((state: AppState) => state.updateProductsDelta);

  const [search, setSearch] = useState('');

  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newPoSupplier, setNewPoSupplier] = useState<string | number>(suppliers[0]?.id ?? '');
  const [newPoItems, setNewPoItems] = useState<NewPoItem[]>([]);
  const [newItemForm, setNewItemForm] = useState<NewItemForm>({
    barcode: '',
    productName: '',
    qty: '',
    unitPrice: '',
    expiryDate: '',
  });
  const [syncWithInventory, setSyncWithInventory] = useState(true);

  const handleBarcodeChange = (val: string) => {
    const found = products.find((p: Product) => p.barcode === val || p.wholesaleBarcode === val);
    if (found) {
      setNewItemForm({
        ...newItemForm,
        barcode: val,
        productName: found.name,
        unitPrice: found.buyPrice.toString(),
      });
      // Optionally focus qty field here in a real DOM ref setup
    } else {
      setNewItemForm({ ...newItemForm, barcode: val });
    }
  };

  const handleAddItem = () => {
    if (!newItemForm.productName || !newItemForm.qty || !newItemForm.unitPrice) return;
    setNewPoItems([
      ...newPoItems,
      {
        barcode: newItemForm.barcode,
        productName: newItemForm.productName,
        qty: Number(newItemForm.qty),
        unitPrice: Number(newItemForm.unitPrice),
        expiryDate: newItemForm.expiryDate || undefined,
      },
    ]);
    setNewItemForm({ barcode: '', productName: '', qty: '', unitPrice: '', expiryDate: '' });
  };

  const handleSubmitPO = () => {
    if (!newPoSupplier || newPoSupplier === '') {
      notify.warning('يجب اختيار المورد قبل إنشاء أمر الشراء');
      return;
    }
    const selectedSupplier = suppliers.find(
      (s: Supplier) => String(s.id) === String(newPoSupplier)
    );
    if (!selectedSupplier) {
      notify.warning('المورد المختار غير موجود في قاعدة البيانات');
      return;
    }
    if (newPoItems.length === 0) {
      notify.warning('يجب إضافة منتج واحد على الأقل');
      return;
    }
    const totalAmount = sumMoney(
      newPoItems.map((item: NewPoItem) => lineTotal(item.unitPrice, item.qty))
    );
    const newPoId = `PO-tmp_${uuid()}`;

    const newPO: PurchaseOrder = {
      id: newPoId,
      supplierId: selectedSupplier.id,
      date: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
      status: (syncWithInventory ? 'مستلم' : 'قيد الموافقة') as 'مستلم' | 'قيد الموافقة',
      totalAmount,
      items: newPoItems.map((item: NewPoItem): PurchaseOrderItem => ({
        id: `tmp_${uuid()}`,
        productName: item.productName,
        qty: item.qty,
        unit: 'حبة',
        unitPrice: item.unitPrice,
        total: lineTotal(item.unitPrice, item.qty),
        receivedQty: syncWithInventory ? item.qty : 0,
      })),
    };

    if (syncWithInventory) {
      const productsToUpdate: Product[] = [];
      const purchaseProductsPayload: Array<{
        productId: string | number;
        buyPrice: number;
        qtyAdded: number;
        batchNumber?: string;
        expiryDate?: string;
      }> = [];

      newPoItems.forEach((item: NewPoItem) => {
        const existingProduct = products.find(
          (p: Product) => p.name === item.productName || p.barcode === item.barcode
        );
        if (existingProduct) {
          // Add expiry batch if provided
          const newBatches = [...(existingProduct.expiryBatches || [])];
          let batchNo: string | undefined = undefined;
          if (item.expiryDate) {
            const batchPrefix = uuid().split('-')[0] ?? 'TMP';
            batchNo = `B-tmp_${batchPrefix.toUpperCase()}`;
            newBatches.push({
              batchNo,
              qty: item.qty,
              expiryDate: item.expiryDate,
            });
          }

          productsToUpdate.push({
            ...existingProduct,
            warehouseStock: existingProduct.warehouseStock + item.qty,
            buyPrice: item.unitPrice,
            expiryBatches: newBatches,
          });

          purchaseProductsPayload.push({
            productId: existingProduct.id,
            buyPrice: item.unitPrice,
            qtyAdded: item.qty,
            batchNumber: batchNo,
            expiryDate: item.expiryDate || undefined,
          });
        }
      });
      if (productsToUpdate.length > 0) {
        updateProductsDelta(productsToUpdate);
      }

      if (purchaseProductsPayload.length > 0) {
        void enqueue({
          endpoint: '/api/purchase',
          method: 'POST',
          payload: {
            supplierId: selectedSupplier.id,
            products: purchaseProductsPayload,
            idempotencyKey: newPoId,
          },
          idempotencyKey: newPoId,
        });
      }
    }

    setPurchaseOrders([newPO, ...purchaseOrders]);
    setIsNewModalOpen(false);
    setNewPoItems([]);
    setSyncWithInventory(true);
    notify.success('تم إنشاء أمر الشراء بنجاح' + (syncWithInventory ? ' وتم تحديث المخزون' : ''));
  };

  const normalizedSearch = search.trim().toLowerCase();
  const pos = purchaseOrders.filter((po: PurchaseOrder) => {
    if (!normalizedSearch) return true;
    const supplierName =
      suppliers.find((s: Supplier) => String(s.id) === String(po.supplierId))?.name || '';
    const matchesItem = po.items.some(item =>
      item.productName.toLowerCase().includes(normalizedSearch)
    );
    return (
      String(po.id).toLowerCase().includes(normalizedSearch) ||
      supplierName.toLowerCase().includes(normalizedSearch) ||
      matchesItem
    );
  });

  return (
    <div className="space-y-6 animate-fadeIn" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:justify-between items-start sm:items-center gap-4 bg-slate-50/50">
          <h3 className="font-black text-slate-800 flex items-center gap-2">
            <Package className="w-5 h-5 text-indigo-600" />
            أوامر الشراء (Purchase Orders)
          </h3>
          <div className="flex gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="بحث برقم الأمر أو المورد..."
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                className="w-full pl-4 pr-10 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!newPoSupplier && suppliers[0]?.id !== undefined) {
                  setNewPoSupplier(suppliers[0].id);
                }
                setIsNewModalOpen(true);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-md shadow-indigo-200 transition-colors flex items-center gap-2 shrink-0"
            >
              <Plus className="w-4 h-4" />
              أمر شراء جديد
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200 text-xs">
                <th className="p-4 font-bold">رقم الأمر</th>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">المورد</th>
                <th className="p-4 font-bold text-center">المبلغ الإجمالي</th>
                <th className="p-4 font-bold text-center">الحالة</th>
                <th className="p-4 font-bold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
              {pos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-400 font-bold">
                    لا توجد أوامر شراء مطابقة
                  </td>
                </tr>
              ) : (
                pos.map((po: PurchaseOrder) => {
                  const supplierName =
                    suppliers.find((s: Supplier) => String(s.id) === String(po.supplierId))?.name ||
                    'مورد افتراضي';
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-4 font-mono font-bold text-xs">{po.id}</td>
                      <td className="p-4 text-xs" dir="ltr">
                        {po.date}
                      </td>
                      <td className="p-4 font-bold">{supplierName}</td>
                      <td className="p-4 text-center font-mono font-black text-slate-800">
                        {formatDZD(po.totalAmount)}
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2 py-1 rounded text-[10px] font-bold border flex items-center justify-center gap-1 w-fit mx-auto ${
                            po.status === 'مستلم'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : po.status === 'قيد الموافقة'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {po.status === 'مستلم' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {po.status}
                        </span>
                      </td>
                      <td className="p-4 text-center flex justify-center gap-2">
                        <button
                          onClick={() => {
                            const printWindow = window.open('', '_blank');
                            printWindow?.document.write(`
                            <html dir="rtl">
                              <head><title>أمر شراء ${escapeHtml(po.id)}</title></head>
                              <body style="font-family: sans-serif; padding: 40px; text-align: center;">
                                <h1>أمر شراء رقم: ${escapeHtml(po.id)}</h1>
                                <h2>المورد: ${escapeHtml(supplierName)}</h2>
                                <h3>المبلغ الإجمالي: ${escapeHtml(formatDZD(po.totalAmount))}</h3>
                                <hr />
                                <table style="width: 100%; text-align: right; border-collapse: collapse;">
                                  <tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr>
                                  ${po.items.map((item: PurchaseOrderItem) => `<tr><td>${escapeHtml(item.productName)}</td><td>${escapeHtml(String(item.qty))}</td><td>${escapeHtml(String(item.unitPrice))}</td><td>${escapeHtml(String(item.total))}</td></tr>`).join('')}
                                </table>
                                <br/><br/>
                                <p>تاريخ: ${escapeHtml(po.date)}</p>
                              </body>
                            </html>
                          `);
                            printWindow?.document.close();
                            printWindow?.focus();
                            printWindow?.print();
                            setTimeout(() => printWindow?.close(), 500);
                          }}
                          className="text-slate-600 hover:text-slate-800 bg-slate-100 p-1.5 rounded-lg border border-slate-200 transition-colors"
                          title="طباعة أمر الشراء"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <button
                          className="text-indigo-600 hover:text-indigo-800 bg-indigo-50 p-1.5 rounded-lg border border-indigo-100 transition-colors"
                          title="التفاصيل"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* NEW PO MODAL */}
      <AnimatePresence>
        {isNewModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-100 p-2 rounded-xl">
                    <Package className="w-5 h-5 text-indigo-600" />
                  </div>
                  <h3 className="text-lg font-black text-slate-800">إنشاء أمر شراء جديد</h3>
                </div>
                <button
                  onClick={() => setIsNewModalOpen(false)}
                  className="p-2 hover:bg-slate-200 rounded-full transition-colors"
                >
                  <X className="w-5 h-5 text-slate-500" />
                </button>
              </div>

              <div className="p-6 flex-1 overflow-y-auto space-y-6">
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-2">اختر المورد</label>
                  <select
                    value={String(newPoSupplier)}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setNewPoSupplier(e.target.value)
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800"
                  >
                    {suppliers.length === 0 && <option value="">لا يوجد موردون مسجلون</option>}
                    {suppliers.map((s: Supplier) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name} - {s.company}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50 space-y-4">
                  <h4 className="text-sm font-black text-slate-800">
                    إضافة منتجات (دعم الباركود وتاريخ الصلاحية)
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                    <input
                      type="text"
                      placeholder="الباركود (اختياري)"
                      value={newItemForm.barcode}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        handleBarcodeChange(e.target.value)
                      }
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-mono"
                      autoFocus
                    />
                    <div className="relative col-span-2">
                      <input
                        type="text"
                        placeholder="اسم المنتج (ابحث أو اكتب)"
                        list="productsList"
                        value={newItemForm.productName}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                          const val = e.target.value;
                          const found = products.find((p: Product) => p.name === val);
                          setNewItemForm({
                            ...newItemForm,
                            productName: val,
                            barcode: found ? found.barcode : newItemForm.barcode,
                            unitPrice: found ? found.buyPrice.toString() : newItemForm.unitPrice,
                          });
                        }}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                      />
                      <datalist id="productsList">
                        {products.map((p: Product) => (
                          <option key={p.id} value={p.name} />
                        ))}
                      </datalist>
                    </div>
                    <input
                      type="number"
                      placeholder="الكمية"
                      value={newItemForm.qty}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setNewItemForm({ ...newItemForm, qty: e.target.value })
                      }
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-bold text-slate-800"
                    />
                    <input
                      type="number"
                      placeholder="سعر الوحدة"
                      value={newItemForm.unitPrice}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setNewItemForm({ ...newItemForm, unitPrice: e.target.value })
                      }
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-bold text-slate-500">
                        تاريخ الصلاحية (اختياري):
                      </label>
                      <input
                        type="date"
                        value={newItemForm.expiryDate}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setNewItemForm({ ...newItemForm, expiryDate: e.target.value })
                        }
                        className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleAddItem}
                    className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    إضافة للقائمة
                  </button>
                </div>

                {newPoItems.length > 0 && (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden">
                    <table className="w-full text-right text-sm">
                      <thead className="bg-slate-100 text-slate-600 text-xs">
                        <tr>
                          <th className="p-3 font-bold">المنتج</th>
                          <th className="p-3 font-bold">الكمية</th>
                          <th className="p-3 font-bold">السعر</th>
                          <th className="p-3 font-bold">المجموع</th>
                          <th className="p-3 font-bold"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {newPoItems.map((item: NewPoItem, idx: number) => (
                          <tr key={idx} className="bg-white">
                            <td className="p-3 font-bold text-slate-800">
                              {item.productName}
                              {item.barcode && (
                                <span className="block text-[10px] text-slate-400 font-mono font-normal">
                                  [{item.barcode}]
                                </span>
                              )}
                              {item.expiryDate && (
                                <span className="block text-[10px] text-rose-500 font-bold">
                                  صلاحية: {item.expiryDate}
                                </span>
                              )}
                            </td>
                            <td className="p-3">{item.qty}</td>
                            <td className="p-3">{formatDZD(item.unitPrice)}</td>
                            <td className="p-3 font-bold text-indigo-600">
                              {formatDZD(lineTotal(item.unitPrice, item.qty))}
                            </td>
                            <td className="p-3 text-left">
                              <button
                                onClick={() =>
                                  setNewPoItems(
                                    newPoItems.filter((_: NewPoItem, i: number) => i !== idx)
                                  )
                                }
                                className="text-rose-500 hover:bg-rose-50 p-1.5 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="bg-indigo-50 p-4 border-t border-indigo-100 flex justify-between items-center">
                      <span className="font-bold text-indigo-900">المجموع الكلي:</span>
                      <span className="font-black text-xl text-indigo-700">
                        {formatDZD(
                          sumMoney(
                            newPoItems.map((item: NewPoItem) => lineTotal(item.unitPrice, item.qty))
                          )
                        )}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-6 border-t border-slate-100 bg-white space-y-4">
                <label className="flex items-center gap-3 cursor-pointer p-3 bg-emerald-50 text-emerald-800 rounded-xl border border-emerald-200 w-full">
                  <input
                    type="checkbox"
                    checked={syncWithInventory}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setSyncWithInventory(e.target.checked)
                    }
                    className="w-5 h-5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <div className="flex flex-col">
                    <span className="font-bold text-sm">
                      استلام البضاعة فوراً وتحديث المخزون (Sync Inventory)
                    </span>
                    <span className="text-xs text-emerald-600/80">
                      سيتم إضافة الكميات مباشرة إلى رصيد المستودع (Warehouse)
                    </span>
                  </div>
                </label>

                <button
                  onClick={handleSubmitPO}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md transition-colors"
                >
                  حفظ واعتماد الأمر
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
