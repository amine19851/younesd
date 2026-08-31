import React, { useMemo, useState } from 'react';
import { Search, Plus, User } from 'lucide-react';
import { useStore, type AppState } from '../../../store/useStore';
import { useMigrateSupplierRefs } from './hooks/useMigrateSupplierRefs';
import PurchaseOrdersTab from './PurchaseOrdersTab';
import SupplierProfile from './components/SupplierProfile';
import type { Supplier, SupplierInvoice } from '../../../data/procurementTypes';
import SupplierStatementView from './components/SupplierStatement';
import { SupplierFormModal } from './components/SupplierFormModal';
import {
  buildSupplierDocIndex,
  computeBalanceFromDocs,
  computeAgingFromDocs,
  buildStatementFromDocs,
  asDocType,
  type LedgerDocument,
} from './utils/supplierLedger';
import { formatDZD } from '../../../shared/utils/format';
import { notify } from '../../../shared/notify';
import type { ErpDocument } from '../../../shared/types';
import { useSupplierAPI } from './hooks/useSupplierAPI';
import { enqueue } from '../../../db/outbox';
import { useEffect } from 'react';

import { uuid } from '../../../lib/uuid';

type View =
  | { mode: 'list' }
  | { mode: 'profile'; id: string | number }
  | { mode: 'statement'; id: string | number };

type SupplierRow = {
  supplier: Supplier;
  balance: number;
  overdue: boolean;
};

