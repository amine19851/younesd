import React, { useMemo, useState } from 'react';
import { Search, User, UserPlus } from 'lucide-react';
import { useStore, type AppState } from '../../../store/useStore';
import { useMigrateSupplierRefs } from './hooks/useMigrateSupplierRefs';
import PurchaseOrdersTab from './PurchaseOrdersTab';
import SupplierProfile from './components/SupplierProfile';
import { SupplierFormModal } from './components/SupplierFormModal';
import { SupplierPaymentModal } from './components/SupplierPaymentModal';
import type { Supplier, SupplierInvoice } from '../../../data/procurementTypes';
import SupplierStatementView from './components/SupplierStatement';
import {
  buildSupplierDocIndex,
  computeBalanceFromDocs,
  computeAgingFromDocs,
  buildStatementFromDocs,
  asDocType,
  type LedgerDocument,
} from './utils/supplierLedger';
import { formatDZD } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';
import { enqueue } from '../../../db/outbox';
import { toast } from 'react-hot-toast';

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
  const suppliers = useStore((s: AppState) => s.suppliers) as Supplier[];
  const setSuppliers = useStore((s: AppState) => s.setSuppliers);
  const rawDocuments = useStore((s: AppState) => s.documents) as ErpDocument[];
  const setDocuments = useStore((s: AppState) => s.setDocuments);
  const globalSupplierInvoices = useStore((s: AppState) => s.supplierInvoices) as SupplierInvoice[];
  const supplierReturns = useStore((s: AppState) => s.supplierReturns) as ErpDocument[];

  const [view, setView] = useState<View>({ mode: 'list' });
  const [tab, setTab] = useState<'suppliers' | 'purchaseOrders'>('suppliers');
  const [search, setSearch] = useState('');

  // حالة النوافذ المنبثقة للموردين والسداد
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentSupplier, setPaymentSupplier] = useState<Supplier | null>(null);

  // حفظ أو تعديل مورد
  const handleSaveSupplier = async (data: Partial<Supplier>) => {
    try {
      if (editingSupplier) {
        // تحديث مورد حالي
        const updatedSupplier: Supplier = {
          ...editingSupplier,
          ...data,
        };
        setSuppliers(
          suppliers.map(s => (String(s.id) === String(editingSupplier.id) ? updatedSupplier : s))
        );
        await enqueue({
          endpoint: `/api/suppliers/${editingSupplier.id}`,
          method: 'PUT',
          payload: {
            ...data,
            creditLimitCents: (data.creditLimit ?? 500000) * 100,
          },
          idempotencyKey: `SUP-UPD-${editingSupplier.id}-${Date.now()}`,
        });
        toast.success('تم تحديث بيانات المورد بنجاح');
      } else {
        // إنشاء مورد جديد
        const newId = uuid();
        const newSupplier: Supplier = {
          id: newId,
          name: data.name || '',
          company: data.company || '',
          category: data.category || 'مواد غذائية عامة',
          phone: data.phone || '',
          phoneSecondary: data.phoneSecondary || '',
          address: data.address || '',
          marketRegion: data.marketRegion || '',
          nif: data.nif || '',
          rc: data.rc || '',
          nis: data.nis || '',
          articleNo: data.articleNo || '',
          ccp: data.ccp || '',
          rib: data.rib || '',
          debt: 0,
          outstandingBalance: 0,
          creditLimit: data.creditLimit ?? 500000,
          status: 'نشط',
          lastSupply: '—',
          regDate: new Date().toISOString().split('T')[0] ?? '',
          paymentTerms: data.paymentTerms || 'دفع نقدي',
          driverName: data.driverName || '',
          driverPlate: data.driverPlate || '',
          internalNotes: data.internalNotes || '',
          communicationMethod: data.communicationMethod || 'الهاتف',
          email: data.email || '',
          isArchived: false,
          ...data,
        };
        setSuppliers([newSupplier, ...suppliers]);
        await enqueue({
          endpoint: '/api/suppliers',
          method: 'POST',
          payload: {
            ...newSupplier,
            creditLimitCents: (newSupplier.creditLimit ?? 500000) * 100,
          },
          idempotencyKey: `SUP-CRE-${newId}`,
        });
        toast.success('تمت إضافة المورد الجديد بنجاح');
      }
      setIsFormModalOpen(false);
      setEditingSupplier(null);
    } catch (err) {
      console.error('Error saving supplier:', err);
      toast.error('حدث خطأ أثناء حفظ بيانات المورد');
    }
  };

  // تسجيل دفعة لمورد وتحديث الأرصدة وسجل المستندات فوراً
  const handleConfirmPayment = async (params: {
    amount: number;
    paymentMethod: 'cash' | 'safe' | 'bank';
    reference?: string;
    notes?: string;
    allowAdvancePayment?: boolean;
  }) => {
    if (!paymentSupplier) return;
    try {
      const docId = 'DOC-SPAY-' + uuid();
      const paymentRef = params.reference || `PAY-${paymentSupplier.id}-${Date.now()}`;

      const newDoc: ErpDocument = {
        id: docId,
        type: 'payment',
        date: new Date().toISOString(),
        amount: params.amount,
        amountCents: Math.round(params.amount * 100),
        total: params.amount,
        status: 'posted',
        supplierId: paymentSupplier.id,
        supplierName: paymentSupplier.name,
        reference: paymentRef,
        details: {
          paymentMethod: params.paymentMethod,
          notes: params.notes,
        },
      };

      setDocuments([...rawDocuments, newDoc]);

      setSuppliers(
        suppliers.map(s =>
          String(s.id) === String(paymentSupplier.id)
            ? {
                ...s,
                debt: Math.max(0, (s.debt || 0) - params.amount),
                outstandingBalance: Math.max(0, (s.outstandingBalance || 0) - params.amount),
              }
            : s
        )
      );

      await enqueue({
        endpoint: `/api/suppliers/${paymentSupplier.id}/payment`,
        method: 'POST',
        payload: {
          amount: params.amount,
          amountCents: Math.round(params.amount * 100),
          reference: paymentRef,
          allowAdvancePayment: params.allowAdvancePayment,
          paymentMethod: params.paymentMethod,
          notes: params.notes,
        },
        idempotencyKey: docId,
      });

      toast.success(`تم تسجيل دفعة بقيمة ${formatDZD(params.amount)} بنجاح`);
      setIsPaymentModalOpen(false);
      setPaymentSupplier(null);
    } catch (err) {
      console.error('Error recording supplier payment:', err);
      toast.error('حدث خطأ أثناء تسجيل الدفعة');
    }
  };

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

  return (
    <div dir="rtl" className="space-y-6 max-w-7xl mx-auto">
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
                    placeholder="بحث عن مورد بالاسم أو الهاتف..."
                    className="w-full rounded-xl border-slate-200 shadow-sm py-2 pr-10 pl-3 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <button
                  onClick={() => {
                    setEditingSupplier(null);
                    setIsFormModalOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold shadow-md shadow-indigo-100 transition-all active:scale-95 shrink-0"
                >
                  <UserPlus size={17} />
                  <span>مورد جديد</span>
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
                            لا يوجد موردون مطابقون للبحث.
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
                                    {supplier.company || supplier.category || 'مورد'}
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
                setEditingSupplier(selected);
                setIsFormModalOpen(true);
              }}
              onViewStatement={() => setView({ mode: 'statement', id: String(selected.id) })}
              onMakePayment={() => {
                setPaymentSupplier(selected);
                setIsPaymentModalOpen(true);
              }}
              onBack={() => setView({ mode: 'list' })}
            />
          )}

          {view.mode === 'statement' && selected && (
            <SupplierStatementView
              statement={buildStatementFromDocs(docsOf(selected.id))}
              supplierName={selected.name}
              onBack={() => setView({ mode: 'profile', id: String(selected.id) })}
            />
          )}

          {/* نافذة إضافة وتعديل المورد */}
          <SupplierFormModal
            isOpen={isFormModalOpen}
            onClose={() => {
              setIsFormModalOpen(false);
              setEditingSupplier(null);
            }}
            onSave={handleSaveSupplier}
            editingSupplier={editingSupplier}
          />

          {/* نافذة تسجيل سداد المورد */}
          <SupplierPaymentModal
            isOpen={isPaymentModalOpen}
            onClose={() => {
              setIsPaymentModalOpen(false);
              setPaymentSupplier(null);
            }}
            supplier={paymentSupplier}
            currentBalance={
              paymentSupplier ? computeBalanceFromDocs(docsOf(paymentSupplier.id)) : 0
            }
            onConfirmPayment={handleConfirmPayment}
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
