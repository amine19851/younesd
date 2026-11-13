import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import { Receipt, Plus, Settings2, Trash2, Tag, Wallet } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { Expense, ExpenseTemplate } from '../../shared/types/treasury';

import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { notify } from '../../shared/notify';

export default function Expenses() {
  const ledger = useStore((state: AppState) => state.ledger) as LedgerEntry[];
  const setLedger = useStore((state: AppState) => state.setLedger);
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const isDateLocked = useStore((state: AppState) => state.isDateLocked);

  const templates = useStore((state: AppState) => state.expenseTemplates) as ExpenseTemplate[];
  const setExpenseTemplates = useStore((state: AppState) => state.setExpenseTemplates);
  const expensesList = useStore((state: AppState) => state.expenses) as Expense[];
  const setExpenses = useStore((state: AppState) => state.setExpenses);

  const [activeTab, setActiveTab] = useState<'list' | 'templates'>('list');
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);

  const [selectedTemplate, setSelectedTemplate] = useState<ExpenseTemplate | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    notes: '',
    date: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
  });

  const [templateForm, setTemplateForm] = useState<Partial<ExpenseTemplate>>({
    name: '',
    amount: 0,
    category: '',
    frequency: 'adhoc',
    isFixed: false,
  });

  const totalExpenses = useMemo(() => {
    return expensesList.reduce((sum: number, d: Expense) => sum + d.amount, 0);
  }, [expensesList]);

  const handleRecordExpense = () => {
    const trimmedNotes = expenseForm.notes.trim();
    if (!expenseForm.amount || (!selectedTemplate && !trimmedNotes)) return;
    const amountNum = Number(expenseForm.amount);
    if (!Number.isInteger(amountNum)) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }
    if (amountNum <= 0) {
      notify.warning('المبلغ يجب أن يكون أكبر من الصفر');
      return;
    }

    if (isDateLocked(expenseForm.date)) {
      notify.warning('لا يمكن تسجيل مصروف في تاريخ مقفل محاسبياً.');
      return;
    }

    const expenseCategory = selectedTemplate?.category || 'مصروف عام';
    const expenseReference = selectedTemplate
      ? `${selectedTemplate.name} - ${expenseForm.notes}`
      : trimmedNotes;

    const docId = `EXP-tmp_${uuid()}`;
    const newDoc: ErpDocument = {
      id: docId,
      type: 'expense',
      date: expenseForm.date,
      amount: amountNum,
      status: 'posted',
      reference: expenseReference,
      details: {
        category: expenseCategory,
      },
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: LedgerEntry[] = [
      {
        id: `tmp_${uuid()}`,
        date: expenseForm.date,
        account: 'expense',
        debit: amountNum,
        credit: 0,
        description: `مصروف: ${expenseReference}`,
        documentRef: docId,
      },
      {
        id: `tmp_${uuid()}`,
        date: expenseForm.date,
        account: 'cash',
        debit: 0,
        credit: amountNum,
        description: `سداد مصروف: ${expenseReference}`,
        documentRef: docId,
      },
    ];

    setLedger([...ledger, ...newLedgerEntries]);

    const newExpense: Expense = {
      id: docId,
      date: expenseForm.date,
      amount: amountNum,
      category: expenseCategory,
      reference: expenseReference,
      notes: expenseForm.notes,
    };

    setExpenses([newExpense, ...expensesList]);

    enqueue({
      endpoint: '/api/expenses',
      method: 'POST',
      payload: {
        ...newExpense,
        amount: amountNum,
        idempotencyKey: docId,
        newDoc,
        entries: newLedgerEntries,
      },
    });

    setIsRecordModalOpen(false);
    setSelectedTemplate(null);
    setExpenseForm({
      amount: '',
      notes: '',
      date: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
    });
    notify.success('تم تسجيل المصروف بنجاح وخصم المبلغ من الصندوق.');
  };

  const handleSaveTemplate = () => {
    if (!templateForm.name || !templateForm.category) return;
    if (!Number.isInteger(Number(templateForm.amount))) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }

    const newTemplate: ExpenseTemplate = {
      id: `tmp_${uuid()}`,
      name: templateForm.name,
      amount: Number(templateForm.amount) || 0,
      category: templateForm.category,
      frequency: templateForm.frequency as ExpenseTemplate['frequency'],
      isFixed: templateForm.isFixed || false,
    };

    setExpenseTemplates([...templates, newTemplate]);

    enqueue({
      endpoint: '/api/expense-templates',
      method: 'POST',
      payload: { ...newTemplate, amount: templateForm.amount || 0, idempotencyKey: newTemplate.id },
    });

    setIsTemplateModalOpen(false);
    setTemplateForm({ name: '', amount: 0, category: '', frequency: 'adhoc', isFixed: false });
  };

  const handleDeleteTemplate = async (id: string) => {
    if (await notify.confirm('هل أنت متأكد من حذف هذا القالب؟')) {
      setExpenseTemplates(templates.filter((t: ExpenseTemplate) => t.id !== id));
      enqueue({
        endpoint: `/api/expense-templates/${id}`,
        method: 'DELETE',
        payload: { idempotencyKey: `DEL-TPL-${id}` },
      });
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800">
            <Receipt className="text-rose-500 w-8 h-8" /> إدارة المصاريف والقوالب
          </h2>
          <p className="text-slate-500 text-sm mt-1">تتبع مصاريفك التشغيلية وأتمتة المتكرر منها</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              setSelectedTemplate(null);
              setExpenseForm(prev => ({ ...prev, amount: '', notes: '' }));
              setIsRecordModalOpen(true);
            }}
            className="bg-rose-500 hover:bg-rose-600 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm"
          >
            <Plus className="w-4 h-4" /> تسجيل مصروف جديد
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-rose-50 text-rose-500 rounded-2xl flex items-center justify-center shrink-0">
            <Wallet size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">إجمالي المصاريف</p>
            <h3 className="text-2xl font-black text-slate-800">{formatDZD(totalExpenses)}</h3>
          </div>
        </div>

        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4 md:col-span-2">
          <div className="flex gap-2 p-1 bg-slate-100 rounded-xl">
            <button
              onClick={() => setActiveTab('list')}
              className={`px-6 py-3 rounded-lg font-bold text-sm transition-all ${activeTab === 'list' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              سجل المصاريف
            </button>
            <button
              onClick={() => setActiveTab('templates')}
              className={`px-6 py-3 rounded-lg font-bold text-sm transition-all ${activeTab === 'templates' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              قوالب المصاريف
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'list' && (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="p-4 font-bold">التاريخ</th>
                  <th className="p-4 font-bold">التصنيف</th>
                  <th className="p-4 font-bold">البيان</th>
                  <th className="p-4 font-bold">المبلغ (د.ج)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expensesList.map((exp: Expense) => (
                  <tr key={exp.id} className="hover:bg-slate-50">
                    <td className="p-4 text-slate-600 font-mono" dir="ltr">
                      {exp.date}
                    </td>
                    <td className="p-4">
                      <span className="px-3 py-1 bg-rose-50 text-rose-600 rounded-md font-bold text-xs">
                        {exp.category || 'عام'}
                      </span>
                    </td>
                    <td className="p-4 font-medium text-slate-800">{exp.reference}</td>
                    <td className="p-4 font-black text-rose-600">{formatDZD(exp.amount)}</td>
                  </tr>
                ))}
                {expensesList.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-slate-400 font-bold">
                      لا توجد مصاريف مسجلة
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'templates' && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              onClick={() => setIsTemplateModalOpen(true)}
              className="bg-indigo-50 text-indigo-600 hover:bg-indigo-100 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2"
            >
              <Settings2 className="w-4 h-4" /> إضافة قالب جديد
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {templates.map((tpl: ExpenseTemplate) => (
              <div
                key={tpl.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm hover:border-indigo-300 transition-colors group"
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center text-indigo-500">
                      <Tag size={20} />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-800">{tpl.name}</h4>
                      <span className="text-xs text-slate-500 font-medium">{tpl.category}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDeleteTemplate(tpl.id)}
                    title="حذف القالب"
                    aria-label="حذف القالب"
                    className="text-slate-300 hover:text-rose-500 transition-colors opacity-0 group-hover:opacity-100"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
                <div className="flex justify-between items-end mt-4">
                  <div className="text-xs font-bold px-2 py-1 bg-slate-100 text-slate-600 rounded">
                    {tpl.frequency === 'monthly'
                      ? 'شهري'
                      : tpl.frequency === 'weekly'
                        ? 'أسبوعي'
                        : tpl.frequency === 'yearly'
                          ? 'سنوي'
                          : 'حسب الحاجة'}
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-400 font-medium mb-1">
                      {tpl.isFixed ? 'مبلغ ثابت' : 'مبلغ متغير'}
                    </p>
                    <p className="font-black text-slate-800 text-lg">
                      {tpl.amount > 0 ? formatDZD(tpl.amount) : '--'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSelectedTemplate(tpl);
                    setExpenseForm((prev: { amount: string; notes: string; date: string }) => ({
                      ...prev,
                      amount: tpl.amount > 0 ? String(tpl.amount) : '',
                    }));
                    setIsRecordModalOpen(true);
                  }}
                  className="w-full mt-4 bg-slate-50 hover:bg-slate-100 text-slate-700 py-2 rounded-xl text-sm font-bold transition-colors"
                >
                  استخدام القالب
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RECORD EXPENSE MODAL */}
      <AnimatePresence>
        {isRecordModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">تسجيل مصروف</h3>
              <div className="space-y-4">
                {!selectedTemplate && (
                  <div>
                    <label className="block text-sm font-bold mb-1">اختر قالب سريع (اختياري)</label>
                    <select
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                        const tpl = templates.find((t: ExpenseTemplate) => t.id === e.target.value);
                        if (tpl) {
                          setSelectedTemplate(tpl);
                          setExpenseForm(
                            (prev: { amount: string; notes: string; date: string }) => ({
                              ...prev,
                              amount: tpl.amount > 0 ? String(tpl.amount) : '',
                            })
                          );
                        }
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    >
                      <option value="">بدون قالب</option>
                      {templates.map((t: ExpenseTemplate) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {selectedTemplate && (
                  <div className="bg-indigo-50 p-3 rounded-xl flex justify-between items-center">
                    <span className="font-bold text-indigo-800">
                      {selectedTemplate.name} ({selectedTemplate.category})
                    </span>
                    <button
                      onClick={() => {
                        setSelectedTemplate(null);
                        setExpenseForm({ ...expenseForm, amount: '' });
                      }}
                      className="text-xs bg-white px-2 py-1 rounded text-indigo-600 font-bold"
                    >
                      تغيير
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-sm font-bold mb-1">المبلغ (د.ج) *</label>
                  <input
                    type="number"
                    value={expenseForm.amount}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setExpenseForm({ ...expenseForm, amount: e.target.value })
                    }
                    min="0"
                    placeholder="0.00"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ الصرف</label>
                  <input
                    type="date"
                    value={expenseForm.date}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setExpenseForm({ ...expenseForm, date: e.target.value })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold mb-1">البيان / ملاحظات</label>
                  <input
                    type="text"
                    value={expenseForm.notes}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setExpenseForm({ ...expenseForm, notes: e.target.value })
                    }
                    placeholder={
                      selectedTemplate ? `مصاريف ${selectedTemplate.name}` : 'بيان المصروف...'
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handleRecordExpense}
                  disabled={
                    !expenseForm.amount ||
                    Number(expenseForm.amount) <= 0 ||
                    (!selectedTemplate && !expenseForm.notes.trim())
                  }
                  className="flex-1 bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد الخصم من الصندوق
                </button>
                <button
                  onClick={() => {
                    setIsRecordModalOpen(false);
                    setSelectedTemplate(null);
                    setExpenseForm(prev => ({ ...prev, amount: '', notes: '' }));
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

      {/* CREATE TEMPLATE MODAL */}
      <AnimatePresence>
        {isTemplateModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">قالب مصروف جديد</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold mb-1">
                    اسم القالب (مثال: إيجار المحل) *
                  </label>
                  <input
                    type="text"
                    value={templateForm.name}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setTemplateForm({ ...templateForm, name: e.target.value })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">التصنيف المحاسبي *</label>
                  <select
                    value={templateForm.category}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setTemplateForm({ ...templateForm, category: e.target.value })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  >
                    <option value="">اختر...</option>
                    <option value="إيجار">إيجار العقارات</option>
                    <option value="رواتب">رواتب وأجور</option>
                    <option value="خدمات">خدمات (كهرباء، ماء، إنترنت)</option>
                    <option value="صيانة">صيانة وإصلاح</option>
                    <option value="تسويق">تسويق وإعلان</option>
                    <option value="نثريات">نثريات متنوعة</option>
                  </select>
                </div>
                <div className="flex gap-4">
                  <div className="flex-1">
                    <label className="block text-sm font-bold mb-1">المبلغ الافتراضي</label>
                    <input
                      type="number"
                      value={templateForm.amount}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setTemplateForm({ ...templateForm, amount: Number(e.target.value) })
                      }
                      step="any"
                      placeholder="0.00"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-sm font-bold mb-1">التكرار</label>
                    <select
                      value={templateForm.frequency}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setTemplateForm({
                          ...templateForm,
                          frequency: e.target.value as ExpenseTemplate['frequency'],
                        })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    >
                      <option value="adhoc">حسب الحاجة</option>
                      <option value="monthly">شهري</option>
                      <option value="weekly">أسبوعي</option>
                      <option value="yearly">سنوي</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer mt-2">
                  <input
                    type="checkbox"
                    checked={templateForm.isFixed}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setTemplateForm({ ...templateForm, isFixed: e.target.checked })
                    }
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="text-sm font-bold text-slate-700">
                    المبلغ ثابت لا يتغير غالباً
                  </span>
                </label>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handleSaveTemplate}
                  disabled={!templateForm.name || !templateForm.category}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  حفظ القالب
                </button>
                <button
                  onClick={() => setIsTemplateModalOpen(false)}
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