export default function SuppliersPage({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  useMigrateSupplierRefs();
  const { fetchSuppliers } = useSupplierAPI();

  const suppliers = useStore((s: AppState) => s.suppliers) as Supplier[];
  const rawDocuments = useStore((s: AppState) => s.documents) as ErpDocument[];
  const globalSupplierInvoices = useStore((s: AppState) => s.supplierInvoices) as SupplierInvoice[];
  const supplierReturns = useStore((s: AppState) => s.supplierReturns) as ErpDocument[];

  useEffect(() => {
    fetchSuppliers()
      .then((data) => {
        if (data.success && data.suppliers) {
          useStore.getState().setSuppliers(data.suppliers);
        }
      })
      .catch((err) => console.error('Failed to sync suppliers on mount', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Remove fetchSuppliers from dependencies to prevent render loops

  const [view, setView] = useState<View>({ mode: 'list' });

  const [tab, setTab] = useState<'suppliers' | 'purchaseOrders'>('suppliers');
  const [search, setSearch] = useState('');
  const [payFor, setPayFor] = useState<{ id: string | number; kind: 'payment' | 'return' } | null>(
    null
  );

  const [isAddModalOpen, setAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedEditSupplierId, setSelectedEditSupplierId] = useState<string | number | null>(
    null
  );

  // توحيد المستندات (فواتير، دفعات، مرتجعات) في بنية واحدة
  const unifiedDocs = useMemo(() => {
    const out: LedgerDocument[] = [];
    const norm = (x: string = '') => x.trim().normalize('NFC').toLowerCase();
    const byId = new Map<string, Supplier>(
      suppliers.map((s: Supplier) => [String(s.id), s] as const)
    );
    const byName = new Map<string, Supplier[]>();
    for (const s of suppliers as Supplier[]) {
      const k = norm(s.name);
      const arr = byName.get(k);
      if (arr) arr.push(s);
      else byName.set(k, [s]);
    }

    const orphans = new Set<string>();
    const ambiguous = new Set<string>();

    // يفضّل supplierId؛ يرجع للاسم المطبّع؛ لا يربط الأسماء المكرّرة عشوائيًا؛ يسجّل بدل الإسقاط الصامت
    const resolve = (
      supplierId: string | number | undefined | null,
      supplierName?: string
    ): Supplier | undefined => {
      if (supplierId != null && String(supplierId) !== '') {
        const s = byId.get(String(supplierId));
        if (s) return s;
      }
      const matches = byName.get(norm(supplierName ?? '')) ?? [];
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) ambiguous.add(supplierName ?? '(بلا اسم)');
      else orphans.add(supplierName ?? '(بلا اسم)');
      return undefined;
    };
    // 1) الفواتير
    globalSupplierInvoices.forEach((inv: SupplierInvoice) => {
      const s = resolve(inv.supplierId);
      if (!s) return;
      out.push({
        id: inv.id || uuid(),
        type: 'invoice',
        supplierId: String(s.id),
        amount: inv.totalAmount || 0,
        date: inv.date || new Date().toISOString(),
        dueDate: inv.dueDate,
        ref: inv.invoiceNumber,
        label: 'فاتورة',
      });
    });
    // 2) المرتجعات من متجر supplierReturns
    supplierReturns.forEach((ret: ErpDocument) => {
      const s = resolve(ret.supplierId, ret.supplierName);
      if (!s) return;
      out.push({
        id: ret.id || uuid(),
        type: 'return',
        supplierId: String(s.id),
        amount: ret.total || ret.amount || 0,
        date: ret.date || new Date().toISOString(),
        ref: ret.reference,
        label: 'مرتجع',
      });
    });
    // 3) الدفعات/المرتجعات/الرصيد الافتتاحي من documents (BUG-3: أضفنا "return")
    rawDocuments.forEach((doc: ErpDocument) => {
      if (!['payment', 'return', 'opening'].includes(doc.type)) return;
      const s = resolve(doc.supplierId, doc.supplierName);
      if (!s) return;
      out.push({
        id: doc.id,
        type: asDocType(doc.type),
        supplierId: String(s.id),
        amount: Math.abs(doc.amount), // موجب دائمًا في LedgerDocument
        date: doc.date,
        ref: doc.reference,
        label: doc.type === 'opening' ? 'رصيد افتتاحي' : doc.type === 'return' ? 'مرتجع' : 'دفعة',
      });
    });

    if (import.meta.env.DEV) {
      if (orphans.size)
        console.warn(`[suppliers] ${orphans.size} مستند بلا مورد مطابق:`, [...orphans]);
      if (ambiguous.size)
        console.warn(`[suppliers] ${ambiguous.size} اسم مكرّر غامض:`, [...ambiguous]);
    }

    return out;
  }, [globalSupplierInvoices, supplierReturns, rawDocuments, suppliers]);

  // فهرسة المستندات مرّة واحدة: O(D)
  const docIndex = useMemo(() => buildSupplierDocIndex(unifiedDocs), [unifiedDocs]);
  const docsOf = (id: string | number): LedgerDocument[] => docIndex.get(String(id)) ?? [];

  // أرصدة كل الموردين مشتقة: O(D + S)
  const rows = useMemo<SupplierRow[]>(() => {
    return suppliers.map((s: Supplier) => {
      const docs = docIndex.get(String(s.id)) ?? [];
      const balance = computeBalanceFromDocs(docs);
      const aging = computeAgingFromDocs(docs);
      return { supplier: s, balance, overdue: aging.d90_plus > 0 };
    });
  }, [suppliers, docIndex]);

  const filtered = rows.filter(
    (r: SupplierRow) =>
      r.supplier.name.toLowerCase().includes(search.toLowerCase()) ||
      (r.supplier.phone && r.supplier.phone.includes(search))
  );

  const kpis = useMemo(
    () => ({
      count: rows.length,
      totalDebt: rows.reduce((s: number, r: SupplierRow) => s + r.balance, 0),
      overdue: rows.filter((r: SupplierRow) => r.overdue).length,
      withDebt: rows.filter((r: SupplierRow) => r.balance > 0).length,
    }),
    [rows]
  );

  const selected =
    view.mode !== 'list'
      ? suppliers.find((s: Supplier) => String(s.id) === String(view.id))
      : undefined;
  const selectedEditSupplier =
    isEditModalOpen && selectedEditSupplierId
      ? suppliers.find((s: Supplier) => s.id === selectedEditSupplierId)
      : null;

  return (
    <div dir="rtl" className="space-y-5 p-5 bg-slate-50 min-h-screen">
      {/* شريط تبويبات */}
      <div className="flex gap-4 border-b border-slate-200 pb-4 mb-4">
        <button
          onClick={() => setTab('suppliers')}
          className={`pb-2 text-sm font-bold border-b-2 ${tab === 'suppliers' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          الموردون
        </button>
        <button
          onClick={() => setTab('purchaseOrders')}
          className={`pb-2 text-sm font-bold border-b-2 ${tab === 'purchaseOrders' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          أوامر الشراء
        </button>
      </div>

      {tab === 'purchaseOrders' && <PurchaseOrdersTab _lang={lang} />}

      {tab === 'suppliers' && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Kpi label="عدد الموردين" value={String(kpis.count)} />
            <Kpi label="إجمالي الديون" value={formatDZD(kpis.totalDebt)} accent="text-red-600" />
            <Kpi label="موردون مدينون" value={String(kpis.withDebt)} />
            <Kpi label="متأخرون (90+)" value={String(kpis.overdue)} accent="text-red-600" />
          </div>

          {view.mode === 'list' && (
            <>
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="relative w-full sm:w-80">
                  <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                  <input
                    value={search}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                    placeholder="بحث عن مورد..."
                    className="w-full rounded-xl border-slate-200 shadow-sm py-2 pr-10 pl-3 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <button
                  onClick={() => setAddModalOpen(true)}
                  className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 transition-colors w-full sm:w-auto justify-center"
                >
                  <Plus size={18} /> مورد جديد
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl bg-white shadow-sm border border-slate-100">
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-sm">
                    <thead className="bg-slate-50 text-gray-500 border-b border-slate-100">
                      <tr>
                        <th className="p-4 font-bold">المورد</th>
                        <th className="p-4 font-bold">الهاتف</th>
                        <th className="p-4 font-bold">الرصيد المستحق</th>
                        <th className="p-4 font-bold">الحالة</th>
                        <th className="p-4 font-bold text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {filtered.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-8 text-center text-gray-400">
                            لا يوجد موردون.
                          </td>
                        </tr>
                      ) : (
                        filtered.map(({ supplier, balance, overdue }: SupplierRow) => (
                          <tr key={supplier.id} className="hover:bg-slate-50/50 transition-colors">
                            <td className="p-4">
                              <div className="flex items-center gap-3">
                                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 font-bold">
                                  {supplier.name.charAt(0)}
                                </div>
                                <div>
                                  <div className="font-bold text-gray-900">{supplier.name}</div>
                                  <div className="text-xs text-gray-500">
                                    {supplier.category || 'مورد'}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="p-4 text-gray-600 font-mono">{supplier.phone || '—'}</td>
                            <td
                              className={`p-4 font-mono font-bold ${balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}
                            >
                              {formatDZD(balance)}
                            </td>
                            <td className="p-4">
                              {balance <= 0 ? (
                                <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                                  مسدّد
                                </span>
                              ) : overdue ? (
                                <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-600/10">
                                  متأخر (90+ يوم)
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                                  مدين
                                </span>
                              )}
                            </td>
                            <td className="p-4 text-center">
                              <button
                                onClick={() =>
                                  setView({ mode: 'profile', id: String(supplier.id) })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 transition-colors"
                              >
                                <User size={14} /> عرض الملف
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {view.mode === 'profile' && selected && (
            <SupplierProfile
              supplier={selected}
              balance={computeBalanceFromDocs(docsOf(selected.id))}
              aging={computeAgingFromDocs(docsOf(selected.id))}
              recentDocs={[...docsOf(selected.id)].sort(
                (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
              )}
              onEdit={() => {
                setSelectedEditSupplierId(String(selected.id));
                setIsEditModalOpen(true);
              }}
              onViewStatement={() => setView({ mode: 'statement', id: String(selected.id) })}
              onMakePayment={() => setPayFor({ id: String(selected.id), kind: 'payment' })}
            />
          )}

          {view.mode === 'statement' && selected && (
            <SupplierStatementView
              statement={buildStatementFromDocs(docsOf(selected.id))}
              supplierName={selected.name}
              onBack={() => setView({ mode: 'profile', id: String(selected.id) })}
            />
          )}

          {/* نافذة الدفع/المرتجع — مسار الكتابة الوحيد للدين */}
          {payFor && selected && (
            <PaymentModal
              kind={payFor.kind}
              supplierName={selected.name}
              onClose={() => setPayFor(null)}
              onSubmit={amount => {
                const docId = uuid();
                const doc: ErpDocument = {
                  id: docId,
                  type: payFor.kind, // 'payment' / 'return'
                  supplierId: String(selected.id),
                  supplierName: selected.name,
                  amount: -Math.abs(amount), // Negative for ERP
                  date: new Date().toISOString(),
                  reference: payFor.kind === 'payment' ? `PAY-${Date.now()}` : `RET-${Date.now()}`,
                };
                
                // 1. Offline-First Update
                useStore.getState().setDocuments((prev: ErpDocument[]) => [doc, ...prev]);
                
                // 2. Outbox Sync Queue
                enqueue({
                  endpoint: `/api/suppliers/${selected.id}/${payFor.kind}`,
                  method: 'POST',
                  payload: { amountCents: Math.round(amount * 100), reference: doc.reference },
                  idempotencyKey: docId
                }).catch(console.error);
                
                setPayFor(null);
              }}
            />
          )}

          {/* نافذة الإضافة والتعديل الموجودة مسبقاً */}
          <SupplierFormModal
            isOpen={isAddModalOpen || isEditModalOpen}
            onClose={() => {
              setAddModalOpen(false);
              setIsEditModalOpen(false);
            }}
            editingSupplier={isEditModalOpen && selectedEditSupplier ? selectedEditSupplier : null}
            onSave={(newSup: Partial<Supplier>) => {
              const storeSuppliers = useStore.getState().suppliers;
              if (isAddModalOpen) {
                const newSupplier = { ...newSup, id: uuid() } as (typeof storeSuppliers)[0];
                
                // Offline-first: Update UI immediately
                useStore
                  .getState()
                  .setSuppliers([newSupplier, ...storeSuppliers]);
                
                // Sync via Outbox queue
                enqueue({
                  endpoint: '/api/suppliers',
                  method: 'POST',
                  payload: newSupplier,
                  idempotencyKey: uuid()
                }).catch(console.error);
                
                setAddModalOpen(false);
              } else if (isEditModalOpen && selectedEditSupplierId) {
                const updatedSupplier = { ...selectedEditSupplier, ...newSup };
                
                // Offline-first: Update UI immediately
                useStore
                  .getState()
                  .setSuppliers(
                    storeSuppliers.map((s: Supplier) =>
                      String(s.id) === String(selectedEditSupplierId) ? (updatedSupplier as Supplier) : s
                    )
                  );
                
                // Sync via Outbox queue
                enqueue({
                  endpoint: `/api/suppliers/${selectedEditSupplierId}`,
                  method: 'PUT',
                  payload: updatedSupplier,
                  idempotencyKey: uuid()
                }).catch(console.error);

                setIsEditModalOpen(false);
              }
            }}
          />
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100 flex flex-col justify-center">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p
        className={`mt-2 text-2xl font-black font-mono tracking-tight ${accent ?? 'text-gray-900'}`}
      >
        {value}
      </p>
    </div>
  );
}

function PaymentModal({
  kind,
  supplierName,
  onClose,
  onSubmit,
}: {
  kind: 'payment' | 'return';
  supplierName: string;
  onClose: () => void;
  onSubmit: (amount: number) => void;
}) {
  const [val, setVal] = useState('');
  const amount = Number(val);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
      >
        <h3 className="mb-1 text-lg font-bold text-gray-900">
          تسجيل {kind === 'payment' ? 'دفعة' : 'مرتجع'}
        </h3>
        <p className="text-sm text-gray-500 mb-5">
          للمورد: <span className="font-bold text-indigo-600">{supplierName}</span>
        </p>

        <label className="block text-sm font-medium text-gray-700 mb-1">المبلغ (دج)</label>
        <input
          autoFocus
          type="number"
          value={val}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setVal(e.target.value)}
          placeholder="0"
          className="mb-6 w-full rounded-xl border-slate-200 p-3 text-lg font-mono focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
        />

        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-slate-50 transition-colors"
          >
            إلغاء
          </button>
          <button
            disabled={!(amount > 0)}
            onClick={() => {
              if (!Number.isInteger(amount)) {
                notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
                return;
              }
              onSubmit(amount);
            }}
            className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
          >
            حفظ وتأكيد
          </button>
        </div>
      </div>
    </div>
  );
}
