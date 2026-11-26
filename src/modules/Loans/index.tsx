import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import {
  HandCoins,
  Plus,
  ArrowDownRight,
  ArrowUpRight,
  Search,
  History,
  X,
  Loader2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { Loan, LoanPayment } from '../../shared/types/treasury';
import { toCents } from '../../core/financial/money';
import { apiFetch } from '../../api/client';
import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { notify } from '../../shared/notify';
import { getAlgiersYMD } from '../Reports/utils/algiersDateRanges';

type PaymentSource = 'cash' | 'safe' | 'bank';
type StatusFilter = 'all' | 'active' | 'paid';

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

function todayYmd(): string {
  return getAlgiersYMD();
}

export default function Loans() {
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const isDateLocked = useStore((state: AppState) => state.isDateLocked);
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];

  const loans = useStore((state: AppState) => state.loans) as Loan[];
  const setLoans = useStore((state: AppState) => state.setLoans);

  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Loan Payments History Modal
  const [historyLoan, setHistoryLoan] = useState<Loan | null>(null);
  const [loanPaymentsHistory, setLoanPaymentsHistory] = useState<LoanPayment[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [issueForm, setIssueForm] = useState({
    employeeName: '',
    issueDate: todayYmd(),
    amount: '',
    notes: '',
    paymentSource: 'cash' as PaymentSource,
  });

  const [payForm, setPayForm] = useState({
    date: todayYmd(),
    amount: '',
    notes: '',
    paymentSource: 'cash' as PaymentSource,
  });

  const { totalIssued, totalPaid, totalOutstanding, activeCount } = useMemo(() => {
    return loans.reduce(
      (
        acc: {
          totalIssued: number;
          totalPaid: number;
          totalOutstanding: number;
          activeCount: number;
        },
        loan: Loan
      ) => ({
        totalIssued: acc.totalIssued + loan.totalAmount,
        totalPaid: acc.totalPaid + loan.paidAmount,
        totalOutstanding: acc.totalOutstanding + Math.max(0, loan.totalAmount - loan.paidAmount),
        activeCount: acc.activeCount + (loan.status === 'active' ? 1 : 0),
      }),
      { totalIssued: 0, totalPaid: 0, totalOutstanding: 0, activeCount: 0 }
    );
  }, [loans]);

  const filteredLoans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return loans.filter((loan: Loan) => {
      if (statusFilter !== 'all' && loan.status !== statusFilter) return false;
      if (q) {
        const nameMatch = (loan.employeeName || '').toLowerCase().includes(q);
        const notesMatch = (loan.notes || '').toLowerCase().includes(q);
        const dateMatch = (loan.issueDate || '').toLowerCase().includes(q);
        if (!nameMatch && !notesMatch && !dateMatch) return false;
      }
      return true;
    });
  }, [loans, searchQuery, statusFilter]);

  const handleOpenHistory = async (loan: Loan) => {
    setHistoryLoan(loan);
    setLoanPaymentsHistory([]);
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{ success?: boolean; payments?: LoanPayment[] }>(
        `/api/loans/${encodeURIComponent(loan.id)}/payments`
      );
      if (res && Array.isArray(res.payments)) {
        setLoanPaymentsHistory(res.payments);
        return;
      }
    } catch {
      // Offline / local fallback: reconstruct from local loan_payment documents
    } finally {
      setLoadingHistory(false);
    }

    const fallbackPayments: LoanPayment[] = documents
      .filter(doc => {
        if (doc.type !== 'loan_payment') return false;
        const meta = doc.metadata as Record<string, unknown> | undefined;
        if (meta && meta.loanId === loan.id) return true;
        return String(doc.reference || '').includes(loan.employeeName);
      })
      .map(doc => ({
        id: doc.id,
        loan_id: loan.id,
        date: doc.date,
        amount: doc.amount,
        amountCents: doc.amountCents ?? toCents(doc.amount),
        notes: String(doc.reference || ''),
      }));
    setLoanPaymentsHistory(fallbackPayments);
  };

  const handleIssueLoan = async () => {
    if (isSubmitting) return;
    const trimmedEmployee = issueForm.employeeName.trim();
    const amountNum = Number(issueForm.amount);
    if (!trimmedEmployee || !Number.isFinite(amountNum) || amountNum <= 0) return;
    if (!Number.isInteger(amountNum)) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }

    if (isDateLocked(issueForm.issueDate)) {
      notify.warning('لا يمكن منح سلفة في تاريخ مقفل محاسبياً.');
      return;
    }

    setIsSubmitting(true);
    try {
      const source = issueForm.paymentSource;
      const creditAccount = PAYMENT_SOURCE_ACCOUNTS[source];
      const amountCents = toCents(amountNum);
      const trimmedNotes = issueForm.notes.trim();

      const docId = `LNI-tmp_${uuid()}`;
      const newDoc: ErpDocument = {
        id: docId,
        type: 'loan_issue',
        date: issueForm.issueDate,
        amount: amountNum,
        amountCents,
        totalCents: amountCents,
        status: 'posted',
        reference: `منح سلفة للموظف: ${trimmedEmployee}`,
      };

      await setDocuments((prev: ErpDocument[]) => [...prev, newDoc]);

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: issueForm.issueDate,
          account: 'loans_receivable',
          debit: amountNum,
          debitCents: amountCents,
          credit: 0,
          creditCents: 0,
          description: `سلفة للموظف: ${trimmedEmployee}${trimmedNotes ? ` - ${trimmedNotes}` : ''}`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: issueForm.issueDate,
          account: creditAccount,
          debit: 0,
          debitCents: 0,
          credit: amountNum,
          creditCents: amountCents,
          description: `خروج نقدية لسلفة: ${trimmedEmployee} من ${PAYMENT_SOURCE_LABELS[source]}`,
          documentRef: docId,
        },
      ];

      await setLedger((prev: LedgerEntry[]) => [...prev, ...newLedgerEntries]);

      const newLoan: Loan = {
        id: docId,
        employeeName: trimmedEmployee,
        issueDate: issueForm.issueDate,
        totalAmount: amountNum,
        totalAmountCents: amountCents,
        paidAmount: 0,
        paidAmountCents: 0,
        status: 'active',
        notes: trimmedNotes,
      };

      await setLoans((prev: Loan[]) => [...prev, newLoan]);

      await enqueue({
        endpoint: '/api/loans',
        method: 'POST',
        idempotencyKey: docId,
        payload: {
          ...newLoan,
          totalAmount: amountNum,
          paidAmount: 0,
          paymentSource: source,
          idempotencyKey: docId,
          newDoc,
          entries: newLedgerEntries,
        },
      });

      setIsIssueModalOpen(false);
      setIssueForm({
        employeeName: '',
        issueDate: todayYmd(),
        amount: '',
        notes: '',
        paymentSource: 'cash',
      });
      notify.success(
        source === 'cash'
          ? 'تم صرف السلفة وخصم المبلغ من الصندوق بنجاح.'
          : `تم صرف السلفة وخصم المبلغ من ${PAYMENT_SOURCE_LABELS[source]} بنجاح.`
      );
    } catch {
      notify.error('تعذر حفظ عملية صرف السلفة. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePayLoan = async () => {
    if (isSubmitting) return;
    if (!selectedLoan) return;
    const amountNum = Number(payForm.amount);
    const remaining = Math.max(0, selectedLoan.totalAmount - selectedLoan.paidAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > remaining) {
      notify.warning('المبلغ غير صحيح أو يتجاوز الرصيد المتبقي.');
      return;
    }
    if (!Number.isInteger(amountNum)) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }

    if (isDateLocked(payForm.date)) {
      notify.warning('لا يمكن تسجيل سداد سلفة في تاريخ مقفل محاسبياً.');
      return;
    }

    setIsSubmitting(true);
    try {
      const source = payForm.paymentSource;
      const debitAccount = PAYMENT_SOURCE_ACCOUNTS[source];
      const amountCents = toCents(amountNum);
      const trimmedNotes = payForm.notes.trim();

      const docId = `LNP-tmp_${uuid()}`;
      const newDoc: ErpDocument = {
        id: docId,
        type: 'loan_payment',
        date: payForm.date,
        amount: amountNum,
        amountCents,
        totalCents: amountCents,
        status: 'posted',
        reference: `استرداد سلفة من الموظف: ${selectedLoan.employeeName}`,
      };

      await setDocuments((prev: ErpDocument[]) => [...prev, newDoc]);

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: payForm.date,
          account: debitAccount,
          debit: amountNum,
          debitCents: amountCents,
          credit: 0,
          creditCents: 0,
          description: `دخول نقدية سداد سلفة: ${selectedLoan.employeeName} إلى ${PAYMENT_SOURCE_LABELS[source]}${trimmedNotes ? ` - ${trimmedNotes}` : ''}`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: payForm.date,
          account: 'loans_receivable',
          debit: 0,
          debitCents: 0,
          credit: amountNum,
          creditCents: amountCents,
          description: `سداد جزء من سلفة الموظف: ${selectedLoan.employeeName}`,
          documentRef: docId,
        },
      ];

      await setLedger((prev: LedgerEntry[]) => [...prev, ...newLedgerEntries]);

      await setLoans((prev: Loan[]) =>
        prev.map((loan: Loan) => {
          if (loan.id === selectedLoan.id) {
            const newPaid = loan.paidAmount + amountNum;
            const newPaidCents = toCents(newPaid);
            return {
              ...loan,
              paidAmount: newPaid,
              paidAmountCents: newPaidCents,
              status: (newPaid >= loan.totalAmount ? 'paid' : 'active') as 'active' | 'paid',
            };
          }
          return loan;
        })
      );

      await enqueue({
        endpoint: `/api/loans/${selectedLoan.id}/payment`,
        method: 'POST',
        idempotencyKey: docId,
        payload: {
          payment: {
            id: docId,
            date: payForm.date,
            amount: amountNum,
            notes: trimmedNotes,
          },
          paymentSource: source,
          idempotencyKey: docId,
          newDoc,
          entries: newLedgerEntries,
        },
      });

      setIsPayModalOpen(false);
      setSelectedLoan(null);
      setPayForm({
        date: todayYmd(),
        amount: '',
        notes: '',
        paymentSource: 'cash',
      });
      notify.success(
        source === 'cash'
          ? 'تم تسجيل السداد وإضافة المبلغ للصندوق بنجاح.'
          : `تم تسجيل السداد وإضافة المبلغ إلى ${PAYMENT_SOURCE_LABELS[source]} بنجاح.`
      );
    } catch {
      notify.error('تعذر تسجيل دفعة السداد. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800 dark:text-slate-100">
            <HandCoins className="text-amber-500 w-8 h-8" /> السلف والقروض
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            إدارة السلف المقدمة للموظفين ومتابعة استردادها ({activeCount} سلفة قيد السداد)
          </p>
        </div>
        <div>
          <button
            onClick={() => setIsIssueModalOpen(true)}
            className="bg-amber-500 hover:bg-amber-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> صرف سلفة جديدة
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-amber-50 dark:bg-amber-950/50 text-amber-500 rounded-xl flex items-center justify-center shrink-0">
            <ArrowUpRight size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
              إجمالي السلف المنصرفة
            </p>
            <h3 className="text-2xl font-black text-slate-800 dark:text-slate-100 font-mono tabular-nums">
              {formatDZD(totalIssued)}
            </h3>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-500 rounded-xl flex items-center justify-center shrink-0">
            <ArrowDownRight size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">السلف المستردة</p>
            <h3 className="text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
              {formatDZD(totalPaid)}
            </h3>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-50 dark:bg-rose-950/50 text-rose-500 rounded-xl flex items-center justify-center shrink-0">
            <HandCoins size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
              الرصيد المتبقي (الذمم)
            </p>
            <h3 className="text-2xl font-black text-rose-600 dark:text-rose-400 font-mono tabular-nums">
              {formatDZD(totalOutstanding)}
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
            placeholder="ابحث باسم الموظف أو الملاحظات أو التاريخ..."
            className="w-full pr-10 pl-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-amber-500 outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'active', label: 'غير مسددة' },
              { id: 'paid', label: 'مكتمل السداد' },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                statusFilter === tab.id
                  ? 'bg-amber-500 text-white shadow-sm'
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
                <th className="p-4 font-bold">الموظف / المستفيد</th>
                <th className="p-4 font-bold">تاريخ الصرف</th>
                <th className="p-4 font-bold">المبلغ الكلي</th>
                <th className="p-4 font-bold">المسدد</th>
                <th className="p-4 font-bold">المتبقي</th>
                <th className="p-4 font-bold">نسبة السداد</th>
                <th className="p-4 font-bold">الحالة</th>
                <th className="p-4 font-bold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLoans.map((loan: Loan) => {
                const remaining = Math.max(0, loan.totalAmount - loan.paidAmount);
                const pct =
                  loan.totalAmount > 0
                    ? Math.min(100, Math.round((loan.paidAmount / loan.totalAmount) * 100))
                    : 0;
                return (
                  <tr
                    key={loan.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="p-4">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {loan.employeeName}
                      </div>
                      {loan.notes && (
                        <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5 line-clamp-1">
                          {loan.notes}
                        </p>
                      )}
                    </td>
                    <td
                      className="p-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums"
                      dir="ltr"
                    >
                      {loan.issueDate}
                    </td>
                    <td className="p-4 font-black text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                      {formatDZD(loan.totalAmount)}
                    </td>
                    <td className="p-4 font-bold text-emerald-500 dark:text-emerald-400 font-mono tabular-nums">
                      {formatDZD(loan.paidAmount)}
                    </td>
                    <td className="p-4 font-black text-rose-500 dark:text-rose-400 font-mono tabular-nums">
                      {formatDZD(remaining)}
                    </td>
                    <td className="p-4 w-32">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              pct >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">
                          {pct}%
                        </span>
                      </div>
                    </td>
                    <td className="p-4">
                      {loan.status === 'active' ? (
                        <span className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-lg text-xs font-bold">
                          غير مسددة
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-lg text-xs font-bold">
                          مكتمل السداد
                        </span>
                      )}
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-2">
                        {loan.status === 'active' && (
                          <button
                            onClick={() => {
                              setSelectedLoan(loan);
                              setPayForm(prev => ({
                                ...prev,
                                date: todayYmd(),
                                amount: String(remaining),
                              }));
                              setIsPayModalOpen(true);
                            }}
                            className="bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                          >
                            تسجيل سداد
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleOpenHistory(loan)}
                          title="سجل الدفعات"
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors"
                        >
                          <History className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredLoans.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="p-8 text-center text-slate-400 dark:text-slate-500 font-bold"
                  >
                    {loans.length === 0
                      ? 'لا توجد سلفيات مسجلة'
                      : 'لا توجد نتائج مطابقة لمعايير البحث'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ISSUE LOAN MODAL */}
      <AnimatePresence>
        {isIssueModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">صرف سلفة للموظفين</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold mb-1">اسم الموظف *</label>
                  <input
                    type="text"
                    value={issueForm.employeeName}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setIssueForm({ ...issueForm, employeeName: e.target.value })
                    }
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-amber-500 transition-all outline-none"
                    placeholder="مثال: أحمد محمد"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">المبلغ (د.ج) *</label>
                  <input
                    type="number"
                    value={issueForm.amount}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setIssueForm({ ...issueForm, amount: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-lg font-bold outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ الصرف *</label>
                  <input
                    type="date"
                    value={issueForm.issueDate}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setIssueForm({ ...issueForm, issueDate: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">ملاحظات</label>
                  <input
                    type="text"
                    value={issueForm.notes}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setIssueForm({ ...issueForm, notes: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">مصدر الصرف *</label>
                  <select
                    value={issueForm.paymentSource}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setIssueForm({
                        ...issueForm,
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
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => void handleIssueLoan()}
                  disabled={isSubmitting || !issueForm.employeeName.trim() || !issueForm.amount}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد صرف السلفة
                </button>
                <button
                  onClick={() => setIsIssueModalOpen(false)}
                  className="px-6 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* PAY LOAN MODAL */}
      <AnimatePresence>
        {isPayModalOpen && selectedLoan && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">استرداد سلفة</h3>
              <div className="mb-4 p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700">
                <p className="text-sm text-slate-500 dark:text-slate-400 font-bold">
                  الموظف:{' '}
                  <span className="text-slate-800 dark:text-slate-100">
                    {selectedLoan.employeeName}
                  </span>
                </p>
                <p className="text-sm text-slate-500 dark:text-slate-400 font-bold">
                  الرصيد المتبقي:{' '}
                  <span className="text-rose-600 dark:text-rose-400">
                    {formatDZD(Math.max(0, selectedLoan.totalAmount - selectedLoan.paidAmount))}
                  </span>
                </p>
              </div>
              <div className="space-y-4">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-sm font-bold">المبلغ المسدد (د.ج) *</label>
                    <div className="flex gap-1.5">
                      {[
                        { label: 'نصف المتبقي', ratio: 0.5 },
                        { label: 'كامل المتبقي', ratio: 1 },
                      ].map(preset => {
                        const rem = Math.max(0, selectedLoan.totalAmount - selectedLoan.paidAmount);
                        const val = Math.floor(rem * preset.ratio);
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              val > 0 && setPayForm(prev => ({ ...prev, amount: String(val) }))
                            }
                            className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <input
                    type="number"
                    value={payForm.amount}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPayForm({ ...payForm, amount: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-lg font-bold text-emerald-600 dark:text-emerald-400 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ السداد *</label>
                  <input
                    type="date"
                    value={payForm.date}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPayForm({ ...payForm, date: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">ملاحظات السداد</label>
                  <input
                    type="text"
                    value={payForm.notes}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPayForm({ ...payForm, notes: e.target.value })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">وجهة الاسترداد *</label>
                  <select
                    value={payForm.paymentSource}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setPayForm({
                        ...payForm,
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
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => void handlePayLoan()}
                  disabled={isSubmitting || !payForm.amount}
                  className="flex-1 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  {payForm.paymentSource === 'cash'
                    ? 'تأكيد دخول المبلغ للصندوق'
                    : `تأكيد دخول المبلغ إلى ${PAYMENT_SOURCE_LABELS[payForm.paymentSource]}`}
                </button>
                <button
                  onClick={() => {
                    setIsPayModalOpen(false);
                    setSelectedLoan(null);
                  }}
                  className="px-6 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* LOAN PAYMENTS HISTORY MODAL */}
      <AnimatePresence>
        {historyLoan && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 rounded-3xl p-6 shadow-2xl max-w-lg w-full max-h-[85vh] flex flex-col border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <div className="flex items-center justify-between mb-4 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-lg font-black">سجل دفعات السلفة</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    الموظف: {historyLoan.employeeName} — الإجمالي:{' '}
                    {formatDZD(historyLoan.totalAmount)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryLoan(null)}
                  className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2">
                {loadingHistory ? (
                  <div className="py-10 flex items-center justify-center text-slate-500 gap-2">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span className="text-sm font-bold">جاري تحميل الدفعات...</span>
                  </div>
                ) : loanPaymentsHistory.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 dark:text-slate-500 text-sm font-bold">
                    لا توجد دفعات استرداد مسجلة لهذه السلفة بعد
                  </div>
                ) : (
                  loanPaymentsHistory.map(p => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-700"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-800 dark:text-slate-100 font-mono">
                          {p.date}
                        </p>
                        {p.notes && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {p.notes}
                          </p>
                        )}
                      </div>
                      <span className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400">
                        +{formatDZD(p.amountCents != null ? p.amountCents / 100 : p.amount)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
