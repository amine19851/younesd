

===== FILE: src/modules/Purchases/Suppliers/index.tsx (445 lines) =====
```typescript
import React, { useMemo, useState } from 'react';
import { Search, Plus, User } from 'lucide-react';
import { useStore, type AppState } from '../../../store/useStore';
import { useSeedSuppliersDev } from './hooks/useSeedSuppliersDev';
import { useMigrateSupplierRefs } from './hooks/useMigrateSupplierRefs';
import OCRInvoicesTab from './OCRInvoicesTab';
import PurchaseOrdersTab from './PurchaseOrdersTab';
import SupplierProfile from './components/SupplierProfile';
import type { Supplier } from '../../../data/procurementTypes';
import SupplierStatementView from './components/SupplierStatement';
import { SupplierFormModal } from './components/SupplierFormModal';
import {
  buildSupplierDocIndex,
  computeBalanceFromDocs,
  computeAgingFromDocs,
  buildStatementFromDocs,
  type LedgerDocument,
} from './utils/supplierLedger';
import { formatDZD } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';

import { uuid } from '../../../lib/uuid';

type View =
  | { mode: 'list' }
  | { mode: 'profile'; id: string | number }
  | { mode: 'statement'; id: string | number };

export default function SuppliersPage({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  useSeedSuppliersDev();
  useMigrateSupplierRefs();

  const suppliers = useStore((s: AppState) => s.suppliers);
  const rawDocuments = useStore((s: AppState) => s.documents);
  const globalSupplierInvoices = useStore((s: AppState) => s.supplierInvoices);
  const supplierReturns = useStore((s: AppState) => s.supplierReturns);

  const [view, setView] = useState<View>({ mode: 'list' });
  const [tab, setTab] = useState<'suppliers' | 'purchaseOrders' | 'ocr'>('suppliers');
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
    const norm = (x = '') => x.trim().normalize('NFC').toLowerCase();
    const byId = new Map(suppliers.map(s => [String(s.id), s]));
    const byName = new Map<string, Supplier[]>();
    for (const s of suppliers) {
      const k = norm(s.name);
      const arr = byName.get(k);
      if (arr) arr.push(s);
      else byName.set(k, [s]);
    }
    // يفضّل supplierId؛ يرجع للاسم المطبّع؛ لا يربط الأسماء المكرّرة عشوائيًا؛ يسجّل بدل الإسقاط الصامت
    const resolve = (supplierId: unknown, supplierName?: string): Supplier | undefined => {
      if (supplierId != null && String(supplierId) !== '') {
        const s = byId.get(String(supplierId));
        if (s) return s;
      }
      const matches = byName.get(norm(supplierName ?? '')) ?? [];
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) console.warn('[suppliers] اسم مكرّر غامض، تجاهل:', supplierName);
      else console.warn('[suppliers] مستند بلا مورد مطابق:', supplierName);
      return undefined;
    };
    // 1) الفواتير
    globalSupplierInvoices.forEach((inv: unknown) => {
      const s = resolve(inv.supplierId, inv.supplierName);
      if (!s) return;
      out.push({
        id: inv.id || uuid(),
        type: 'invoice',
        supplierId: String(s.id),
        amount: inv.totalAmount || inv.total || 0,
        date: inv.issueDate || inv.date || new Date().toISOString(),
        dueDate: inv.dueDate,
        ref: inv.invoiceNumber,
        label: 'فاتورة',
      });
    });
    // 2) المرتجعات من متجر supplierReturns
    supplierReturns.forEach((ret: unknown) => {
      const s = resolve(ret.supplierId, ret.supplierName);
      if (!s) return;
      out.push({
        id: ret.id || uuid(),
        type: 'return',
        supplierId: String(s.id),
        amount: ret.totalAmount || ret.total || 0,
        date: ret.date || new Date().toISOString(),
        ref: ret.returnNumber,
        label: 'مرتجع',
      });
    });
    // 3) الدفعات/المرتجعات/الرصيد الافتتاحي من documents (BUG-3: أضفنا "return")
    rawDocuments.forEach((doc: unknown) => {
      if (!['payment', 'return', 'opening'].includes(doc.type)) return;
      const s = resolve(doc.supplierId, doc.supplierName);
      if (!s) return;
      out.push({
        id: doc.id,
        type: doc.type === 'opening' ? 'opening_balance' : (doc.type as unknown),
        supplierId: String(s.id),
        amount: Math.abs(doc.amount), // موجب دائمًا في LedgerDocument
        date: doc.date,
        ref: doc.reference,
        label: doc.type === 'opening' ? 'رصيد افتتاحي' : doc.type === 'return' ? 'مرتجع' : 'دفعة',
      });
    });
    return out;
  }, [globalSupplierInvoices, supplierReturns, rawDocuments, suppliers]);

  // فهرسة المستندات مرّة واحدة: O(D)
  const docIndex = useMemo(() => buildSupplierDocIndex(unifiedDocs), [unifiedDocs]);
  const docsOf = (id: string | number) => docIndex.get(String(id)) ?? [];

  // أرصدة كل الموردين مشتقة: O(D + S)
  const rows = useMemo(() => {
    return suppliers.map(s => {
      const docs = docIndex.get(String(s.id)) ?? [];
      const balance = computeBalanceFromDocs(docs);
      const aging = computeAgingFromDocs(docs);
      return { supplier: s, balance, overdue: aging.d90_plus > 0 };
    });
  }, [suppliers, docIndex]);

  const filtered = rows.filter(
    r =>
      r.supplier.name.toLowerCase().includes(search.toLowerCase()) ||
      (r.supplier.phone && r.supplier.phone.includes(search))
  );

  const kpis = useMemo(
    () => ({
      count: rows.length,
      totalDebt: rows.reduce((s, r) => s + r.balance, 0),
      overdue: rows.filter(r => r.overdue).length,
      withDebt: rows.filter(r => r.balance > 0).length,
    }),
    [rows]
  );

  const selected =
    view.mode !== 'list' ? suppliers.find(s => String(s.id) === String(view.id)) : undefined;
  const selectedEditSupplier =
    isEditModalOpen && selectedEditSupplierId
      ? suppliers.find(s => s.id === selectedEditSupplierId)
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
        <button
          onClick={() => setTab('ocr')}
          className={`pb-2 text-sm font-bold border-b-2 ${tab === 'ocr' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          قراءة الفواتير (OCR)
        </button>
      </div>

      {tab === 'purchaseOrders' && <PurchaseOrdersTab lang={lang} />}
      {tab === 'ocr' && <OCRInvoicesTab lang={lang} />}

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
                    onChange={e => setSearch(e.target.value)}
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
                        filtered.map(({ supplier, balance, overdue }) => (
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
                const doc: ErpDocument = {
                  id: uuid(),
                  type: payFor.kind, // 'payment' أو 'return'
                  supplierId: String(selected.id), // ← المفتاح المستقر
                  supplierName: selected.name, // توافق مؤقت فقط
                  amount: -Math.abs(amount), // سالب في ErpDocument القديم لكن موجب في LedgerDocument
                  date: new Date().toISOString(),
                  reference: payFor.kind === 'payment' ? `PAY-${Date.now()}` : `RET-${Date.now()}`,
                };
                useStore.getState().setDocuments((prev: ErpDocument[]) => [doc, ...prev]);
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
            onSave={newSup => {
              const storeSuppliers = useStore.getState().suppliers;
              if (isAddModalOpen) {
                useStore
                  .getState()
                  .setSuppliers([{ ...newSup, id: uuid() } as unknown, ...storeSuppliers]);
                setAddModalOpen(false);
              } else if (isEditModalOpen && selectedEditSupplierId) {
                useStore
                  .getState()
                  .setSuppliers(
                    storeSuppliers.map(s =>
                      String(s.id) === String(selectedEditSupplierId) ? { ...s, ...newSup } : s
                    )
                  );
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
        onClick={e => e.stopPropagation()}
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
          onChange={e => setVal(e.target.value)}
          placeholder="0.00"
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
            onClick={() => onSubmit(amount)}
            className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
          >
            حفظ وتأكيد
          </button>
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/mockData.ts (277 lines) =====
```typescript
import type { Supplier, SupplierInvoice } from '../../../data/procurementTypes';

export const initialSuppliers = [
  {
    id: 1,
    name: 'ياسين صيد',
    company: 'موزع سيفيتال (Cevital)',
    category: 'موزع رسمي',
    phone: '0555123456',
    phoneSecondary: '0560789012',
    address: 'المنطقة الصناعية، الرويبة، الجزائر',
    marketRegion: 'السمار (العاصمة)',
    nif: '198765432101234',
    rc: '16/00-1234567A20',
    nis: '000123456789012',
    articleNo: '401200345',
    ccp: '0012345678 Key 45',
    rib: '007 999 000123456789 22',
    debt: 150000,
    creditLimit: 300000,
    status: 'نشط',
    lastSupply: '2026-06-05',
    regDate: '2025-01-15',
    paymentTerms: 'دفع مؤجل (30 يوم)',
    driverName: 'مراد بن يوسف',
    driverPlate: '012345-120-16',
    internalNotes: 'المورد الرئيسي للزيت والسكر والسميد. منضبط في مواعيد التسليم.',
    communicationMethod: 'الهاتف',
    recentDeliveries: [
      { date: '2026-06-05', amount: 45000 },
      { date: '2026-05-20', amount: 60000 },
      { date: '2026-05-01', amount: 55000 },
    ],
  },
  {
    id: 2,
    name: 'شركة نسيم للتوزيع',
    company: 'حليب لوموند (Le Monde)',
    category: 'مستورد مباشر',
    phone: '0770987654',
    phoneSecondary: '023-445566',
    address: 'حي الدكاكين، أولاد فايت، الجزائر',
    marketRegion: 'الجزائر الوسطى',
    nif: '187654321098765',
    rc: '16/00-9876543B18',
    nis: '000854210987654',
    articleNo: '401587214',
    ccp: '0098765432 Key 12',
    rib: '007 999 000987654321 88',
    debt: 0,
    creditLimit: 100000,
    status: 'نشط',
    lastSupply: '2026-06-04',
    regDate: '2025-03-20',
    paymentTerms: 'دفع نقدي فوري',
    driverName: 'سعيد بلحوت',
    driverPlate: '009874-118-16',
    internalNotes: 'يوزع الحليب الطازج والأجبان. يطالب بالدفع كاش عند التفريغ.',
    communicationMethod: 'عبر السائق',
    recentDeliveries: [
      { date: '2026-06-04', amount: 15000 },
      { date: '2026-06-02', amount: 12000 },
      { date: '2026-05-30', amount: 14000 },
    ],
  },
  {
    id: 3,
    name: 'عمر كمال',
    company: 'مشروبات غازية حمود بوعلام SPA',
    category: 'جملة الجملة',
    phone: '0661223344',
    phoneSecondary: '021-889900',
    address: 'المنطقة الصناعية، وادي السمار، الجزائر',
    marketRegion: 'حمادي (بومرداس)',
    nif: '195432109876543',
    rc: '16/00-4561230C15',
    nis: '000965123456789',
    articleNo: '401995874',
    ccp: '0045612378 Key 90',
    rib: '007 999 000456123789 54',
    debt: 280000,
    creditLimit: 300000,
    status: 'مديونية عالية',
    lastSupply: '2026-05-28',
    regDate: '2024-11-10',
    paymentTerms: 'دفع بالكريدي (سقف 300,000 دج)',
    driverName: 'كريم وادور',
    driverPlate: '085412-115-35',
    internalNotes: 'نقترب من سقف الكريدي المسموح به معه، يجب تسوية جزء من الحساب.',
    communicationMethod: 'الواتساب',
    recentDeliveries: [
      { date: '2026-05-28', amount: 80000 },
      { date: '2026-05-15', amount: 120000 },
      { date: '2026-04-20', amount: 95000 },
    ],
  },
] as Supplier[];

export const initialPaymentLogs = [
  {
    id: 1,
    date: '2026-06-04 10:30',
    supplierName: 'ياسين صيد',
    amountPaid: 50000,
    remainingDebt: 150000,
    method: 'شيك بنكي',
    cashier: 'أمين',
    transactionId: 'TXN-854721',
  },
  {
    id: 2,
    date: '2026-06-02 14:15',
    supplierName: 'عمر كمال',
    amountPaid: 100000,
    remainingDebt: 280000,
    method: 'CCP (حوالة بريدية)',
    cashier: 'أمين',
    transactionId: 'TXN-984210',
  },
];

export const initialReturns = [
  {
    id: 'RET-001',
    date: '2026-06-03 09:30',
    supplierName: 'شركة نسيم للتوزيع',
    productName: 'ياغورت صومام ممزوج',
    qty: 24,
    lossAmount: 360,
    reason: 'انتهاء الصلاحية قبل التوصيل',
    status: 'تم التعويض',
  },
  {
    id: 'RET-002',
    date: '2026-05-29 11:00',
    supplierName: 'عمر كمال',
    productName: 'مشروب حمود بوعلام 1ل',
    qty: 12,
    lossAmount: 840,
    reason: 'كسر في شحنة التفريغ',
    status: 'انتظار التعويض',
  },
];

export const initialDetailedInvoices = [
  {
    id: 'INV-2026-06-05',
    supplierId: 1,
    date: '2026-06-05',
    totalAmount: 45000,
    paidAmount: 0,
    status: 'غير مدفوعة',
    items: [
      {
        id: '1',
        productName: 'سكر سيفيتال 1كغ',
        qty: 200,
        unit: 'pcs',
        receivedQty: 200,
        unitPrice: 85,
        total: 17000,
      },
      {
        id: '2',
        productName: 'زيت عافية 5 لتر',
        qty: 20,
        unit: 'pcs',
        receivedQty: 20,
        unitPrice: 1050,
        total: 21000,
      },
      {
        id: '3',
        productName: 'سميد عمر بن عمر',
        qty: 10,
        unit: 'pcs',
        receivedQty: 10,
        unitPrice: 700,
        total: 7000,
      },
    ],
  },
  {
    id: 'INV-2026-05-20',
    supplierId: 1,
    date: '2026-05-20',
    totalAmount: 60000,
    paidAmount: 60000,
    status: 'مدفوعة',
    items: [
      {
        id: '4',
        productName: 'سكر سيفيتال 1كغ',
        qty: 300,
        unit: 'pcs',
        receivedQty: 300,
        unitPrice: 85,
        total: 25500,
      },
      {
        id: '5',
        productName: 'زيت عافية 2 لتر',
        qty: 50,
        unit: 'pcs',
        receivedQty: 50,
        unitPrice: 450,
        total: 22500,
      },
      {
        id: '6',
        productName: 'طماطم مصبرة إيزابيل',
        qty: 100,
        unit: 'pcs',
        receivedQty: 100,
        unitPrice: 120,
        total: 12000,
      },
    ],
  },
  {
    id: 'INV-2026-06-04',
    supplierId: 2,
    date: '2026-06-04',
    totalAmount: 15000,
    paidAmount: 15000,
    status: 'مدفوعة',
    items: [
      {
        id: '7',
        productName: 'حليب لوموند',
        qty: 100,
        unit: 'pcs',
        receivedQty: 100,
        unitPrice: 90,
        total: 9000,
      },
      {
        id: '8',
        productName: 'ياغورت ممزوج',
        qty: 150,
        unit: 'pcs',
        receivedQty: 150,
        unitPrice: 40,
        total: 6000,
      },
    ],
  },
  {
    id: 'INV-2026-05-28',
    supplierId: 3,
    date: '2026-05-28',
    totalAmount: 80000,
    paidAmount: 0,
    status: 'غير مدفوعة',
    items: [
      {
        id: '9',
        productName: 'حمود بوعلام 1 لتر',
        qty: 500,
        unit: 'pcs',
        receivedQty: 500,
        unitPrice: 80,
        total: 40000,
      },
      {
        id: '10',
        productName: 'ميراندا 1 لتر',
        qty: 500,
        unit: 'pcs',
        receivedQty: 500,
        unitPrice: 80,
        total: 40000,
      },
    ],
  },
] as SupplierInvoice[];

```


===== FILE: src/modules/Purchases/Suppliers/utils/ocrParser.ts (321 lines) =====
```typescript
import type { Product } from '../../../../shared/types';

export interface OCRProduct {
  id: string | number;
  name: string;
  barcode: string;
  buyPrice: number;
  sellPrice: number;
  qty: number;
  unit: string;
  status: 'new' | 'update' | 'match' | 'إضافة يدوية';
  category: string;
  margin: string;
  isSelected?: boolean;
  isNew?: boolean;
  confidence: number;
  oldBuyPrice?: number;
  priceIncreased?: boolean;
  verified?: boolean;
  matchType?: 'exact' | 'fuzzy' | 'new' | 'alias';
  internalId?: string | number;
  internalName?: string;
  isMathCorrected?: boolean;
  convertedQty?: number;
  expiryDate?: string;
}

export interface QueueItem {
  id: string;
  name: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  file?: File;
  imageUrl?: string;
  error?: string;
}

export interface InvoiceMeta {
  invoiceNumber: string;
  invoiceDate: string;
  subtotal: number;
  tva: number;
  totalTTC: number;
  supplierName?: string;
  itemsSumMismatch?: boolean;
  totalMismatch?: boolean;
  totalCalculatedItems?: number;
}

export type EnhanceMode = 'none' | 'grayscale' | 'highContrast' | 'binarize';

export function preprocessImage(file: File, mode: EnhanceMode): Promise<string> {
  return new Promise((resolve, reject) => {
    if (mode === 'none') {
      resolve(URL.createObjectURL(file));
      return;
    }
    const img = new window.Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(img.src);

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;

        if (mode === 'grayscale') {
          data[i] = data[i + 1] = data[i + 2] = gray;
        } else if (mode === 'highContrast') {
          const factor = (259 * (128 + 255)) / (255 * (259 - 128));
          const newGray = factor * (gray - 128) + 128;
          data[i] = data[i + 1] = data[i + 2] = newGray;
        } else if (mode === 'binarize') {
          const threshold = 128;
          const val = gray > threshold ? 255 : 0;
          data[i] = data[i + 1] = data[i + 2] = val;
        }
      }
      ctx.putImageData(imageData, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
  });
}

function calculateStringDistance(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;

  const nameLower = a.toLowerCase();
  const spName = b.toLowerCase();
  if (nameLower.includes(spName) || spName.includes(nameLower)) return 90;

  const words1 = nameLower.split(/\s+/).filter((w: string) => w.length > 2);
  const words2 = spName.split(/\s+/).filter((w: string) => w.length > 2);

  const overlap = words1.filter((w: string) => words2.includes(w));
  if (words1.length > 0 && overlap.length === words1.length) return 85;
  if (words2.length > 0 && overlap.length === words2.length) return 85;
  if (overlap.length > 0) return 60 + overlap.length * 5;

  return 0;
}

export function parseInvoiceText(rawText: string, products: Product[], suppliers: unknown[]) {
  const extractedProducts: OCRProduct[] = [];
  const lines = rawText
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  let detectedSupplier: { name: string; nif: string; isVerified: boolean } | null = null;
  const meta: InvoiceMeta = {
    invoiceNumber: '',
    invoiceDate: '',
    subtotal: 0,
    tva: 0,
    totalTTC: 0,
  };

  let totalCalculatedItems = 0;

  // Metadata Regex
  // eslint-disable-next-line no-useless-escape
  const invoiceNumRegex = /(?:facture|فاتورة|رقم|n°|nº|n°:|inv)\s*[:#-]?\s*([a-zA-Z0-9-/]+)/i;
  // eslint-disable-next-line no-useless-escape
  const dateRegex =
    /(?:date|تاريخ)\s*[:-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})/i;

  // eslint-disable-next-line no-useless-escape
  const tvaRegex = /(?:tva|ضريبة|t\.v\.a)\s*(?:19%|9%)?\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  // eslint-disable-next-line no-useless-escape
  const ttcRegex = /(?:ttc|net a payer|المجموع|صافي الدفع|total)\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  // eslint-disable-next-line no-useless-escape
  const subtotalRegex = /(?:ht|total ht|المجموع الصافي)\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  let inTableSection = false;

  lines.forEach((line, index) => {
    const lowerLine = line.toLowerCase();

    // Find Supplier
    if (!detectedSupplier && index < 15) {
      const match = suppliers.find(s => lowerLine.includes(s.name.toLowerCase()));
      if (match)
        detectedSupplier = {
          name: match.name,
          nif: (match as unknown).nif || '',
          isVerified: true,
        };
    }

    if (!meta.invoiceNumber) {
      const m = line.match(invoiceNumRegex);
      if (m && m[1] && m[1].length > 3) meta.invoiceNumber = m[1];
    }
    if (!meta.invoiceDate) {
      const m = line.match(dateRegex);
      if (m && m[1]) meta.invoiceDate = m[1].replace(/\//g, '-');
    }
    if (!meta.tva) {
      const m = line.match(tvaRegex);
      if (m && m[1]) meta.tva = parseFloat(m[1].replace(',', '.'));
    }
    if (!meta.totalTTC) {
      const m = line.match(ttcRegex);
      if (m && m[1]) meta.totalTTC = parseFloat(m[1].replace(',', '.'));
    }
    if (!meta.subtotal) {
      const m = line.match(subtotalRegex);
      if (m && m[1]) meta.subtotal = parseFloat(m[1].replace(',', '.'));
    }

    if (
      lowerLine.includes('qte') ||
      lowerLine.includes('qty') ||
      lowerLine.includes('كمية') ||
      lowerLine.includes('designation') ||
      lowerLine.includes('البيان')
    ) {
      inTableSection = true;
      return;
    }

    if (
      lowerLine.includes('total ht') ||
      lowerLine.includes('المجموع') ||
      lowerLine.includes('ttc')
    ) {
      inTableSection = false;
    }

    if (inTableSection) {
      // eslint-disable-next-line no-useless-escape
      const numberRegex = /(\d+[\.,]?\d*)/g;
      const numbers = line.match(numberRegex);
      // eslint-disable-next-line no-useless-escape
      const name = line
        .replace(numberRegex, ' ')
        .replace(/[|/\\:;-[\](){}«»""]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (name.length > 3 && numbers && numbers.length >= 2) {
        const parsedNumbers = numbers.map(n => parseFloat(n.replace(',', '.')));

        let qty = 1;

        let price = 0;

        let lineTotal = 0;

        if (parsedNumbers.length >= 3) {
          qty = parsedNumbers[0];
          price = parsedNumbers[1];
          lineTotal = parsedNumbers[2];

          if (Math.abs(qty * price - lineTotal) > 1) {
            const possiblePrice = parsedNumbers[2] / parsedNumbers[0];
            if (Math.abs(possiblePrice - parsedNumbers[1]) < 1) price = parsedNumbers[1];
          }
        } else {
          qty = parsedNumbers[0];
          price = parsedNumbers[1];
          lineTotal = qty * price;
        }

        totalCalculatedItems += lineTotal;

        const sellPrice = Math.ceil(price * 1.25);
        let confidence = 90;
        let isNew = true;
        let priceIncreased = false;
        let oldBuyPrice = 0;
        let matchType: 'exact' | 'fuzzy' | 'new' | 'alias' = 'new';
        let internalId = undefined;
        let internalName = undefined;

        let bestMatch = products.find(p => p.name.toLowerCase() === name.toLowerCase());

        if (bestMatch) {
          confidence = 100;
          matchType = 'exact';
        } else {
          let highestScore = 0;
          for (const sp of products) {
            const score = calculateStringDistance(name, sp.name);
            if (score > highestScore) {
              highestScore = score;
              bestMatch = sp;
            }
          }
          if (highestScore > 80 && bestMatch) {
            confidence = highestScore;
            matchType = 'fuzzy';
          }
        }

        if (bestMatch && (matchType === 'exact' || matchType === 'fuzzy')) {
          isNew = false;
          internalId = bestMatch.id;
          internalName = bestMatch.name;
          if (price > bestMatch.buyPrice) {
            priceIncreased = true;
            oldBuyPrice = bestMatch.buyPrice;
          }
        }

        extractedProducts.push({
          id: extractedProducts.length + 1,
          name: name,
          barcode: bestMatch?.barcode || '',
          buyPrice: price,
          sellPrice: bestMatch?.sellPrice || sellPrice,
          margin: bestMatch
            ? (((bestMatch.sellPrice - price) / bestMatch.sellPrice) * 100).toFixed(1) + '%'
            : '25%',
          qty: qty,
          unit: 'وحدة',
          status: isNew ? 'new' : 'match',
          category: bestMatch?.category || 'عام',
          isNew,
          confidence,
          oldBuyPrice,
          priceIncreased,
          verified: confidence >= 90,
          matchType,
          internalId,
          internalName,
          isSelected: true,
        });
      }
    }
  });

  if (meta.totalTTC === 0) meta.totalTTC = meta.subtotal + meta.tva;

  meta.totalCalculatedItems = totalCalculatedItems;
  if (meta.subtotal > 0 && Math.abs(totalCalculatedItems - meta.subtotal) > 5)
    meta.itemsSumMismatch = true;
  if (
    meta.totalTTC > 0 &&
    meta.subtotal > 0 &&
    Math.abs(meta.totalTTC - (meta.subtotal + meta.tva)) > 5
  )
    meta.totalMismatch = true;

  return { products: extractedProducts, supplier: detectedSupplier, meta, rawLines: lines };
}

```


===== FILE: src/modules/Purchases/Suppliers/utils/supplierLedger.ts (264 lines) =====
```typescript
import { uuid } from '../../../../lib/uuid';
// دفتر أستاذ المورد: مصدر حقيقة واحد للدين + تقادم FIFO صحيح
// كل الحساب بالسنتيم (integer) لتجنّب أخطاء العائم وضمان تسوية buckets.

const TZ = 'Africa/Algiers';
export type LedgerKind = 'invoice' | 'payment' | 'return';

export interface SupplierInvoiceLike {
  id: string;
  amount: number; // DZD موجب
  issueDate: string; // ISO
  dueDate?: string; // ISO (يُفضَّل للتقادم)
  label?: string;
}

export interface SupplierCreditLike {
  id: string;
  amount: number; // DZD موجب (دفعة أو مرتجع)
  date: string; // ISO
  label?: string;
}

export interface AgingBuckets {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
}

export interface LedgerRow {
  id: string;
  kind: LedgerKind;
  date: string;
  label: string;
  amount: number; // موقّع: فاتورة + ، دفعة/مرتجع −
  runningBalance: number;
}

export interface SupplierStatement {
  rows: LedgerRow[];
  totalDebt: number;
  aging: AgingBuckets;
}

// ---- أدوات مال بالسنتيم ----
const toC = (dzd: number): number => Math.round(dzd * 100);
const fromC = (c: number): number => c / 100;

// ---- عمر باليوم بتوقيت الجزائر (بلا انحراف UTC عند حدود اليوم) ----
function dayNumberInTZ(input: string | Date): number {
  const d = typeof input === 'string' ? new Date(input) : input;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = +parts.find(p => p.type === 'year')!.value;
  const m = +parts.find(p => p.type === 'month')!.value;
  const day = +parts.find(p => p.type === 'day')!.value;
  return Math.floor(Date.UTC(y, m - 1, day) / 86_400_000);
}

export function ageInDays(reference: string | Date, asOf: string | Date = new Date()): number {
  return dayNumberInTZ(asOf) - dayNumberInTZ(reference);
}

function bucketForAge(age: number): keyof AgingBuckets {
  if (age <= 30) return 'd0_30'; // يشمل المستقبلي (age<0) كـ "جاري"
  if (age <= 60) return 'd31_60';
  if (age <= 90) return 'd61_90';
  return 'd90_plus';
}

const agingDate = (inv: SupplierInvoiceLike): string => inv.dueDate ?? inv.issueDate;

// ---- 1) الدين مشتق من الدفتر (مصدر واحد) ----
export function computeSupplierBalance(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[]
): number {
  const c =
    invoices.reduce((s, i) => s + toC(i.amount), 0) -
    payments.reduce((s, p) => s + toC(p.amount), 0) -
    returns.reduce((s, r) => s + toC(r.amount), 0);
  return fromC(c);
}

// ---- 2) تقادم عبر FIFO فعلي على أقدم الفواتير ----
export function computeAging(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[],
  asOf: string | Date = new Date()
): AgingBuckets {
  let creditC =
    payments.reduce((s, p) => s + toC(p.amount), 0) +
    returns.reduce((s, r) => s + toC(r.amount), 0);

  const sorted = [...invoices].sort(
    (a, b) => new Date(agingDate(a)).getTime() - new Date(agingDate(b)).getTime()
  );

  const bC: Record<keyof AgingBuckets, number> = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };

  for (const inv of sorted) {
    let openC = toC(inv.amount);
    const applied = Math.max(0, Math.min(creditC, openC));
    openC -= applied;
    creditC -= applied;
    if (openC <= 0) continue;
    bC[bucketForAge(ageInDays(agingDate(inv), asOf))] += openC;
  }

  return {
    d0_30: fromC(bC.d0_30),
    d31_60: fromC(bC.d31_60),
    d61_90: fromC(bC.d61_90),
    d90_plus: fromC(bC.d90_plus),
  };
}

// ---- 3) الدفتر الزمني + الرصيد الجاري ----
export function buildSupplierStatement(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[],
  asOf: string | Date = new Date()
): SupplierStatement {
  type Raw = { id: string; kind: LedgerKind; date: string; label: string; amountC: number };
  const raws: Raw[] = [
    ...invoices.map(i => ({
      id: i.id,
      kind: 'invoice' as const,
      date: i.issueDate,
      label: i.label ?? 'فاتورة',
      amountC: toC(i.amount),
    })),
    ...payments.map(p => ({
      id: p.id,
      kind: 'payment' as const,
      date: p.date,
      label: p.label ?? 'دفعة',
      amountC: -toC(p.amount),
    })),
    ...returns.map(r => ({
      id: r.id,
      kind: 'return' as const,
      date: r.date,
      label: r.label ?? 'مرتجع',
      amountC: -toC(r.amount),
    })),
  ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let runC = 0;
  const rows: LedgerRow[] = raws.map(e => {
    runC += e.amountC;
    return {
      id: e.id,
      kind: e.kind,
      date: e.date,
      label: e.label,
      amount: fromC(e.amountC),
      runningBalance: fromC(runC),
    };
  });

  return {
    rows,
    totalDebt: computeSupplierBalance(invoices, payments, returns),
    aging: computeAging(invoices, payments, returns, asOf),
  };
}

// ===== إضافات نسخة المستندات (تعيد استخدام دوال المصفوفات السابقة) =====
export type DocType = 'invoice' | 'payment' | 'return' | 'opening_balance';

export interface LedgerDocument {
  id: string;
  type: DocType;
  supplierId: string;
  amount: number; // DZD موجب دائمًا
  date: string; // ISO
  dueDate?: string; // ISO (للفواتير/الرصيد الافتتاحي)
  ref?: string; // مرجع (رقم فاتورة/إيصال)
  label?: string;
}

// فهرسة كل المستندات مرّة واحدة: O(D) بدل O(S×D)
export function buildSupplierDocIndex(docs: LedgerDocument[]): Map<string, LedgerDocument[]> {
  const m = new Map<string, LedgerDocument[]>();
  for (const d of docs) {
    const key = String(d.supplierId);
    const arr = m.get(key);
    if (arr) arr.push(d);
    else m.set(key, [d]);
  }
  return m;
}

// تقسيم مستندات مورد إلى (بنود مدينة / دفعات / مرتجعات)
function partition(docs: LedgerDocument[]) {
  const openItems: SupplierInvoiceLike[] = [];
  const payments: SupplierCreditLike[] = [];
  const returns: SupplierCreditLike[] = [];

  for (const d of docs) {
    if (d.type === 'invoice' || d.type === 'opening_balance') {
      openItems.push({
        id: d.id,
        amount: d.amount,
        issueDate: d.date,
        dueDate: d.dueDate,
        label: d.label ?? (d.type === 'opening_balance' ? 'رصيد افتتاحي' : 'فاتورة'),
      });
    } else if (d.type === 'payment') {
      payments.push({ id: d.id, amount: d.amount, date: d.date, label: d.label ?? 'دفعة' });
    } else if (d.type === 'return') {
      returns.push({ id: d.id, amount: d.amount, date: d.date, label: d.label ?? 'مرتجع' });
    }
  }
  return { openItems, payments, returns };
}

export function computeBalanceFromDocs(docs: LedgerDocument[]): number {
  const { openItems, payments, returns } = partition(docs);
  return computeSupplierBalance(openItems, payments, returns);
}

export function computeAgingFromDocs(
  docs: LedgerDocument[],
  asOf: string | Date = new Date()
): AgingBuckets {
  const { openItems, payments, returns } = partition(docs);
  return computeAging(openItems, payments, returns, asOf);
}

export function buildStatementFromDocs(
  docs: LedgerDocument[],
  asOf: string | Date = new Date()
): SupplierStatement {
  const { openItems, payments, returns } = partition(docs);
  return buildSupplierStatement(openItems, payments, returns, asOf);
}

// مساعد لإنشاء مستند رصيد افتتاحي (للترحيل من نظام سابق)
export function makeOpeningBalance(
  supplierId: string,
  amount: number,
  atDate: string,
  ref = 'رصيد افتتاحي'
): LedgerDocument {
  return {
    id: uuid(),
    type: 'opening_balance',
    supplierId,
    amount,
    date: atDate,
    dueDate: atDate,
    ref,
  };
}

```


===== FILE: src/modules/Purchases/Suppliers/utils/supplierMigration.ts (49 lines) =====
```typescript
import type { Supplier } from '../../../../data/procurementTypes';

export const normalizeName = (x = ''): string => x.trim().normalize('NFC').toLowerCase();

export interface MigrationResult<T> {
  migrated: T[];
  ambiguousNames: string[];
  unmatchedNames: string[];
  changed: number;
}

export function buildNameIndex(suppliers: Supplier[]): Map<string, Supplier[]> {
  const byName = new Map<string, Supplier[]>();
  for (const s of suppliers) {
    const k = normalizeName(s.name);
    const arr = byName.get(k);
    if (arr) arr.push(s);
    else byName.set(k, [s]);
  }
  return byName;
}

// idempotent: لا يلمس المستندات التي تملك supplierId، ولا يربط الأسماء المكرّرة/غير المطابقة
export function migrateDocumentSupplierIds<
  T extends { supplierId?: string | number; supplierName?: string },
>(docs: T[], suppliers: Supplier[]): MigrationResult<T> {
  const byName = buildNameIndex(suppliers);
  const ambiguous = new Set<string>();
  const unmatched = new Set<string>();
  let changed = 0;

  const migrated = docs.map(d => {
    if (d.supplierId != null && String(d.supplierId) !== '') return d;

    const matches = byName.get(normalizeName(d.supplierName ?? '')) ?? [];
    if (matches.length === 1) {
      changed++;
      return { ...d, supplierId: String(matches[0].id) };
    }

    if (matches.length > 1) ambiguous.add(d.supplierName ?? '(بلا اسم)');
    else unmatched.add(d.supplierName ?? '(بلا اسم)');

    return d;
  });

  return { migrated, ambiguousNames: [...ambiguous], unmatchedNames: [...unmatched], changed };
}

```
