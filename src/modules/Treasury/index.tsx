import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import {
  Building2,
  Wallet,
  ArrowRightLeft,
  History,
  Landmark,
  Coins,
  Search,
  Printer,
  FileSpreadsheet,
} from 'lucide-react';
import { formatDZD } from '../../shared/utils/format';
import type { LedgerEntry, ErpDocument } from '../../shared/types';
import { toCents, fromCents, addCents, subCents } from '../../core/financial/money';
import { uuid } from '../../lib/uuid';
import { notify } from '../../shared/notify';
import { enqueue } from '../../db/outbox';
import { apiFetch } from '../../api/client';
import { TreasuryTransferModal } from './components/TreasuryTransferModal';
import { exportTreasuryHistoryToCsv } from './utils/exportTreasuryCsv';

export default function Treasury({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const ledger = useStore((state: AppState) => state.ledger);
  const documents = useStore((state: AppState) => state.documents);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const lastSyncTimestamp = useStore((state: AppState) => state.lastSyncTimestamp);

  const [showTransferModal, setShowTransferModal] = useState(false);
  const [filterPeriod, setFilterPeriod] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [filterType, setFilterType] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingOutboxState, setPendingOutboxState] = useState<{
    available: boolean;
    refs: Set<string>;
  }>({ available: false, refs: new Set() });
  const [serverBalances, setServerBalances] = useState<{
    cashBalance: number;
    safeBalance: number;
    bankBalance: number;
    totalLiquidity: number;
  } | null>(null);

  const refreshPendingRefs = useCallback(async () => {
    try {
      const { getPendingOutboxRefs } = await import('../../core/sync/pendingOverlay');
      const res = await getPendingOutboxRefs();
      setPendingOutboxState(res);
    } catch {
      /* ignore */
    }
  }, []);

  const fetchBalances = useCallback(() => {
    return apiFetch<{
      success: boolean;
      balances: {
        cash: { balance: number; balanceCents: number };
        safe: { balance: number; balanceCents: number };
        bank: { balance: number; balanceCents: number };
      };
      totalLiquidity: number;
      totalLiquidityCents: number;
    }>('/api/treasury/balances')
      .then(res => {
        if (res?.success && res.balances) {
          setServerBalances({
            cashBalance: res.balances.cash?.balance ?? 0,
            safeBalance: res.balances.safe?.balance ?? 0,
            bankBalance: res.balances.bank?.balance ?? 0,
            totalLiquidity: res.totalLiquidity ?? 0,
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    const syncAll = () => {
      if (!active) return;
      void fetchBalances();
      void import('../../core/sync/pendingOverlay')
        .then(mod => mod.getPendingOutboxRefs())
        .then(res => {
          if (active) setPendingOutboxState(res);
        })
        .catch(() => {});
    };
    syncAll();

    const handleRealtimeRefresh = () => syncAll();
    window.addEventListener('superpos:outbox-flushed', handleRealtimeRefresh);
    window.addEventListener('invoice-cancelled', handleRealtimeRefresh);
    return () => {
      active = false;
      window.removeEventListener('superpos:outbox-flushed', handleRealtimeRefresh);
      window.removeEventListener('invoice-cancelled', handleRealtimeRefresh);
    };
  }, [fetchBalances, lastSyncTimestamp, ledger.length]);

  // 1. Calculate balances: Prefer authoritative server totals + ONLY entries genuinely pending in outbox
  const { cashBalance, safeBalance, bankBalance, totalLiquidity } = useMemo(() => {
    if (serverBalances) {
      let localUnsyncedCashCents = 0;
      let localUnsyncedSafeCents = 0;
      let localUnsyncedBankCents = 0;

      if (pendingOutboxState.available && pendingOutboxState.refs.size > 0) {
        ledger.forEach((entry: LedgerEntry) => {
          const idStr = String(entry.id || '');
          const docRefStr = String(entry.documentRef || '');
          const isPending =
            pendingOutboxState.refs.has(idStr) || pendingOutboxState.refs.has(docRefStr);
          if (!isPending) return;

          const acc = (entry.account || '').toLowerCase();
          const debitCents =
            typeof entry.debitCents === 'number'
              ? entry.debitCents
              : toCents(Number(entry.debit) || 0);
          const creditCents =
            typeof entry.creditCents === 'number'
              ? entry.creditCents
              : toCents(Number(entry.credit) || 0);
          const netMovement = subCents(debitCents, creditCents);

          if (acc === 'cash')
            localUnsyncedCashCents = addCents(localUnsyncedCashCents, netMovement);
          else if (acc === 'safe')
            localUnsyncedSafeCents = addCents(localUnsyncedSafeCents, netMovement);
          else if (acc === 'bank')
            localUnsyncedBankCents = addCents(localUnsyncedBankCents, netMovement);
        });
      }

      const cash = serverBalances.cashBalance + fromCents(localUnsyncedCashCents);
      const safe = serverBalances.safeBalance + fromCents(localUnsyncedSafeCents);
      const bank = serverBalances.bankBalance + fromCents(localUnsyncedBankCents);

      return {
        cashBalance: cash,
        safeBalance: safe,
        bankBalance: bank,
        totalLiquidity: cash + safe + bank,
      };
    }

    let cashCents = 0;
    let safeCents = 0;
    let bankCents = 0;

    ledger.forEach((entry: LedgerEntry) => {
      const acc = (entry.account || '').toLowerCase();
      const debitCents =
        typeof entry.debitCents === 'number' ? entry.debitCents : toCents(Number(entry.debit) || 0);
      const creditCents =
        typeof entry.creditCents === 'number'
          ? entry.creditCents
          : toCents(Number(entry.credit) || 0);

      const netMovement = subCents(debitCents, creditCents);

      if (acc === 'cash') {
        cashCents = addCents(cashCents, netMovement);
      } else if (acc === 'safe') {
        safeCents = addCents(safeCents, netMovement);
      } else if (acc === 'bank') {
        bankCents = addCents(bankCents, netMovement);
      }
    });

    const cash = fromCents(cashCents);
    const safe = fromCents(safeCents);
    const bank = fromCents(bankCents);

    return {
      cashBalance: cash,
      safeBalance: safe,
      bankBalance: bank,
      totalLiquidity: cash + safe + bank,
    };
  }, [ledger, serverBalances, pendingOutboxState]);

  // 2. Filter treasury documents
  const allTreasuryDocs = useMemo(() => {
    return documents
      .filter(
        (d: ErpDocument) =>
          d.type === 'cash_deposit' ||
          d.type === 'check_deposit' ||
          d.type === 'safe_deposit' ||
          d.type === 'safe_withdrawal' ||
          d.type === 'bank_withdrawal'
      )
      .sort(
        (a: ErpDocument, b: ErpDocument) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
  }, [documents]);

  const filteredDocs = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0] ?? '';

    return allTreasuryDocs.filter((doc: ErpDocument) => {
      // فلتر الفترة
      if (filterPeriod === 'today') {
        if (!doc.date.startsWith(todayStr)) return false;
      } else if (filterPeriod === 'week') {
        const docDate = new Date(doc.date);
        const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        if (docDate < weekAgo) return false;
      } else if (filterPeriod === 'month') {
        const docDate = new Date(doc.date);
        if (docDate.getMonth() !== now.getMonth() || docDate.getFullYear() !== now.getFullYear()) {
          return false;
        }
      }

      // فلتر نوع الحركة
      if (filterType !== 'all') {
        if (doc.type !== filterType) return false;
      }

      // فلتر البحث
      if (searchQuery.trim()) {
        const query = searchQuery.trim().toLowerCase();
        const detailsStr = String(doc.details || '').toLowerCase();
        const refStr = String(doc.reference || '').toLowerCase();
        const idStr = String(doc.id || '').toLowerCase();
        const amountStr = String(doc.amount || '');
        if (
          !detailsStr.includes(query) &&
          !refStr.includes(query) &&
          !idStr.includes(query) &&
          !amountStr.includes(query)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [allTreasuryDocs, filterPeriod, filterType, searchQuery]);

  // 3. Confirm Transfer Handler
  const handleConfirmTransfer = async (params: {
    type: 'safe_deposit' | 'safe_withdrawal' | 'cash_deposit' | 'check_deposit' | 'bank_withdrawal';
    sourceAccount: 'cash' | 'safe' | 'bank';
    destinationAccount: 'cash' | 'safe' | 'bank';
    amount: number;
    notes?: string;
    method?: 'cash' | 'check';
  }) => {
    try {
      const { type, sourceAccount, destinationAccount, amount, notes } = params;
      const amountCents = toCents(amount);
      const docId = `TRF-tmp_${uuid()}`;
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

      let defaultDesc = 'تحويل مالي بين الحسابات';
      if (type === 'safe_deposit') defaultDesc = 'توريد نقدية إلى الخزينة المركزية';
      else if (type === 'safe_withdrawal') defaultDesc = 'تغذية صندوق الكاشير من الخزينة المركزية';
      else if (type === 'cash_deposit') defaultDesc = 'إيداع نقدي في الحساب البنكي';
      else if (type === 'check_deposit') defaultDesc = 'إيداع شيك في الحساب البنكي';
      else if (type === 'bank_withdrawal') defaultDesc = 'سحب نقدية من الحساب البنكي';

      const finalDescription = notes || defaultDesc;

      const newDoc: ErpDocument = {
        id: docId,
        type,
        date: nowStr,
        amount,
        amountCents,
        totalCents: amountCents,
        status: 'مكتملة',
        details: finalDescription,
        reference: finalDescription,
      };

      // القيد المحاسبي المزدوج المتوازن:
      // مدين الحساب الوجهة (زيادة الرصيد)
      // دائن الحساب المصدر (نقص الرصيد)
      const newEntries: LedgerEntry[] = [
        {
          id: `TX-${docId}-1`,
          date: nowStr,
          account: destinationAccount,
          debit: amount,
          debitCents: amountCents,
          credit: 0,
          creditCents: 0,
          description: finalDescription,
          documentRef: docId,
        },
        {
          id: `TX-${docId}-2`,
          date: nowStr,
          account: sourceAccount,
          debit: 0,
          debitCents: 0,
          credit: amount,
          creditCents: amountCents,
          description: finalDescription,
          documentRef: docId,
        },
      ];

      await setDocuments([newDoc, ...documents]);
      await setLedger([...newEntries, ...ledger]);

      await enqueue({
        endpoint: '/api/documents/deposit',
        method: 'POST',
        payload: {
          newDoc,
          entries: newEntries,
          idempotencyKey: docId,
        },
        idempotencyKey: docId,
      });

      await refreshPendingRefs();
      try {
        const outboxMod = await import('../../db/outbox');
        if (typeof outboxMod.flushOutbox === 'function') {
          await outboxMod.flushOutbox();
        }
      } catch {
        /* ignore in partial test mocks */
      }
      await fetchBalances();
      await refreshPendingRefs();

      notify.success('تم تسجيل التحويل المالي وتحديث دفاتر الأستاذ بنجاح.');
    } catch (err) {
      console.error('Failed to confirm treasury transfer:', err);
      notify.error('حدث خطأ أثناء تسجيل التحويل المالي.');
    }
  };

  const getDocTypeBadge = (type: string) => {
    switch (type) {
      case 'safe_deposit':
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 inline-flex items-center gap-1">
            <Landmark className="w-3 h-3" /> توريد للخزينة المركزية
          </span>
        );
      case 'safe_withdrawal':
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 inline-flex items-center gap-1">
            <Wallet className="w-3 h-3" /> تغذية الصندوق
          </span>
        );
      case 'cash_deposit':
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 inline-flex items-center gap-1">
            <Building2 className="w-3 h-3" /> إيداع بنكي نقدي
          </span>
        );
      case 'check_deposit':
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 inline-flex items-center gap-1">
            <Building2 className="w-3 h-3" /> إيداع شيك بنكي
          </span>
        );
      case 'bank_withdrawal':
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 inline-flex items-center gap-1">
            <Coins className="w-3 h-3" /> سحب بنكي
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
            {type}
          </span>
        );
    }
  };

  return (
    <div
      className="print-area printable-area space-y-6 max-w-7xl mx-auto"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* الترويسة الرئيسية */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2">
            <Landmark className="text-indigo-600 dark:text-indigo-400 w-7 h-7" />
            <span>الخزينة والسيولة النقدية</span>
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            متابعة أرصدة صناديق الورديات، الخزينة المركزية، والحسابات البنكية والتحويلات الداخلية
          </p>
        </div>
        <div className="flex gap-2 no-print">
          <button
            onClick={() => {
              exportTreasuryHistoryToCsv(filteredDocs, {
                cashBalance,
                safeBalance,
                bankBalance,
                totalLiquidity,
              });
              notify.success('تم تصدير كشف حركة الخزينة بصيغة Excel / CSV بنجاح');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors shadow-sm"
            title="تصدير كشف الخزينة إلى Excel / CSV"
          >
            <FileSpreadsheet size={16} className="text-emerald-600 dark:text-emerald-400" />
            <span>تصدير Excel</span>
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors shadow-sm"
          >
            <Printer size={16} />
            <span>طباعة الكشف</span>
          </button>
          <button
            onClick={() => setShowTransferModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm transition-colors"
          >
            <ArrowRightLeft size={16} />
            <span>تحويل مالي جديد</span>
          </button>
        </div>
      </div>

      {/* بطاقات الأرصدة الثلاثية + إجمالي السيولة */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* 1. رصيد الصندوق */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Wallet size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">
              صندوق الوردية (Cash)
            </p>
            <h3 className="text-xl font-black text-slate-800 dark:text-white tracking-tight font-mono tabular-nums mt-0.5 truncate">
              {formatDZD(cashBalance)}
            </h3>
          </div>
        </div>

        {/* 2. رصيد الخزينة المركزية */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Landmark size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">
              الخزينة المركزية (Safe)
            </p>
            <h3 className="text-xl font-black text-indigo-900 dark:text-indigo-300 tracking-tight font-mono tabular-nums mt-0.5 truncate">
              {formatDZD(safeBalance)}
            </h3>
          </div>
        </div>

        {/* 3. الرصيد البنكي */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Building2 size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">
              الحساب البنكي (Bank)
            </p>
            <h3 className="text-xl font-black text-slate-800 dark:text-white tracking-tight font-mono tabular-nums mt-0.5 truncate">
              {formatDZD(bankBalance)}
            </h3>
          </div>
        </div>

        {/* 4. إجمالي السيولة النقدية */}
        <div className="bg-gradient-to-br from-slate-900 to-indigo-950 dark:from-slate-950 dark:to-indigo-950 p-5 rounded-2xl text-white shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-white/10 text-emerald-400 flex items-center justify-center shrink-0">
            <Coins size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-300 dark:text-slate-300">
              إجمالي السيولة المتاحة
            </p>
            <h3 className="text-xl font-black text-emerald-400 tracking-tight font-mono tabular-nums mt-0.5 truncate">
              {formatDZD(totalLiquidity)}
            </h3>
          </div>
        </div>
      </div>

      {/* سجل الحركات والتحويلات */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* شريط الفلاتر والبحث */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3 bg-slate-50/50 dark:bg-slate-800/40">
          <div className="flex items-center gap-2">
            <History className="text-slate-400 dark:text-slate-500 w-5 h-5 shrink-0" />
            <h3 className="font-bold text-slate-800 dark:text-white text-sm">
              سجل التحويلات والإيداعات
            </h3>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200/60 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {filteredDocs.length} حركة
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {/* فلتر الفترة */}
            <div className="flex bg-slate-200/50 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setFilterPeriod('all')}
                className={`px-3 py-1 rounded-lg transition-all ${
                  filterPeriod === 'all'
                    ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                الكل
              </button>
              <button
                type="button"
                onClick={() => setFilterPeriod('today')}
                className={`px-3 py-1 rounded-lg transition-all ${
                  filterPeriod === 'today'
                    ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => setFilterPeriod('week')}
                className={`px-3 py-1 rounded-lg transition-all ${
                  filterPeriod === 'week'
                    ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                هذا الأسبوع
              </button>
              <button
                type="button"
                onClick={() => setFilterPeriod('month')}
                className={`px-3 py-1 rounded-lg transition-all ${
                  filterPeriod === 'month'
                    ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                هذا الشهر
              </button>
            </div>

            {/* فلتر النوع */}
            <select
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">كافة أنواع المعاملات</option>
              <option value="safe_deposit">توريد للخزينة المركزية</option>
              <option value="safe_withdrawal">تغذية الصندوق</option>
              <option value="cash_deposit">إيداع بنكي نقدي</option>
              <option value="check_deposit">إيداع شيك بنكي</option>
              <option value="bank_withdrawal">سحب بنكي</option>
            </select>

            {/* حقل البحث */}
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="بحث في البيان أو الرقم..."
                className="ps-8 pe-3 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 w-44"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute start-2.5 top-2 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* جدول الحركات */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-100 dark:border-slate-800">
              <tr>
                <th className="px-5 py-3">رقم الوثيقة والتاريخ</th>
                <th className="px-5 py-3">نوع المعاملة</th>
                <th className="px-5 py-3">المبلغ المحول</th>
                <th className="px-5 py-3">البيان والملاحظات</th>
                <th className="px-5 py-3">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredDocs.map((doc: ErpDocument) => (
                <tr
                  key={doc.id}
                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <td className="px-5 py-3.5">
                    <span
                      className="font-mono font-bold text-slate-800 dark:text-slate-100 block text-[11px]"
                      dir="ltr"
                    >
                      {doc.date}
                    </span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                      {doc.id}
                    </span>
                  </td>
                  <td className="px-5 py-3.5">{getDocTypeBadge(doc.type)}</td>
                  <td className="px-5 py-3.5 font-black text-slate-800 dark:text-white font-mono text-sm">
                    {formatDZD(doc.amount)}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                    {String(doc.details || doc.reference || 'تحويل مالي')}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[11px] bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-100 dark:border-emerald-800/50">
                      {doc.status || 'مكتملة'}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredDocs.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-6 py-12 text-center text-slate-400 dark:text-slate-500 font-bold"
                  >
                    لا توجد تحويلات مالية مسجلة تطابق الفلاتر المحددة
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* النافذة المنبثقة الموحدة للتحويلات */}
      <TreasuryTransferModal
        isOpen={showTransferModal}
        onClose={() => setShowTransferModal(false)}
        cashBalance={cashBalance}
        safeBalance={safeBalance}
        bankBalance={bankBalance}
        onConfirmTransfer={handleConfirmTransfer}
      />
    </div>
  );
}
