import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import {
  Briefcase,
  Plus,
  TrendingDown,
  ShieldCheck,
  Settings,
  Search,
  ArchiveX,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { FixedAsset } from '../../shared/types/treasury';
import { toCents } from '../../core/financial/money';
import {
  buildBatchDepreciationPlan,
  computeAssetDepreciation,
  estimateMonthlyDepreciation,
  formatDateYmd,
} from './utils/depreciationEngine';
import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { notify } from '../../shared/notify';

type PaymentSource = 'cash' | 'safe' | 'bank';
type AssetStatusFilter = 'all' | 'active' | 'disposed';

const PAYMENT_SOURCE_LABELS: Record<PaymentSource, string> = {
  cash: 'صندوق الكاشير',
  safe: 'الخزنة الرئيسية',
  bank: 'الحساب البنكي',
};

const PAYMENT_SOURCE_ACCOUNTS: Record<PaymentSource, string> = {
  cash: 'cash',
  safe: 'safe',
  bank: 'bank',
};

const ASSET_CATEGORIES = [
  'معدات وأجهزة',
  'سيارات ومركبات',
  'أثاث ومفروشات',
  'عقارات ومباني',
] as const;

export default function Assets() {
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const isDateLocked = useStore((state: AppState) => state.isDateLocked);

  const assets = useStore((state: AppState) => state.fixedAssets) as FixedAsset[];
  const setFixedAssets = useStore((state: AppState) => state.setFixedAssets);

  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [disposeTarget, setDisposeTarget] = useState<FixedAsset | null>(null);
  const [disposeReason, setDisposeReason] = useState('');
  const [disposeWriteOffRemaining, setDisposeWriteOffRemaining] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AssetStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [assetForm, setAssetForm] = useState({
    name: '',
    category: 'معدات وأجهزة',
    purchaseDate: formatDateYmd(),
    purchaseValue: '',
    salvageValue: '0',
    usefulLifeMonths: '60',
    paymentSource: 'cash' as PaymentSource,
  });

  const { totalAssetsValue, totalDepreciation, netBookValue, dueDepreciationTotal } =
    useMemo(() => {
      const todayPlan = buildBatchDepreciationPlan(assets, new Date());
      const totalAssets = assets.reduce((sum: number, a: FixedAsset) => sum + a.purchaseValue, 0);
      const totalDep = assets.reduce(
        (sum: number, a: FixedAsset) => sum + a.accumulatedDepreciation,
        0
      );
      return {
        totalAssetsValue: totalAssets,
        totalDepreciation: totalDep,
        netBookValue: totalAssets - totalDep,
        dueDepreciationTotal: todayPlan.totalDepreciationAmount,
      };
    }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assets.filter((asset: FixedAsset) => {
      if (statusFilter !== 'all' && asset.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && asset.category !== categoryFilter) return false;
      if (q) {
        const nameMatch = (asset.name || '').toLowerCase().includes(q);
        const catMatch = (asset.category || '').toLowerCase().includes(q);
        if (!nameMatch && !catMatch) return false;
      }
      return true;
    });
  }, [assets, searchQuery, statusFilter, categoryFilter]);

  const handleRecordAsset = async () => {
    if (isSubmitting) return;
    const trimmedName = assetForm.name.trim();
    if (!trimmedName || !assetForm.purchaseValue) return;
    const valueNum = Number(assetForm.purchaseValue);
    const salvageNum = Number(assetForm.salvageValue || 0);
    const lifeNum = Number(assetForm.usefulLifeMonths);

    if (!Number.isFinite(valueNum) || valueNum <= 0) {
      notify.warning('قيمة الشراء يجب أن تكون أكبر من الصفر.');
      return;
    }

    if (!Number.isInteger(valueNum) || !Number.isInteger(salvageNum)) {
      notify.warning('المبالغ يجب أن تكون أرقاماً صحيحة بالدينار (بدون فكة).');
      return;
    }

    if (!Number.isFinite(lifeNum) || lifeNum <= 0 || !Number.isInteger(lifeNum)) {
      notify.warning('العمر الافتراضي يجب أن يكون أكبر من الصفر.');
      return;
    }

    if (!Number.isFinite(salvageNum) || salvageNum < 0 || salvageNum >= valueNum) {
      notify.warning('القيمة التخريدية يجب أن تكون موجبة وأقل من قيمة الشراء.');
      return;
    }

    if (isDateLocked(assetForm.purchaseDate)) {
      notify.warning('تاريخ الشراء يقع في فترة مقفلة محاسبياً.');
      return;
    }

    setIsSubmitting(true);
    try {
      const source = assetForm.paymentSource;
      const creditAccount = PAYMENT_SOURCE_ACCOUNTS[source];
      const valueCents = toCents(valueNum);
      const salvageCents = toCents(salvageNum);

      const docId = `AST-tmp_${uuid()}`;
      const newDoc: ErpDocument = {
        id: docId,
        type: 'asset_purchase',
        date: assetForm.purchaseDate,
        amount: valueNum,
        amountCents: valueCents,
        totalCents: valueCents,
        status: 'posted',
        reference: `شراء أصل ثابت: ${trimmedName}`,
      };

      await setDocuments((prev: ErpDocument[]) => [...prev, newDoc]);

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: assetForm.purchaseDate,
          account: 'fixed_assets',
          debit: valueNum,
          debitCents: valueCents,
          credit: 0,
          creditCents: 0,
          description: `شراء أصل ثابت: ${trimmedName}`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: assetForm.purchaseDate,
          account: creditAccount,
          debit: 0,
          debitCents: 0,
          credit: valueNum,
          creditCents: valueCents,
          description: `سداد قيمة شراء أصل: ${trimmedName} من ${PAYMENT_SOURCE_LABELS[source]}`,
          documentRef: docId,
        },
      ];

      await setLedger((prev: LedgerEntry[]) => [...prev, ...newLedgerEntries]);

      const newAsset: FixedAsset = {
        id: docId,
        name: trimmedName,
        category: assetForm.category,
        purchaseDate: assetForm.purchaseDate,
        purchaseValue: valueNum,
        purchaseValueCents: valueCents,
        salvageValue: salvageNum,
        salvageValueCents: salvageCents,
        usefulLifeMonths: lifeNum,
        accumulatedDepreciation: 0,
        accumulatedDepreciationCents: 0,
        lastDepreciationDate: assetForm.purchaseDate,
        status: 'active',
      };

      await setFixedAssets((prev: FixedAsset[]) => [...prev, newAsset]);

      await enqueue({
        endpoint: '/api/assets',
        method: 'POST',
        idempotencyKey: docId,
        payload: {
          ...newAsset,
          purchaseValue: valueNum,
          salvageValue: salvageNum,
          accumulatedDepreciation: 0,
          paymentSource: source,
          idempotencyKey: docId,
          newDoc,
          entries: newLedgerEntries,
        },
      });

      setIsRecordModalOpen(false);
      setAssetForm({
        name: '',
        category: 'معدات وأجهزة',
        purchaseDate: formatDateYmd(),
        purchaseValue: '',
        salvageValue: '0',
        usefulLifeMonths: '60',
        paymentSource: 'cash',
      });
      notify.success('تم تسجيل الأصل بنجاح.');
    } catch {
      notify.error('تعذر تسجيل الأصل الثابت. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRunDepreciation = async () => {
    if (isSubmitting) return;
    const today = formatDateYmd();
    if (isDateLocked(today)) {
      notify.warning('اليوم يقع في فترة مقفلة محاسبياً، لا يمكن حساب الإهلاك.');
      return;
    }

    const plan = buildBatchDepreciationPlan(assets, new Date());

    if (plan.totalDepreciationAmount === 0 || plan.items.length === 0) {
      notify.info('لا توجد إهلاكات مستحقة للأصول المسجلة.');
      return;
    }

    // Lock before awaiting user confirmation to prevent double-click races
    setIsSubmitting(true);
    try {
      const confirmed = await notify.confirm(
        `سيتم تسجيل قسط إهلاك بقيمة ${formatDZD(plan.totalDepreciationAmount)} لـ${plan.items.length} أصل. هل توافق؟`
      );
      if (!confirmed) return;

      const docId = `DEP-tmp_${uuid()}`;
      const amountCents = plan.totalDepreciationAmountCents;

      const newDoc: ErpDocument = {
        id: docId,
        type: 'depreciation',
        date: plan.today,
        amount: plan.totalDepreciationAmount,
        amountCents,
        totalCents: amountCents,
        status: 'posted',
        reference: `إهلاك الأصول الثابتة حتى تاريخ ${plan.today}`,
      };

      await setDocuments((prev: ErpDocument[]) => [...prev, newDoc]);

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: plan.today,
          account: 'depreciation_expense',
          debit: plan.totalDepreciationAmount,
          debitCents: amountCents,
          credit: 0,
          creditCents: 0,
          description: `مصروف إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: plan.today,
          account: 'fixed_assets',
          debit: 0,
          debitCents: 0,
          credit: plan.totalDepreciationAmount,
          creditCents: amountCents,
          description: `مجمع إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
      ];

      await setLedger((prev: LedgerEntry[]) => [...prev, ...newLedgerEntries]);
      await setFixedAssets(plan.updatedAssets);

      await enqueue({
        endpoint: '/api/assets/depreciation/batch',
        method: 'POST',
        idempotencyKey: docId,
        payload: {
          idempotencyKey: docId,
          date: plan.today,
          totalDepreciationAmount: plan.totalDepreciationAmount,
          items: plan.items.map(it => ({
            assetId: it.assetId,
            depreciationForPeriod: it.depreciationForPeriod,
            newAccumulated: it.newAccumulated,
            newStatus: it.newStatus,
          })),
          newDoc,
          entries: newLedgerEntries,
        },
      });

      notify.success('تم اعتماد الإهلاك بنجاح وتحديث قيمة الأصول.');
    } catch {
      notify.error('حدث خطأ أثناء اعتماد الإهلاك.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDispose = async () => {
    if (isSubmitting || !disposeTarget) return;
    const today = formatDateYmd();
    if (isDateLocked(today)) {
      notify.warning('اليوم يقع في فترة مقفلة محاسبياً، لا يمكن استبعاد الأصل.');
      return;
    }

    setIsSubmitting(true);
    try {
      const remainingBook = Math.max(
        0,
        disposeTarget.purchaseValue - disposeTarget.accumulatedDepreciation
      );
      const writeOffAmount = disposeWriteOffRemaining ? remainingBook : 0;
      const writeOffCents = toCents(writeOffAmount);
      const docId = `AST-DISP-tmp_${uuid()}`;
      const reason = disposeReason.trim() || 'تكهين / استبعاد أصل ثابت';

      let newDoc: ErpDocument | undefined;
      let newLedgerEntries: LedgerEntry[] | undefined;

      if (writeOffAmount > 0) {
        newDoc = {
          id: docId,
          type: 'depreciation',
          date: today,
          amount: writeOffAmount,
          amountCents: writeOffCents,
          totalCents: writeOffCents,
          status: 'posted',
          reference: `تكهين أصل ثابت (${disposeTarget.name}): ${reason}`,
        };
        newLedgerEntries = [
          {
            id: `tmp_${uuid()}`,
            date: today,
            account: 'depreciation_expense',
            debit: writeOffAmount,
            debitCents: writeOffCents,
            credit: 0,
            creditCents: 0,
            description: `شطب صافي قيمة أصل مستبعد: ${disposeTarget.name}`,
            documentRef: docId,
          },
          {
            id: `tmp_${uuid()}`,
            date: today,
            account: 'fixed_assets',
            debit: 0,
            debitCents: 0,
            credit: writeOffAmount,
            creditCents: writeOffCents,
            description: `إقفال رصيد أصل مستبعد: ${disposeTarget.name}`,
            documentRef: docId,
          },
        ];
        await setDocuments((prev: ErpDocument[]) => [...prev, newDoc!]);
        await setLedger((prev: LedgerEntry[]) => [...prev, ...newLedgerEntries!]);
      }

      const nextAcc = disposeTarget.accumulatedDepreciation + writeOffAmount;
      await setFixedAssets((prev: FixedAsset[]) =>
        prev.map(a =>
          a.id === disposeTarget.id
            ? {
                ...a,
                accumulatedDepreciation: nextAcc,
                accumulatedDepreciationCents: toCents(nextAcc),
                lastDepreciationDate: today,
                status: 'disposed',
              }
            : a
        )
      );

      await enqueue({
        endpoint: `/api/assets/${encodeURIComponent(disposeTarget.id)}/dispose`,
        method: 'POST',
        idempotencyKey: docId,
        payload: {
          idempotencyKey: docId,
          date: today,
          reason,
          writeOffAmount,
          ...(newDoc ? { newDoc } : {}),
          ...(newLedgerEntries ? { entries: newLedgerEntries } : {}),
        },
      });

      setDisposeTarget(null);
      setDisposeReason('');
      setDisposeWriteOffRemaining(false);
      notify.success('تم استبعاد الأصل وإيقاف إهلاكه المستقبلي بنجاح.');
    } catch {
      notify.error('تعذر استبعاد الأصل.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800 dark:text-slate-100">
            <Briefcase className="text-indigo-500 w-8 h-8" /> إدارة الأصول والإهلاكات
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            تتبع ممتلكات المؤسسة وحساب التدهور المستمر في قيمتها (Depreciation)
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void handleRunDepreciation()}
            disabled={isSubmitting}
            className="bg-amber-100 dark:bg-amber-950/60 hover:bg-amber-200 dark:hover:bg-amber-900/70 text-amber-800 dark:text-amber-300 px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors disabled:opacity-50"
          >
            <Settings className="w-4 h-4" /> احتساب إهلاك الفترة
            {dueDepreciationTotal > 0 && (
              <span className="px-2 py-0.5 bg-amber-500 text-white rounded-full text-xs font-mono">
                {formatDZD(dueDepreciationTotal)}
              </span>
            )}
          </button>
          <button
            onClick={() => setIsRecordModalOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> تسجيل أصل جديد
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-500 rounded-xl flex items-center justify-center shrink-0">
            <ShieldCheck size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
              إجمالي قيمة الأصول
            </p>
            <h3 className="text-2xl font-black text-slate-800 dark:text-slate-100 font-mono tabular-nums">
              {formatDZD(totalAssetsValue)}
            </h3>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-50 dark:bg-rose-950/50 text-rose-500 rounded-xl flex items-center justify-center shrink-0">
            <TrendingDown size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">مجمع الإهلاك</p>
            <h3 className="text-2xl font-black text-rose-600 dark:text-rose-400 font-mono tabular-nums">
              {formatDZD(totalDepreciation)}
            </h3>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-500 rounded-xl flex items-center justify-center shrink-0">
            <Briefcase size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
              صافي القيمة الدفترية
            </p>
            <h3 className="text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
              {formatDZD(netBookValue)}
            </h3>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الأصل أو التصنيف..."
            className="w-full pr-10 pl-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={e => setCategoryFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
        >
          <option value="all">جميع التصنيفات</option>
          {ASSET_CATEGORIES.map(cat => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'active', label: 'نشط' },
              { id: 'disposed', label: 'مستهلك / مستبعد' },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                statusFilter === tab.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-4 font-bold">اسم الأصل</th>
                <th className="p-4 font-bold">التصنيف</th>
                <th className="p-4 font-bold">تاريخ الشراء</th>
                <th className="p-4 font-bold">قيمة الشراء</th>
                <th className="p-4 font-bold">مجمع الإهلاك</th>
                <th className="p-4 font-bold">القيمة الدفترية</th>
                <th className="p-4 font-bold">الاستهلاك</th>
                <th className="p-4 font-bold">الحالة</th>
                <th className="p-4 font-bold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredAssets.map((asset: FixedAsset) => {
                const bookVal = asset.purchaseValue - asset.accumulatedDepreciation;
                const depreciableTotal = Math.max(0, asset.purchaseValue - asset.salvageValue);
                const depPct =
                  depreciableTotal > 0
                    ? Math.min(
                        100,
                        Math.round((asset.accumulatedDepreciation / depreciableTotal) * 100)
                      )
                    : 0;
                const monthlyEst = estimateMonthlyDepreciation(asset);
                const dueNow = computeAssetDepreciation(asset, new Date()).depreciationForPeriod;

                return (
                  <tr
                    key={asset.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="p-4">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {asset.name}
                      </div>
                      <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 flex flex-wrap gap-2">
                        <span>العمر: {asset.usefulLifeMonths} شهر</span>
                        {monthlyEst > 0 && <span>• قسط شهري: {formatDZD(monthlyEst)}</span>}
                        {dueNow > 0 && (
                          <span className="text-amber-600 dark:text-amber-400 font-bold">
                            • مستحق الآن: {formatDZD(dueNow)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-4 text-slate-500 dark:text-slate-400">{asset.category}</td>
                    <td
                      className="p-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums"
                      dir="ltr"
                    >
                      {asset.purchaseDate}
                    </td>
                    <td className="p-4 font-black text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                      {formatDZD(asset.purchaseValue)}
                    </td>
                    <td className="p-4 font-medium text-rose-500 dark:text-rose-400 font-mono tabular-nums">
                      {formatDZD(asset.accumulatedDepreciation)}
                    </td>
                    <td className="p-4 font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                      {formatDZD(bookVal)}
                    </td>
                    <td className="p-4 w-28">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              depPct >= 100 ? 'bg-slate-400' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${depPct}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">
                          {depPct}%
                        </span>
                      </div>
                    </td>
                    <td className="p-4">
                      {asset.status === 'active' ? (
                        <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-lg text-xs font-bold">
                          نشط
                        </span>
                      ) : bookVal <= asset.salvageValue ? (
                        <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-lg text-xs font-bold">
                          مستهلك بالكامل
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-lg text-xs font-bold">
                          مستبعد / مكهّن
                        </span>
                      )}
                    </td>
                    <td className="p-4">
                      {asset.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => {
                            setDisposeTarget(asset);
                            setDisposeReason('');
                            setDisposeWriteOffRemaining(false);
                          }}
                          title="استبعاد / تكهين الأصل"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 rounded-lg text-xs font-bold transition-colors"
                        >
                          <ArchiveX className="w-3.5 h-3.5" />
                          استبعاد
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredAssets.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="p-8 text-center text-slate-400 dark:text-slate-500 font-bold"
                  >
                    {assets.length === 0
                      ? 'لا توجد أصول مسجلة'
                      : 'لا توجد نتائج مطابقة لمعايير البحث'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RECORD ASSET MODAL */}
      <AnimatePresence>
        {isRecordModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 rounded-3xl p-6 shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">تسجيل أصل ثابت جديد</h3>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="block text-sm font-bold mb-1">اسم الأصل *</label>
                    <input
                      type="text"
                      value={assetForm.name}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, name: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none focus:ring-2 focus:ring-indigo-500"
                      placeholder="مثال: سيارة توصيل بيك أب"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">تاريخ الشراء *</label>
                    <input
                      type="date"
                      value={assetForm.purchaseDate}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, purchaseDate: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">التصنيف *</label>
                    <select
                      value={assetForm.category}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setAssetForm({ ...assetForm, category: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                    >
                      {ASSET_CATEGORIES.map(cat => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-bold mb-1">قيمة الشراء (د.ج) *</label>
                    <input
                      type="number"
                      value={assetForm.purchaseValue}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, purchaseValue: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-lg font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">
                      العمر الافتراضي (بالأشهر)
                    </label>
                    <input
                      type="number"
                      value={assetForm.usefulLifeMonths}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, usefulLifeMonths: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">60 شهر = 5 سنوات</p>
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">
                      القيمة التخريدية (الخردة)
                    </label>
                    <input
                      type="number"
                      value={assetForm.salvageValue}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, salvageValue: e.target.value })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-bold mb-1">مصدر الدفع *</label>
                    <select
                      value={assetForm.paymentSource}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setAssetForm({
                          ...assetForm,
                          paymentSource: e.target.value as PaymentSource,
                        })
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                    >
                      {(Object.keys(PAYMENT_SOURCE_LABELS) as PaymentSource[]).map(src => (
                        <option key={src} value={src}>
                          {PAYMENT_SOURCE_LABELS[src]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => void handleRecordAsset()}
                  disabled={isSubmitting || !assetForm.name.trim() || !assetForm.purchaseValue}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  {assetForm.paymentSource === 'cash'
                    ? 'تسجيل وخصم القيمة من الصندوق'
                    : `تسجيل وخصم القيمة من ${PAYMENT_SOURCE_LABELS[assetForm.paymentSource]}`}
                </button>
                <button
                  onClick={() => setIsRecordModalOpen(false)}
                  className="px-6 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* DISPOSE ASSET MODAL */}
      <AnimatePresence>
        {disposeTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 rounded-3xl p-6 shadow-2xl max-w-md w-full border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-2 text-rose-600 dark:text-rose-400">
                استبعاد وتكهين أصل ثابت
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                الأصل:{' '}
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {disposeTarget.name}
                </span>{' '}
                — القيمة الدفترية الحالية:{' '}
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {formatDZD(
                    Math.max(0, disposeTarget.purchaseValue - disposeTarget.accumulatedDepreciation)
                  )}
                </span>
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold mb-1">سبب الاستبعاد / التكهين</label>
                  <input
                    type="text"
                    value={disposeReason}
                    onChange={e => setDisposeReason(e.target.value)}
                    placeholder="مثال: تلف نهائي / بيع / استبدال..."
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                  />
                </div>
                {disposeTarget.purchaseValue > disposeTarget.accumulatedDepreciation && (
                  <label className="flex items-start gap-2.5 p-3 bg-rose-50 dark:bg-rose-950/40 rounded-xl border border-rose-200/70 dark:border-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={disposeWriteOffRemaining}
                      onChange={e => setDisposeWriteOffRemaining(e.target.checked)}
                      className="mt-0.5 w-4 h-4 text-rose-600 rounded"
                    />
                    <span className="text-xs font-bold text-rose-800 dark:text-rose-300 leading-relaxed">
                      شطب القيمة الدفترية المتبقية (
                      {formatDZD(
                        disposeTarget.purchaseValue - disposeTarget.accumulatedDepreciation
                      )}
                      ) كمصروف تكهين وإهلاك فوري في دفتر الأستاذ
                    </span>
                  </label>
                )}
              </div>

              <div className="flex gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => void handleConfirmDispose()}
                  disabled={isSubmitting}
                  className="flex-1 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد الاستبعاد
                </button>
                <button
                  type="button"
                  onClick={() => setDisposeTarget(null)}
                  className="px-6 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
