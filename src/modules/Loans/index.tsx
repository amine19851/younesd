import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import { HandCoins, Plus, ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { Loan } from '../../shared/types/treasury';

import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { notify } from '../../shared/notify';

type PaymentSource = 'cash' | 'safe' | 'bank';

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

export default function Loans() {
  const ledger = useStore((state: AppState) => state.ledger) as LedgerEntry[];
  const setLedger = useStore((state: AppState) => state.setLedger);
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const isDateLocked = useStore((state: AppState) => state.isDateLocked);

  const loans = useStore((state: AppState) => state.loans) as Loan[];
  const setLoans = useStore((state: AppState) => state.setLoans);

  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [issueForm, setIssueForm] = useState({
    employeeName: '',
    issueDate: new Date().toISOString().split('T')[0] as string,
    amount: '',
    notes: '',
    paymentSource: 'cash' as PaymentSource,
  });

  const [payForm, setPayForm] = useState({
    date: new Date().toISOString().split('T')[0] as string,
    amount: '',
    notes: '',
    paymentSource: 'cash' as PaymentSource,
  });

  const { totalIssued, totalPaid, totalOutstanding } = useMemo(() => {
    return loans.reduce(
      (acc: { totalIssued: number; totalPaid: number; totalOutstanding: number }, loan: Loan) => ({
        totalIssued: acc.totalIssued + loan.totalAmount,
        totalPaid: acc.totalPaid + loan.paidAmount,
        totalOutstanding: acc.totalOutstanding + (loan.totalAmount - loan.paidAmount),
      }),
      { totalIssued: 0, totalPaid: 0, totalOutstanding: 0 }
    );
  }, [loans]);

  const handleIssueLoan = () => {
    if (isSubmitting) return;
    const amountNum = Number(issueForm.amount);
    if (!issueForm.employeeName || amountNum <= 0) return;
    if (!Number.isInteger(amountNum)) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }

    if (isDateLocked(issueForm.issueDate)) {
      notify.warning('لا يمكن منح سلفة في تاريخ مقفل محاسبياً.');
      return;
    }

    setIsSubmitting(true);
    const source = issueForm.paymentSource;
    const creditAccount = PAYMENT_SOURCE_ACCOUNTS[source];

    const docId = `LNI-tmp_${uuid()}`;
    const newDoc: ErpDocument = {
      id: docId,
      type: 'loan_issue',
      date: issueForm.issueDate,
      amount: amountNum,
      status: 'posted',
      reference: `منح سلفة للموظف: ${issueForm.employeeName}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: LedgerEntry[] = [
      {
        id: `tmp_${uuid()}`,
        date: issueForm.issueDate,
        account: 'loans_receivable',
        debit: amountNum,
        credit: 0,
        description: `سلفة للموظف: ${issueForm.employeeName} - ${issueForm.notes}`,
        documentRef: docId,
      },
      {
        id: `tmp_${uuid()}`,
        date: issueForm.issueDate,
        account: creditAccount,
        debit: 0,
        credit: amountNum,
        description: `خروج نقدية لسلفة: ${issueForm.employeeName} من ${PAYMENT_SOURCE_LABELS[source]}`,
        documentRef: docId,
      },
    ];

    setLedger([...ledger, ...newLedgerEntries]);

    const newLoan: Loan = {
      id: docId,
      employeeName: issueForm.employeeName,
      issueDate: issueForm.issueDate,
      totalAmount: amountNum,
      paidAmount: 0,
      status: 'active',
      notes: issueForm.notes,
    };

    setLoans([...loans, newLoan]);

    enqueue({
      endpoint: '/api/loans',
      method: 'POST',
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

    setIsSubmitting(false);
    setIsIssueModalOpen(false);
    setIssueForm({
      employeeName: '',
      issueDate: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
      amount: '',
      notes: '',
      paymentSource: 'cash',
    });
    notify.success('تم صرف السلفة وخصم المبلغ من الصندوق بنجاح.');
  };

  const handlePayLoan = () => {
    if (isSubmitting) return;
    if (!selectedLoan) return;
    const amountNum = Number(payForm.amount);
    if (amountNum <= 0 || amountNum > selectedLoan.totalAmount - selectedLoan.paidAmount) {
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
    const source = payForm.paymentSource;
    const debitAccount = PAYMENT_SOURCE_ACCOUNTS[source];

    const docId = `LNP-tmp_${uuid()}`;
    const newDoc: ErpDocument = {
      id: docId,
      type: 'loan_payment',
      date: payForm.date,
      amount: amountNum,
      status: 'posted',
      reference: `استرداد سلفة من الموظف: ${selectedLoan.employeeName}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: LedgerEntry[] = [
      {
        id: `tmp_${uuid()}`,
        date: payForm.date,
        account: debitAccount,
        debit: amountNum,
        credit: 0,
        description: `دخول نقدية سداد سلفة: ${selectedLoan.employeeName} إلى ${PAYMENT_SOURCE_LABELS[source]} - ${payForm.notes}`,
        documentRef: docId,
      },
      {
        id: `tmp_${uuid()}`,
        date: payForm.date,
        account: 'loans_receivable',
        debit: 0,
        credit: amountNum,
        description: `سداد جزء من سلفة الموظف: ${selectedLoan.employeeName}`,
        documentRef: docId,
      },
    ];

    setLedger([...ledger, ...newLedgerEntries]);

    const updatedLoans = loans.map((loan: Loan) => {
      if (loan.id === selectedLoan.id) {
        const newPaid = loan.paidAmount + amountNum;
        return {
          ...loan,
          paidAmount: newPaid,
          status: (newPaid >= loan.totalAmount ? 'paid' : 'active') as 'active' | 'paid',
        };
      }
      return loan;
    });

    setLoans(updatedLoans);

    enqueue({
      endpoint: `/api/loans/${selectedLoan.id}/payment`,
      method: 'POST',
      payload: {
        payment: {
          id: docId,
          date: payForm.date,
          amount: amountNum,
          notes: payForm.notes,
        },
        paymentSource: source,
        idempotencyKey: docId,
        newDoc,
        entries: newLedgerEntries,
      },
    });

    setIsSubmitting(false);
    setIsPayModalOpen(false);
    setSelectedLoan(null);
    setPayForm({
      date: new Date().toISOString().split('T')[0] as string,
      amount: '',
      notes: '',
      paymentSource: 'cash',
    });
    notify.success('تم تسجيل السداد وإضافة المبلغ للصندوق بنجاح.');
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800">
            <HandCoins className="text-amber-500 w-8 h-8" /> السلف والقروض
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            إدارة السلف المقدمة للموظفين ومتابعة استردادها
          </p>
        </div>
        <div>
          <button
            onClick={() => setIsIssueModalOpen(true)}
            className="bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> صرف سلفة جديدة
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-amber-50 text-amber-500 rounded-xl flex items-center justify-center shrink-0">
            <ArrowUpRight size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">إجمالي السلف المنصرفة</p>
            <h3 className="text-2xl font-black text-slate-800 font-mono tabular-nums">
              {formatDZD(totalIssued)}
            </h3>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 text-emerald-500 rounded-xl flex items-center justify-center shrink-0">
            <ArrowDownRight size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">السلف المستردة</p>
            <h3 className="text-2xl font-black text-emerald-600 font-mono tabular-nums">
              {formatDZD(totalPaid)}
            </h3>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-50 text-rose-500 rounded-xl flex items-center justify-center shrink-0">
            <HandCoins size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">الرصيد المتبقي (الذمم)</p>
            <h3 className="text-2xl font-black text-rose-600 font-mono tabular-nums">
              {formatDZD(totalOutstanding)}
            </h3>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="p-4 font-bold">الموظف / المستفيد</th>
                <th className="p-4 font-bold">تاريخ الصرف</th>
                <th className="p-4 font-bold">المبلغ الكلي</th>
                <th className="p-4 font-bold">المسدد</th>
                <th className="p-4 font-bold">المتبقي</th>
                <th className="p-4 font-bold">الحالة</th>
                <th className="p-4 font-bold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loans.map((loan: Loan) => {
                const remaining = loan.totalAmount - loan.paidAmount;
                return (
                  <tr key={loan.id} className="hover:bg-slate-50">
                    <td className="p-4 font-bold text-slate-800">{loan.employeeName}</td>
                    <td className="p-4 text-slate-600 font-mono tabular-nums" dir="ltr">
                      {loan.issueDate}
                    </td>
                    <td className="p-4 font-black text-slate-700 font-mono tabular-nums">
                      {formatDZD(loan.totalAmount)}
                    </td>
                    <td className="p-4 font-bold text-emerald-500 font-mono tabular-nums">
                      {formatDZD(loan.paidAmount)}
                    </td>
                    <td className="p-4 font-black text-rose-500 font-mono tabular-nums">
                      {formatDZD(remaining)}
                    </td>
                    <td className="p-4">
                      {loan.status === 'active' ? (
                        <span className="px-2 py-1 bg-rose-50 text-rose-600 rounded text-xs font-bold">
                          غير مسددة
                        </span>
                      ) : (
                        <span className="px-2 py-1 bg-emerald-50 text-emerald-600 rounded text-xs font-bold">
                          مكتمل السداد
                        </span>
                      )}
                    </td>
                    <td className="p-4">
                      {loan.status === 'active' && (
                        <button
                          onClick={() => {
                            setSelectedLoan(loan);
                            setPayForm(
                              (prev: {
                                date: string;
                                amount: string;
                                notes: string;
                                paymentSource: PaymentSource;
                              }) => ({
                                ...prev,
                                amount: String(remaining),
                              })
                            );
                            setIsPayModalOpen(true);
                          }}
                          className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                        >
                          تسجيل سداد
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {loans.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                    لا توجد سلفيات مسجلة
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
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto"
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
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500 transition-all"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">مصدر الصرف *</label>
                  <select
                    value={issueForm.paymentSource}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setIssueForm({ ...issueForm, paymentSource: e.target.value as PaymentSource })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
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
                  onClick={handleIssueLoan}
                  disabled={isSubmitting || !issueForm.employeeName || !issueForm.amount}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد صرف السلفة
                </button>
                <button
                  onClick={() => setIsIssueModalOpen(false)}
                  className="px-6 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors"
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
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">استرداد سلفة</h3>
              <div className="mb-4 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <p className="text-sm text-slate-500 font-bold">
                  الموظف: <span className="text-slate-800">{selectedLoan.employeeName}</span>
                </p>
                <p className="text-sm text-slate-500 font-bold">
                  الرصيد المتبقي:{' '}
                  <span className="text-rose-600">
                    {formatDZD(selectedLoan.totalAmount - selectedLoan.paidAmount)}
                  </span>
                </p>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold mb-1">المبلغ المسدد (د.ج) *</label>
                  <input
                    type="number"
                    value={payForm.amount}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPayForm({ ...payForm, amount: e.target.value })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold text-emerald-600"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">وجهة الاسترداد *</label>
                  <select
                    value={payForm.paymentSource}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setPayForm({ ...payForm, paymentSource: e.target.value as PaymentSource })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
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
                  onClick={handlePayLoan}
                  disabled={isSubmitting || !payForm.amount}
                  className="flex-1 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد دخول المبلغ للصندوق
                </button>
                <button
                  onClick={() => {
                    setIsPayModalOpen(false);
                    setSelectedLoan(null);
                  }}
                  className="px-6 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors"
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
