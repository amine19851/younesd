import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import { Building2, Wallet, ArrowRightLeft, History, Building } from 'lucide-react';
import { formatDZD } from '../../shared/utils/format';
import type { LedgerEntry, ErpDocument } from '../../shared/types';

import { toCents, fromCents, addCents, subCents, isWholeDinars } from '../../core/financial/money';
import { uuid } from '../../lib/uuid';
import { notify } from '../../shared/notify';
import { enqueue } from '../../db/outbox';

export default function Treasury({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const ledger = useStore((state: AppState) => state.ledger);
  const documents = useStore((state: AppState) => state.documents);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);

  const [showDepositModal, setShowDepositModal] = useState(false);
  const [depositAmount, setDepositAmount] = useState('');
  const [depositType, setDepositType] = useState<'cash_deposit' | 'check_deposit'>('cash_deposit');
  const [depositNotes, setDepositNotes] = useState('');

  // Calculate balances using strict integer cents
  const { cashBalance, bankBalance } = useMemo(() => {
    let cashCents = 0;
    let bankCents = 0;
    ledger.forEach((entry: LedgerEntry) => {
      const acc = (entry.account || '').toLowerCase();
      const debitCents =
        typeof entry.debitCents === 'number' ? entry.debitCents : toCents(Number(entry.debit) || 0);
      const creditCents =
        typeof entry.creditCents === 'number'
          ? entry.creditCents
          : toCents(Number(entry.credit) || 0);

      if (acc === 'cash') {
        cashCents = addCents(cashCents, subCents(debitCents, creditCents));
      } else if (acc === 'bank') {
        bankCents = addCents(bankCents, subCents(debitCents, creditCents));
      }
    });
    return {
      cashBalance: fromCents(cashCents),
      bankBalance: fromCents(bankCents),
    };
  }, [ledger]);

  // Filter deposit documents
  const depositDocs = useMemo(() => {
    return documents
      .filter((d: ErpDocument) => d.type === 'cash_deposit' || d.type === 'check_deposit')
      .sort(
        (a: ErpDocument, b: ErpDocument) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
  }, [documents]);

  const handleDeposit = async () => {
    const amountNum = Number(depositAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      notify.warning('يرجى إدخال مبلغ صحيح');
      return;
    }
    const amountCents = toCents(amountNum);
    if (!isWholeDinars(amountCents)) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }
    const wholeAmount = fromCents(amountCents);
    if (depositType === 'cash_deposit' && wholeAmount > cashBalance) {
      if (!(await notify.confirm('المبلغ أكبر من الرصيد المتوفر في الصندوق. هل تريد المتابعة؟')))
        return;
    }

    const docId = `DEP-tmp_${uuid()}`;
    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

    const newDoc: ErpDocument = {
      id: docId,
      type: depositType,
      date: nowStr,
      amount: wholeAmount,
      amountCents,
      totalCents: amountCents,
      status: 'مكتملة',
      details:
        depositNotes || (depositType === 'cash_deposit' ? 'إيداع نقدي للبنك' : 'إيداع شيك للبنك'),
    };

    const newEntries: LedgerEntry[] = [
      {
        id: `TX-${docId}-1`,
        date: nowStr,
        account: 'bank',
        debit: wholeAmount,
        debitCents: amountCents,
        credit: 0,
        creditCents: 0,
        description: newDoc.details as string,
        documentRef: docId,
      },
      {
        id: `TX-${docId}-2`,
        date: nowStr,
        account: 'cash',
        debit: 0,
        debitCents: 0,
        credit: wholeAmount,
        creditCents: amountCents,
        description: newDoc.details as string,
        documentRef: docId,
      },
    ];

    await setDocuments([newDoc, ...documents]);
    await setLedger([...newEntries, ...ledger]);

    void enqueue({
      endpoint: '/api/documents/deposit',
      method: 'POST',
      payload: {
        newDoc,
        entries: newEntries,
        idempotencyKey: docId,
      },
      idempotencyKey: docId,
    });

    setShowDepositModal(false);
    setDepositAmount('');
    setDepositNotes('');
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-black text-slate-800">الخزينة والبنك</h2>
          <p className="text-sm text-slate-500">إدارة السيولة النقدية والإيداعات البنكية</p>
        </div>
        <button
          onClick={() => setShowDepositModal(true)}
          className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl font-bold shadow-sm hover:bg-indigo-700 transition-colors"
        >
          <ArrowRightLeft size={20} />
          <span>تحويل / إيداع</span>
        </button>
      </div>

      {/* Balances */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-6">
          <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <Wallet size={32} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">رصيد الصندوق (Cash)</p>
            <h3 className="text-3xl font-black text-slate-800 tracking-tight font-mono">
              {formatDZD(cashBalance)}
            </h3>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-6">
          <div className="w-16 h-16 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
            <Building2 size={32} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">الرصيد البنكي (Bank)</p>
            <h3 className="text-3xl font-black text-slate-800 tracking-tight font-mono">
              {formatDZD(bankBalance)}
            </h3>
          </div>
        </div>
      </div>

      {/* History */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100 flex items-center gap-3">
          <History className="text-slate-400" size={20} />
          <h3 className="font-bold text-slate-800">سجل الإيداعات</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50/50 text-slate-500 font-bold">
              <tr>
                <th className="px-6 py-4">التاريخ</th>
                <th className="px-6 py-4">النوع</th>
                <th className="px-6 py-4">المبلغ</th>
                <th className="px-6 py-4">ملاحظات</th>
                <th className="px-6 py-4">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {depositDocs.map((doc: ErpDocument) => (
                <tr key={doc.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-6 py-4 text-slate-600" dir="ltr">
                    {doc.date}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`px-3 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 w-max ${doc.type === 'cash_deposit' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}
                    >
                      {doc.type === 'cash_deposit' ? 'إيداع نقدي' : 'إيداع شيك'}
                    </span>
                  </td>
                  <td className="px-6 py-4 font-black text-slate-800 font-mono">
                    {formatDZD(doc.amount)}
                  </td>
                  <td className="px-6 py-4 text-slate-500">{doc.details as React.ReactNode}</td>
                  <td className="px-6 py-4">
                    <span className="text-emerald-600 font-bold text-xs">{doc.status}</span>
                  </td>
                </tr>
              ))}
              {depositDocs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-slate-400 font-medium">
                    لا توجد إيداعات مسجلة
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal */}
      {showDepositModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 shrink-0">
              <h3 className="font-bold text-slate-800">إيداع جديد</h3>
              <button
                onClick={() => setShowDepositModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                ×
              </button>
            </div>
            <div className="p-6 space-y-5 overflow-y-auto">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">نوع الإيداع</label>
                <div className="flex gap-3">
                  <button
                    onClick={() => setDepositType('cash_deposit')}
                    className={`flex-1 py-3 px-4 rounded-xl border-2 font-bold transition-all flex items-center justify-center gap-2 ${depositType === 'cash_deposit' ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-slate-100 text-slate-500 hover:bg-slate-50'}`}
                  >
                    <Wallet size={18} /> نقدي
                  </button>
                  <button
                    onClick={() => setDepositType('check_deposit')}
                    className={`flex-1 py-3 px-4 rounded-xl border-2 font-bold transition-all flex items-center justify-center gap-2 ${depositType === 'check_deposit' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-100 text-slate-500 hover:bg-slate-50'}`}
                  >
                    <Building size={18} /> شيك
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">المبلغ (د.ج)</label>
                <input
                  type="number"
                  value={depositAmount}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setDepositAmount(e.target.value)
                  }
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all font-mono text-lg"
                  placeholder="0"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  value={depositNotes}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setDepositNotes(e.target.value)
                  }
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all"
                  placeholder="مثال: إيداع مدخول الأسبوع"
                />
              </div>

              <button
                onClick={handleDeposit}
                className="w-full py-4 bg-indigo-600 text-white rounded-xl font-bold shadow-sm hover:bg-indigo-700 transition-colors flex items-center justify-center gap-2 mt-4"
              >
                تأكيد العملية
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
