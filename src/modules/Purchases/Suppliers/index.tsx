import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  User,
  UserPlus,
  DollarSign,
  Phone,
  MessageCircle,
  Undo2,
  FileSpreadsheet,
} from 'lucide-react';
import { useStore, type AppState } from '../../../store/useStore';
import { useMigrateSupplierRefs } from './hooks/useMigrateSupplierRefs';
import PurchaseOrdersTab from './PurchaseOrdersTab';
import SupplierProfile from './components/SupplierProfile';
import { SupplierFormModal } from './components/SupplierFormModal';
import { SupplierPaymentModal } from './components/SupplierPaymentModal';
import { SupplierReturnModal } from './components/SupplierReturnModal';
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
import { exportSuppliersListToCSV } from './utils/exportSuppliersCsv';
import {
  allocatePaymentToSpecificInvoices,
  computeSupplierInvoicesSummary,
} from './utils/supplierInvoiceUtils';
import { formatDZD } from '../../../shared/utils/format';
import { warehouseEnabled } from '../../../shared/config/features';
import type { ErpDocument, Product } from '../../../shared/types';
import { enqueue } from '../../../db/outbox';
import { notify } from '../../../shared/notify';
import { generateSupplierWhatsAppLink } from '../../../utils/whatsapp';
import { uuid } from '../../../lib/uuid';
import { MobileAPI } from '../../../api/client';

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
  const setSupplierInvoices = useStore((s: AppState) => s.setSupplierInvoices);
  const supplierReturns = useStore((s: AppState) => s.supplierReturns) as ErpDocument[];
  const setSupplierReturns = useStore((s: AppState) => s.setSupplierReturns);
  const products = useStore((s: AppState) => s.products) as Product[];
  const updateProductsDelta = useStore((s: AppState) => s.updateProductsDelta);
  const pendingPurchaseDraft = useStore((s: AppState) => s.pendingPurchaseDraft);

  const [view, setView] = useState<View>({ mode: 'list' });
  const [tab, setTab] = useState<'suppliers' | 'purchaseOrders'>('suppliers');
  const [pendingPoInboxCount, setPendingPoInboxCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const refreshPendingCount = async () => {
      try {
        const [draftsRes, receiptsRes] = await Promise.allSettled([
          typeof MobileAPI?.getPendingOcrDrafts === 'function'
            ? MobileAPI.getPendingOcrDrafts('pending')
            : Promise.resolve(null),
          typeof MobileAPI?.getPendingReceipts === 'function'
            ? MobileAPI.getPendingReceipts()
            : Promise.resolve(null),
        ]);
        if (!active) return;
        const draftsCount =
          draftsRes.status === 'fulfilled' &&
          draftsRes.value?.success &&
          Array.isArray(draftsRes.value.drafts)
            ? draftsRes.value.drafts.length
            : 0;
        const receiptsCount =
          receiptsRes.status === 'fulfilled' &&
          receiptsRes.value?.success &&
          Array.isArray(receiptsRes.value.receipts)
            ? receiptsRes.value.receipts.length
            : 0;
        const nextCount = draftsCount + receiptsCount;
        setPendingPoInboxCount(prev => (prev === nextCount ? prev : nextCount));
      } catch {
        // non-fatal background count
      }
    };
    void refreshPendingCount();
    const onUpdated = () => {
      void refreshPendingCount();
    };
    window.addEventListener('phone_scan_ocr_invoice', onUpdated);
    window.addEventListener('mobile-ocr-drafts-updated', onUpdated);
    window.addEventListener('mobile-po-receipts-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('phone_scan_ocr_invoice', onUpdated);
      window.removeEventListener('mobile-ocr-drafts-updated', onUpdated);
      window.removeEventListener('mobile-po-receipts-updated', onUpdated);
    };
  }, []);

  useEffect(() => {
    if (pendingPurchaseDraft && pendingPurchaseDraft.items.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTab('purchaseOrders');
      setView({ mode: 'list' });
    }
  }, [pendingPurchaseDraft]);

  useEffect(() => {
    const consumePendingPoTab = () => {
      try {
        if (window.sessionStorage.getItem('superpos:pending-suppliers-tab') === 'purchaseOrders') {
          window.sessionStorage.removeItem('superpos:pending-suppliers-tab');
          setTab('purchaseOrders');
          setView({ mode: 'list' });
        }
      } catch {
        // ignore storage errors
      }
    };
    consumePendingPoTab();
    const handleOpenPo = () => {
      setTab('purchaseOrders');
      setView({ mode: 'list' });
    };
    window.addEventListener('open-supplier-po-tab', handleOpenPo);
    return () => window.removeEventListener('open-supplier-po-tab', handleOpenPo);
  }, []);
  const [search, setSearch] = useState('');
  const [kpiFilter, setKpiFilter] = useState<'all' | 'withDebt' | 'overdue'>('all');

  // حالة النوافذ المنبثقة للموردين والسداد والمرتجعات
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentSupplier, setPaymentSupplier] = useState<Supplier | null>(null);
  const [targetInvoiceIdForPayment, setTargetInvoiceIdForPayment] = useState<string | undefined>(
    undefined
  );
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [returnSupplierId, setReturnSupplierId] = useState<string | number | undefined>(undefined);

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
        const updateOpId = uuid();
        await enqueue({
          endpoint: `/api/suppliers/${editingSupplier.id}`,
          method: 'PUT',
          payload: {
            ...data,
            creditLimitCents: (data.creditLimit ?? 500000) * 100,
          },
          idempotencyKey: `SUP-UPD-${editingSupplier.id}-${updateOpId}`,
        });
        notify.success('تم تحديث بيانات المورد بنجاح');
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
        notify.success('تمت إضافة المورد الجديد بنجاح');
      }
      setIsFormModalOpen(false);
      setEditingSupplier(null);
    } catch (err) {
      console.error('Error saving supplier:', err);
      notify.error('حدث خطأ أثناء حفظ بيانات المورد');
    }
  };

  // تسجيل دفعة لمورد وتحديث الأرصدة وسجل المستندات وسداد الفواتير المحددة (المرحلة 4)
  const handleConfirmPayment = async (params: {
    amount: number;
    paymentMethod: 'cash' | 'safe' | 'bank';
    reference?: string;
    notes?: string;
    allowAdvancePayment?: boolean;
    allocatedInvoices?: Array<{
      invoiceId: string;
      allocatedAmount: number;
    }>;
  }) => {
    if (!paymentSupplier) return;
    try {
      const docId = 'DOC-SPAY-' + uuid();
      const paymentRef = params.reference || `PAY-${paymentSupplier.id}-${Date.now()}`;

      // 1) تحديث فواتير المورد محلياً ثم إرسالها مع الدفعة عبر طلب ذري واحد (Decision Lock #11)
      if (params.allocatedInvoices && params.allocatedInvoices.length > 0) {
        const { updatedInvoices } = allocatePaymentToSpecificInvoices(
          params.allocatedInvoices.map(a => ({
            invoiceId: a.invoiceId,
            amount: a.allocatedAmount,
          })),
          globalSupplierInvoices
        );

        await setSupplierInvoices(updatedInvoices);
      }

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
          allocatedInvoices: params.allocatedInvoices,
        },
      };

      setDocuments([...rawDocuments, newDoc]);

      setSuppliers(
        suppliers.map(s =>
          String(s.id) === String(paymentSupplier.id)
            ? {
                ...s,
                debt: params.allowAdvancePayment
                  ? (s.debt || 0) - params.amount
                  : Math.max(0, (s.debt || 0) - params.amount),
                outstandingBalance: params.allowAdvancePayment
                  ? (s.outstandingBalance || 0) - params.amount
                  : Math.max(0, (s.outstandingBalance || 0) - params.amount),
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
          allocatedInvoices: params.allocatedInvoices,
        },
        idempotencyKey: docId,
      });

      notify.success(`تم تسجيل دفعة بقيمة ${formatDZD(params.amount)} بنجاح`);
      setIsPaymentModalOpen(false);
      setPaymentSupplier(null);
      setTargetInvoiceIdForPayment(undefined);
    } catch (err) {
      console.error('Error recording supplier payment:', err);
      notify.error('حدث خطأ أثناء تسجيل الدفعة');
    }
  };

  // تسجيل وحفظ وصل إرجاع بضاعة لمورد (المرحلة 2)
  const handleSaveSupplierReturn = async (returnDoc: ErpDocument, updatedProducts: Product[]) => {
    try {
      if (updatedProducts.length > 0) {
        updateProductsDelta(updatedProducts);
      }

      await setSupplierReturns([returnDoc, ...supplierReturns]);

      const detailsObj =
        returnDoc.details &&
        typeof returnDoc.details === 'object' &&
        !Array.isArray(returnDoc.details)
          ? (returnDoc.details as {
              items?: Array<{ productId?: string | number; qty: number; unitPrice: number }>;
            })
          : {};
      const returnAmount = returnDoc.total || returnDoc.amount || 0;
      const stockLocation: 'warehouse' | 'shop' = warehouseEnabled ? 'warehouse' : 'shop';

      if (returnDoc.supplierId) {
        setSuppliers(
          suppliers.map(s =>
            String(s.id) === String(returnDoc.supplierId)
              ? {
                  ...s,
                  debt: (s.debt || 0) - returnAmount,
                  outstandingBalance: (s.outstandingBalance || 0) - returnAmount,
                }
              : s
          )
        );
        await enqueue({
          endpoint: `/api/suppliers/${returnDoc.supplierId}/return`,
          method: 'POST',
          payload: {
            id: returnDoc.id,
            amount: returnAmount,
            amountCents: Math.round(returnAmount * 100),
            reference: returnDoc.reference,
            location: stockLocation,
            items: Array.isArray(detailsObj.items)
              ? detailsObj.items.map(it => ({
                  productId: it.productId,
                  qty: it.qty,
                  buyPrice: it.unitPrice,
                  location: stockLocation,
                }))
              : [],
          },
          idempotencyKey: `SUP-RET-${returnDoc.id}`,
        });
      }
    } catch (err) {
      console.error('Error recording supplier return:', err);
      throw err;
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
    const seenReturnDocIds = new Set<string>();
    supplierReturns.forEach((ret: ErpDocument) => {
      if (ret.status === 'cancelled' || ret.status === 'ملغاة') return;
      const s = resolve(ret.supplierId, ret.supplierName);
      if (!s) return;
      const retId = String(ret.id || uuid());
      seenReturnDocIds.add(retId);
      out.push({
        id: retId,
        type: 'return',
        supplierId: String(s.id),
        amount: ret.total || ret.amount || 0,
        date: ret.date || new Date().toISOString(),
        ref: ret.reference,
        label: 'مرتجع',
      });
    });

    // 3) الدفعات/المرتجعات/الرصيد الافتتاحي من documents (مع منع تكرار المرتجعات وتصفية مرتجعات الزبائن)
    const parseJsonRecord = (val: unknown): Record<string, unknown> => {
      if (!val) return {};
      if (typeof val === 'string') {
        try {
          const parsed = JSON.parse(val) as unknown;
          return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        } catch {
          return {};
        }
      }
      return typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
    };

    rawDocuments.forEach((doc: ErpDocument) => {
      if (!['payment', 'return', 'opening', 'opening_balance'].includes(doc.type)) return;
      if (doc.status === 'cancelled' || doc.status === 'ملغاة') return;
      if (doc.type === 'return' && seenReturnDocIds.has(String(doc.id))) return;

      const metaObj = parseJsonRecord((doc as unknown as { metadata?: unknown }).metadata);
      const detailsObj = parseJsonRecord(doc.details);
      const docSupplierId =
        doc.supplierId ??
        (typeof metaObj.supplierId === 'string' || typeof metaObj.supplierId === 'number'
          ? metaObj.supplierId
          : undefined) ??
        (typeof detailsObj.supplierId === 'string' || typeof detailsObj.supplierId === 'number'
          ? detailsObj.supplierId
          : undefined);
      const docSupplierName =
        doc.supplierName ??
        (typeof metaObj.supplierName === 'string' ? metaObj.supplierName : undefined) ??
        (typeof detailsObj.supplierName === 'string' ? detailsObj.supplierName : undefined);

      // لا تدخل مستندات بدون معرف مورد (مثل مرتجعات الزبائن أو مدفوعات الديون) في كشف المورد
      if (
        docSupplierId == null &&
        detailsObj.source !== 'Supplier Return' &&
        detailsObj.source !== 'Supplier Payment' &&
        !doc.supplierName
      ) {
        return;
      }

      const s = resolve(docSupplierId, docSupplierName);
      if (!s) return;
      if (doc.type === 'return') seenReturnDocIds.add(String(doc.id));
      out.push({
        id: doc.id,
        type: asDocType(doc.type),
        supplierId: String(s.id),
        amount: Math.abs(doc.amount),
        date: doc.date,
        ref: doc.reference,
        label:
          doc.type === 'opening' || doc.type === 'opening_balance'
            ? 'رصيد افتتاحي'
            : doc.type === 'return'
              ? 'مرتجع'
              : 'دفعة',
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

  // فهرسة المستندات مرة واحدة: O(D)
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

  // تصدير جدول الموردين الإجمالي بملف Excel / CSV (المرحلة 3)
  const handleExportSuppliers = () => {
    try {
      exportSuppliersListToCSV(suppliers, (s: Supplier) => computeBalanceFromDocs(docsOf(s.id)));
      notify.success('تم تصدير قائمة الموردين بصيغة Excel/CSV بنجاح');
    } catch (err) {
      console.error('Failed to export suppliers list CSV:', err);
      notify.error('فشل تصدير قائمة الموردين');
    }
  };

  // التصفية والبحث مع دعم فلاتر الـ KPIs
  const filtered = useMemo(() => {
    return rows.filter((r: SupplierRow) => {
      const query = search.trim().toLowerCase();
      const matchesSearch =
        !query ||
        r.supplier.name.toLowerCase().includes(query) ||
        (r.supplier.company && r.supplier.company.toLowerCase().includes(query)) ||
        (r.supplier.phone && r.supplier.phone.includes(query)) ||
        (r.supplier.phoneSecondary && r.supplier.phoneSecondary.includes(query)) ||
        (r.supplier.driverName && r.supplier.driverName.toLowerCase().includes(query));

      if (!matchesSearch) return false;

      if (kpiFilter === 'withDebt') return r.balance > 0;
      if (kpiFilter === 'overdue') return r.overdue;
      return true;
    });
  }, [rows, search, kpiFilter]);

  const kpis = useMemo(
    () => ({
      count: rows.length,
      totalDebt: rows.reduce((s: number, r: SupplierRow) => s + r.balance, 0),
      overdue: rows.filter((r: SupplierRow) => r.overdue).length,
      withDebt: rows.filter((r: SupplierRow) => r.balance > 0).length,
    }),
    [rows]
  );

  const supplierInvoicesSummaryMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeSupplierInvoicesSummary>>();
    for (const s of suppliers) {
      map.set(String(s.id), computeSupplierInvoicesSummary(globalSupplierInvoices, s.id));
    }
    return map;
  }, [globalSupplierInvoices, suppliers]);

  const selected =
    view.mode !== 'list'
      ? suppliers.find((s: Supplier) => String(s.id) === String(view.id))
      : undefined;

  return (
    <div dir="rtl" className="space-y-6 max-w-7xl mx-auto">
      {/* شريط تبويبات موديول المشتريات */}
      <div className="flex gap-4 border-b border-slate-200 dark:border-slate-700 pb-4 mb-4">
        <button
          onClick={() => setTab('suppliers')}
          className={`pb-2 text-sm font-bold border-b-2 transition-colors ${
            tab === 'suppliers'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          الموردون (Fournisseurs)
        </button>
        <button
          onClick={() => setTab('purchaseOrders')}
          className={`pb-2 text-sm font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            tab === 'purchaseOrders'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <span>أوامر الشراء (Bons de Commande)</span>
          {pendingPoInboxCount > 0 && (
            <span
              data-testid="po-pending-inbox-badge"
              className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-black shadow-sm"
              title="مسودات OCR واستلامات هاتفية بانتظار المراجعة"
            >
              {pendingPoInboxCount}
            </span>
          )}
        </button>
      </div>

      {tab === 'purchaseOrders' && <PurchaseOrdersTab _lang={lang} />}

      {tab === 'suppliers' && (
        <>
          {/* بطاقات الـ KPIs التفاعلية للفلترة الفورية */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Kpi
              label="عدد الموردين"
              value={String(kpis.count)}
              isActive={kpiFilter === 'all'}
              onClick={() => setKpiFilter('all')}
            />
            <Kpi
              label="إجمالي الديون"
              value={formatDZD(kpis.totalDebt)}
              accent="text-rose-600 dark:text-rose-400"
              isActive={kpiFilter === 'withDebt'}
              onClick={() => setKpiFilter(kpiFilter === 'withDebt' ? 'all' : 'withDebt')}
            />
            <Kpi
              label="موردون مدينون"
              value={String(kpis.withDebt)}
              accent="text-amber-600 dark:text-amber-400"
              isActive={kpiFilter === 'withDebt'}
              onClick={() => setKpiFilter(kpiFilter === 'withDebt' ? 'all' : 'withDebt')}
            />
            <Kpi
              label="متأخرون (90+ يوم)"
              value={String(kpis.overdue)}
              accent="text-rose-600 dark:text-rose-400"
              isActive={kpiFilter === 'overdue'}
              onClick={() => setKpiFilter(kpiFilter === 'overdue' ? 'all' : 'overdue')}
            />
          </div>

          {view.mode === 'list' && (
            <>
              {/* شريط البحث وزر إضافة المورد */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <div className="relative w-full sm:w-80">
                    <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                    <input
                      value={search}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setSearch(e.target.value)
                      }
                      placeholder="بحث بالاسم، الشركة، الهاتف، السائق..."
                      className="w-full rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:text-white shadow-sm py-2 pr-10 pl-3 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none font-medium"
                    />
                  </div>

                  {kpiFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setKpiFilter('all')}
                      className="text-xs px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold transition-colors whitespace-nowrap"
                    >
                      إلغاء الفلترة ✕
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportSuppliers}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 dark:text-emerald-300 dark:border-emerald-800 rounded-xl text-sm font-bold transition-all active:scale-95 shrink-0"
                    title="تصدير بيانات وأرصدة الموردين بصيغة Excel / CSV"
                  >
                    <FileSpreadsheet size={16} className="text-emerald-600 dark:text-emerald-400" />
                    <span>تصدير Excel</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setReturnSupplierId(undefined);
                      setIsReturnModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-300 dark:border-rose-800 rounded-xl text-sm font-bold transition-all active:scale-95 shrink-0"
                    title="تسجيل وصل إرجاع بضاعة لمورد وخصمها من حسابه والمخزون"
                  >
                    <Undo2 size={16} />
                    <span>إرجاع بضاعة</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingSupplier(null);
                      setIsFormModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold shadow-md shadow-indigo-100 dark:shadow-none transition-all active:scale-95 shrink-0"
                  >
                    <UserPlus size={17} />
                    <span>مورد جديد</span>
                  </button>
                </div>
              </div>

              {/* جدول الموردين */}
              <div className="overflow-hidden rounded-2xl bg-white dark:bg-slate-800 shadow-sm border border-slate-100 dark:border-slate-700">
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-gray-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700 text-xs">
                      <tr>
                        <th className="p-4 font-bold">المورد / الشركة</th>
                        <th className="p-4 font-bold">الهاتف والتواصل</th>
                        <th className="p-4 font-bold">الرصيد المستحق</th>
                        <th className="p-4 font-bold">الحالة</th>
                        <th className="p-4 font-bold text-center min-w-[200px]">إجراءات سريعة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50 dark:divide-slate-700">
                      {filtered.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="p-8 text-center text-gray-400 dark:text-slate-500"
                          >
                            لا يوجد موردون مطابقون للبحث أو الفلتر المحدد.
                          </td>
                        </tr>
                      ) : (
                        filtered.map(({ supplier, balance, overdue }: SupplierRow) => {
                          const contactPhone = supplier.phone || supplier.phoneSecondary;
                          const waUrl = generateSupplierWhatsAppLink(supplier);
                          const invSummary = supplierInvoicesSummaryMap.get(
                            String(supplier.id)
                          ) || {
                            totalInvoices: 0,
                            totalAmount: 0,
                            paidAmount: 0,
                            remainingAmount: 0,
                            overdueInvoices: 0,
                            pendingInvoices: 0,
                          };

                          return (
                            <tr
                              key={supplier.id}
                              className="hover:bg-slate-50/50 dark:hover:bg-slate-700/40 transition-colors"
                            >
                              <td className="p-4">
                                <div className="flex items-center gap-3">
                                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold text-sm">
                                    {supplier.name.charAt(0)}
                                  </div>
                                  <div>
                                    <div className="font-bold text-gray-900 dark:text-white">
                                      {supplier.name}
                                    </div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400">
                                      {supplier.company || supplier.category || 'مورد'}
                                      {supplier.driverName && (
                                        <span className="text-[11px] text-slate-400 mr-1">
                                          (السائق: {supplier.driverName})
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="p-4 text-gray-600 dark:text-slate-300 text-xs">
                                <div className="font-mono font-medium" dir="ltr">
                                  {contactPhone || '—'}
                                </div>
                              </td>

                              <td
                                className={`p-4 font-mono tabular-nums font-bold ${
                                  balance > 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {formatDZD(balance)}
                              </td>

                              <td className="p-4">
                                {balance <= 0 ? (
                                  <span className="inline-flex items-center rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 ring-1 ring-inset ring-emerald-600/20 dark:ring-emerald-800">
                                    مسدّد
                                  </span>
                                ) : overdue ? (
                                  <span className="inline-flex items-center rounded-full bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 text-xs font-bold text-rose-700 dark:text-rose-400 ring-1 ring-inset ring-rose-600/10 dark:ring-rose-800">
                                    متأخر (90+ يوم)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-xs font-bold text-amber-700 dark:text-amber-400 ring-1 ring-inset ring-amber-600/20 dark:ring-amber-800">
                                    مدين
                                  </span>
                                )}
                                {invSummary.overdueInvoices > 0 && (
                                  <span className="block mt-1 text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-800">
                                    ⚠️ {invSummary.overdueInvoices} فواتير متأخرة
                                  </span>
                                )}
                              </td>

                              {/* عمود الإجراءات السريعة والمباشرة */}
                              <td className="p-4 text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  {/* أزرار الاتصال والمراسلة الفورية */}
                                  {contactPhone && (
                                    <a
                                      href={`tel:${contactPhone}`}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-400 transition-colors"
                                      title={`اتصال بـ ${contactPhone}`}
                                    >
                                      <Phone size={14} />
                                    </a>
                                  )}

                                  {contactPhone && (
                                    <a
                                      href={waUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-400 transition-colors"
                                      title="مراسلة عبر واتساب"
                                    >
                                      <MessageCircle size={14} />
                                    </a>
                                  )}

                                  {/* زر السداد السريع المباشر لموزع الجملة */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPaymentSupplier(supplier);
                                      setIsPaymentModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors"
                                    title="تسجيل دفعة سداد لهذا المورد فوراً"
                                  >
                                    <DollarSign size={13} />
                                    <span>سداد</span>
                                  </button>

                                  {/* زر عرض الملف الشخصي الكامل */}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setView({ mode: 'profile', id: String(supplier.id) })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 px-2.5 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                                  >
                                    <User size={13} />
                                    <span>عرض الملف</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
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
              invoices={globalSupplierInvoices}
              onEdit={() => {
                setEditingSupplier(selected);
                setIsFormModalOpen(true);
              }}
              onViewStatement={() => setView({ mode: 'statement', id: String(selected.id) })}
              onMakePayment={() => {
                setPaymentSupplier(selected);
                setTargetInvoiceIdForPayment(undefined);
                setIsPaymentModalOpen(true);
              }}
              onPayInvoice={(invoiceId: string) => {
                setPaymentSupplier(selected);
                setTargetInvoiceIdForPayment(invoiceId);
                setIsPaymentModalOpen(true);
              }}
              onReturnGoods={() => {
                setReturnSupplierId(selected.id);
                setIsReturnModalOpen(true);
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

          {/* نافذة إضافة وتعديل المورد الشاملة */}
          <SupplierFormModal
            isOpen={isFormModalOpen}
            onClose={() => {
              setIsFormModalOpen(false);
              setEditingSupplier(null);
            }}
            onSave={handleSaveSupplier}
            editingSupplier={editingSupplier}
          />

          {/* نافذة تسجيل سداد المورد وسداد الفواتير المحددة (المرحلة 4) */}
          <SupplierPaymentModal
            isOpen={isPaymentModalOpen}
            onClose={() => {
              setIsPaymentModalOpen(false);
              setPaymentSupplier(null);
              setTargetInvoiceIdForPayment(undefined);
            }}
            supplier={paymentSupplier}
            currentBalance={
              paymentSupplier ? computeBalanceFromDocs(docsOf(paymentSupplier.id)) : 0
            }
            invoices={globalSupplierInvoices}
            initialSelectedInvoiceId={targetInvoiceIdForPayment}
            onConfirmPayment={handleConfirmPayment}
          />

          {/* نافذة تسجيل وصل إرجاع بضاعة لمورد (المرحلة 2) */}
          <SupplierReturnModal
            isOpen={isReturnModalOpen}
            onClose={() => {
              setIsReturnModalOpen(false);
              setReturnSupplierId(undefined);
            }}
            suppliers={suppliers}
            products={products}
            initialSupplierId={returnSupplierId}
            onSaveReturn={handleSaveSupplierReturn}
          />
        </>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  accent,
  isActive,
  onClick,
}: {
  label: string;
  value: string;
  accent?: string;
  isActive?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-2xl p-5 shadow-sm border text-right transition-all flex flex-col justify-center active:scale-98 cursor-pointer ${
        isActive
          ? 'bg-indigo-50/60 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-500 ring-2 ring-indigo-500/20 dark:ring-indigo-500/30 shadow-md'
          : 'bg-white dark:bg-slate-800 border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/50 dark:hover:bg-slate-700/50'
      }`}
    >
      <div className="flex items-center justify-between w-full">
        <p className="text-xs font-bold text-gray-500 dark:text-slate-400">{label}</p>
        {isActive && (
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-600 text-white">
            نشط
          </span>
        )}
      </div>
      <p
        className={`mt-2 text-2xl font-black font-mono tracking-tight ${accent ?? 'text-gray-900 dark:text-white'}`}
      >
        {value}
      </p>
    </button>
  );
}
