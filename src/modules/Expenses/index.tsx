import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import {
  Receipt,
  Plus,
  Settings2,
  Trash2,
  Tag,
  Wallet,
  Landmark,
  Building,
  Printer,
  Search,
  CheckCircle,
  FileSpreadsheet,
  Camera,
  Sparkles,
  Loader2,
  Paperclip,
} from 'lucide-react';
import { UnifiedCameraCapture } from '../../shared/components/ocr/UnifiedCameraCapture';
import { EntityAttachmentsModal } from '../../shared/components/ocr/EntityAttachmentsModal';
import { optimizeOcrImage, stripBase64Prefix } from '../../shared/utils/imageOptimizer';
import { AiAPI } from '../../api/client';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { Expense, ExpenseTemplate } from '../../shared/types/treasury';
import { toCents } from '../../core/financial/money';
import { Modal } from '../../shared/components/Modal';
import { ExpenseVoucherModal } from './components/ExpenseVoucherModal';
import { uuid } from '../../lib/uuid';
import { db } from '../../db/database';
import { enqueue } from '../../db/outbox';
import { notify } from '../../shared/notify';
import { exportExpensesListToCsv } from './utils/exportExpensesCsv';
import { getAlgiersYMD, getAlgiersDateKey } from '../Reports/utils/algiersDateRanges';

const EXPENSE_CATEGORIES = [
  'مصروف عام',
  'خدمات',
  'إيجار',
  'رواتب',
  'صيانة',
  'تسويق',
  'نثريات',
] as const;

function mapOcrExpenseCategory(rawCategory?: string): string {
  const val = String(rawCategory || '').trim();
  if (!val) return 'مصروف عام';
  if (val.includes('إيجار')) return 'إيجار';
  if (val.includes('رواتب')) return 'رواتب';
  if (val.includes('خدمات') || val.includes('فواتير')) return 'خدمات';
  if (val.includes('صيانة')) return 'صيانة';
  if (val.includes('تسويق')) return 'تسويق';
  if (val.includes('وقود') || val.includes('أدوات') || val.includes('نثريات')) return 'نثريات';
  return 'مصروف عام';
}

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
  const [selectedExpenseForVoucher, setSelectedExpenseForVoucher] = useState<Expense | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmittingTemplate, setIsSubmittingTemplate] = useState(false);

  const [selectedTemplate, setSelectedTemplate] = useState<ExpenseTemplate | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    notes: '',
    recipient: '',
    category: 'مصروف عام',
    paymentSource: 'cash' as 'cash' | 'safe' | 'bank',
    date: getAlgiersYMD(),
  });

  const [templateForm, setTemplateForm] = useState<Partial<ExpenseTemplate>>({
    name: '',
    amount: 0,
    category: '',
    frequency: 'adhoc',
    isFixed: false,
  });

  // فلاتر البحث والتصفية
  const [filterPeriod, setFilterPeriod] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // OCR Scan States for Expenses
  const [showOcrCapture, setShowOcrCapture] = useState<boolean>(false);
  const [isScanningOcr, setIsScanningOcr] = useState<boolean>(false);
  const [scannedReceiptImage, setScannedReceiptImage] = useState<string | null>(null);
  const [selectedExpenseForAttachments, setSelectedExpenseForAttachments] =
    useState<Expense | null>(null);

  const handleOcrExpenseCapture = async (dataUrl: string) => {
    setShowOcrCapture(false);
    setIsScanningOcr(true);
    try {
      const optimized = await optimizeOcrImage(dataUrl, { preset: 'receipt' });
      setScannedReceiptImage(optimized.dataUrl);
      const response = await AiAPI.scanExpense(optimized.base64Data, optimized.mimeType);
      if (response && response.success && response.data) {
        const { recipient, amount, date, notes, category, invoiceNumber } = response.data;
        const rawAmount = Number(amount) || 0;
        const roundedAmount = Math.max(0, Math.round(rawAmount));
        const cleanNotes = String(notes || '').trim();
        const cleanInv = String(invoiceNumber || '').trim();
        const baseNotes = cleanNotes || (recipient ? `مصاريف ${recipient}` : '');
        const roundedHint =
          rawAmount > 0 && rawAmount !== roundedAmount
            ? ` [المبلغ الأصلي بالوصل: ${rawAmount} دج]`
            : '';
        const notesWithInv =
          cleanInv && !baseNotes.includes(cleanInv)
            ? baseNotes
              ? `${baseNotes} (فاتورة #${cleanInv})`
              : `فاتورة #${cleanInv}`
            : baseNotes;
        const combinedNotes = `${notesWithInv}${roundedHint}`.trim();

        setExpenseForm(prev => ({
          ...prev,
          amount: roundedAmount > 0 ? String(roundedAmount) : prev.amount,
          recipient: recipient || prev.recipient,
          date: date || prev.date,
          category: mapOcrExpenseCategory(category),
          notes: combinedNotes || prev.notes,
        }));
        if (rawAmount > 0 && rawAmount !== roundedAmount) {
          notify.warning(
            `تم تقريب المبلغ المستخرج (${rawAmount} دج) إلى ${roundedAmount} دج ليتوافق مع الدينار الصحيح.`
          );
        } else {
          notify.success('تم استخراج وقراءة بيانات وصل المصروف بنجاح!');
        }
      } else {
        notify.warning(response?.error || 'تعذر استخراج بيانات المصروف بدقة.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل تحليل وصل المصروف.';
      notify.error(msg);
    } finally {
      setIsScanningOcr(false);
    }
  };

  // الحسابات الإحصائية
  const { totalExpenses, todayExpenses, monthExpenses } = useMemo(() => {
    const now = new Date();
    const todayStr = getAlgiersYMD(now);
    const monthPrefix = todayStr.slice(0, 7);
    let total = 0;
    let today = 0;
    let month = 0;

    expensesList.forEach((exp: Expense) => {
      total += exp.amount;
      const expKey = getAlgiersDateKey(exp.date);
      if (expKey === todayStr) {
        today += exp.amount;
      }
      if (expKey.startsWith(monthPrefix)) {
        month += exp.amount;
      }
    });

    return { totalExpenses: total, todayExpenses: today, monthExpenses: month };
  }, [expensesList]);

  // قائمة المصاريف المفلترة
  const filteredExpenses = useMemo(() => {
    const now = new Date();
    const todayStr = getAlgiersYMD(now);
    const monthPrefix = todayStr.slice(0, 7);
    const weekAgoStr = getAlgiersYMD(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));

    return expensesList.filter((exp: Expense) => {
      const expKey = getAlgiersDateKey(exp.date);
      // فلتر الفترة
      if (filterPeriod === 'today') {
        if (expKey !== todayStr) return false;
      } else if (filterPeriod === 'week') {
        if (!expKey || expKey < weekAgoStr) return false;
      } else if (filterPeriod === 'month') {
        if (!expKey.startsWith(monthPrefix)) {
          return false;
        }
      }

      // فلتر التصنيف
      if (filterCategory !== 'all') {
        if (exp.category !== filterCategory) return false;
      }

      // فلتر البحث
      if (searchQuery.trim()) {
        const query = searchQuery.trim().toLowerCase();
        const refStr = (exp.reference || '').toLowerCase();
        const notesStr = (exp.notes || '').toLowerCase();
        const catStr = (exp.category || '').toLowerCase();
        const recStr = (exp.recipient || '').toLowerCase();
        const idStr = (exp.id || '').toLowerCase();
        const amountStr = String(exp.amount || '');
        if (
          !refStr.includes(query) &&
          !notesStr.includes(query) &&
          !catStr.includes(query) &&
          !recStr.includes(query) &&
          !idStr.includes(query) &&
          !amountStr.includes(query)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [expensesList, filterPeriod, filterCategory, searchQuery]);

  const handleRecordExpense = async () => {
    if (isSubmitting) return;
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

    setIsSubmitting(true);
    try {
      const expenseCategory = selectedTemplate?.category || expenseForm.category || 'مصروف عام';
      const expenseReference = selectedTemplate
        ? `${selectedTemplate.name}${trimmedNotes ? ` - ${trimmedNotes}` : ''}`
        : trimmedNotes;

      const docId = `EXP-tmp_${uuid()}`;
      const amountCents = toCents(amountNum);
      const entryDate =
        expenseForm.date === getAlgiersYMD() ? new Date().toISOString() : expenseForm.date;

      const newDoc: ErpDocument = {
        id: docId,
        type: 'expense',
        date: entryDate,
        amount: amountNum,
        amountCents,
        totalCents: amountCents,
        status: 'posted',
        reference: expenseReference,
        details: {
          category: expenseCategory,
          paymentSource: expenseForm.paymentSource,
          recipient: expenseForm.recipient.trim() || undefined,
        },
      };

      await setDocuments([...documents, newDoc]);

      // تحديد الحساب الدائن بحسب مصدر السداد المختار (cash / safe / bank)
      const creditAccount = expenseForm.paymentSource;
      const sourceDesc =
        creditAccount === 'safe'
          ? 'الخزينة المركزية'
          : creditAccount === 'bank'
            ? 'الحساب البنكي'
            : 'صندوق الوردية';

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: entryDate,
          account: 'expense',
          debit: amountNum,
          debitCents: amountCents,
          credit: 0,
          creditCents: 0,
          description: `مصروف: ${expenseReference} (خصم من ${sourceDesc})`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: entryDate,
          account: creditAccount,
          debit: 0,
          debitCents: 0,
          credit: amountNum,
          creditCents: amountCents,
          description: `سداد مصروف: ${expenseReference}`,
          documentRef: docId,
        },
      ];

      await setLedger([...ledger, ...newLedgerEntries]);

      const newExpense: Expense = {
        id: docId,
        date: entryDate,
        amount: amountNum,
        amountCents,
        category: expenseCategory,
        reference: expenseReference,
        notes: expenseForm.notes,
        paymentSource: expenseForm.paymentSource,
        recipient: expenseForm.recipient.trim() || undefined,
      };

      await setExpenses([newExpense, ...expensesList]);

      void enqueue({
        endpoint: '/api/expenses',
        method: 'POST',
        payload: {
          ...newExpense,
          amount: amountNum,
          amountCents,
          idempotencyKey: docId,
          newDoc,
          entries: newLedgerEntries,
        },
        idempotencyKey: docId,
      });

      // إذا تم مسح إيصال المصروف بالكاميرا، نحفظه كمرفق رقمي رسمي
      if (scannedReceiptImage) {
        const { base64Data, mimeType } = stripBase64Prefix(scannedReceiptImage);
        AiAPI.attachDocument({
          entityType: 'expense',
          entityId: docId,
          imageBase64: base64Data,
          mimeType,
        }).catch(err => {
          console.warn('Failed to attach scanned expense receipt:', err);
        });
      }

      setIsRecordModalOpen(false);
      setSelectedTemplate(null);
      setScannedReceiptImage(null);
      setShowOcrCapture(false);
      setExpenseForm({
        amount: '',
        notes: '',
        recipient: '',
        category: 'مصروف عام',
        paymentSource: 'cash',
        date: getAlgiersYMD(),
      });
      notify.success(`تم تسجيل المصروف بنجاح وخصم المبلغ من ${sourceDesc}.`);
    } catch (err) {
      console.error('Failed to record expense:', err);
      notify.error('حدث خطأ أثناء تسجيل المصروف.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (isSubmittingTemplate) return;
    if (!templateForm.name || !templateForm.category) return;
    if (!Number.isInteger(Number(templateForm.amount))) {
      notify.warning('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
      return;
    }

    setIsSubmittingTemplate(true);
    try {
      const tplAmount = Number(templateForm.amount) || 0;
      const tplAmountCents = toCents(tplAmount);

      const newTemplate: ExpenseTemplate = {
        id: `tmp_${uuid()}`,
        name: templateForm.name,
        amount: tplAmount,
        amountCents: tplAmountCents,
        category: templateForm.category,
        frequency: templateForm.frequency as ExpenseTemplate['frequency'],
        isFixed: templateForm.isFixed || false,
      };

      await setExpenseTemplates([...templates, newTemplate]);

      void enqueue({
        endpoint: '/api/expense-templates',
        method: 'POST',
        payload: {
          ...newTemplate,
          amount: tplAmount,
          amountCents: tplAmountCents,
          idempotencyKey: newTemplate.id,
        },
        idempotencyKey: newTemplate.id,
      });

      setIsTemplateModalOpen(false);
      setTemplateForm({ name: '', amount: 0, category: '', frequency: 'adhoc', isFixed: false });
      notify.success('تم حفظ قالب المصروف بنجاح.');
    } catch (err) {
      console.error('Failed to save template:', err);
      notify.error('حدث خطأ أثناء حفظ القالب.');
    } finally {
      setIsSubmittingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    if (await notify.confirm('هل أنت متأكد من حذف هذا القالب؟')) {
      try {
        await setExpenseTemplates(templates.filter((t: ExpenseTemplate) => t.id !== id));
        try {
          await db.expenseTemplates?.delete(id);
        } catch {
          // ignore Dexie unavailability in isolated tests
        }
        const idempotencyKey = `DEL-TPL-${id}`;
        void enqueue({
          endpoint: `/api/expense-templates/${id}`,
          method: 'DELETE',
          payload: { idempotencyKey },
          idempotencyKey,
        });
        notify.success('تم حذف القالب بنجاح.');
      } catch (err) {
        console.error('Failed to delete template:', err);
        notify.error('حدث خطأ أثناء حذف القالب.');
      }
    }
  };

  const getSourceBadge = (source?: string) => {
    if (source === 'safe') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
          <Landmark size={12} /> الخزينة
        </span>
      );
    }
    if (source === 'bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
          <Building size={12} /> البنك
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
        <Wallet size={12} /> الصندوق
      </span>
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
      {/* الترويسة الرئيسية */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800 dark:text-white">
            <Receipt className="text-rose-500 dark:text-rose-400 w-8 h-8" />
            <span>إدارة المصاريف والقوالب</span>
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-0.5">
            تتبع مصاريفك التشغيلية اليومية وسندات الصرف والخصم المباشر من الصندوق أو الخزينة
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              exportExpensesListToCsv(filteredExpenses, {
                totalExpenses,
                monthExpenses,
                todayExpenses,
              });
              notify.success('تم تصدير سجل المصاريف التشغيلية بصيغة Excel / CSV بنجاح');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors shadow-sm"
            title="تصدير سجل المصاريف إلى Excel / CSV"
          >
            <FileSpreadsheet size={16} className="text-emerald-600 dark:text-emerald-400" />
            <span>تصدير Excel</span>
          </button>
          <button
            onClick={() => {
              setSelectedTemplate(null);
              setExpenseForm(prev => ({ ...prev, amount: '', notes: '', recipient: '' }));
              setIsRecordModalOpen(true);
            }}
            className="bg-rose-500 hover:bg-rose-600 text-white px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل مصروف جديد</span>
          </button>
        </div>
      </div>

      {/* بطاقات الإحصاءات الثلاثية */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* إجمالي المصاريف الكلية */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-3">
          <div className="w-12 h-12 bg-rose-50 dark:bg-rose-950/40 text-rose-500 dark:text-rose-400 rounded-xl flex items-center justify-center shrink-0">
            <Wallet size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">إجمالي المصاريف</p>
            <h3 className="text-lg font-black text-slate-800 dark:text-white font-mono tabular-nums truncate">
              {formatDZD(totalExpenses)}
            </h3>
          </div>
        </div>

        {/* مصاريف الشهر الحالي */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-3">
          <div className="w-12 h-12 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl flex items-center justify-center shrink-0">
            <Tag size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">مصاريف هذا الشهر</p>
            <h3 className="text-lg font-black text-amber-700 dark:text-amber-400 font-mono tabular-nums truncate">
              {formatDZD(monthExpenses)}
            </h3>
          </div>
        </div>

        {/* مصاريف اليوم */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center gap-3">
          <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center shrink-0">
            <Receipt size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-400 dark:text-slate-500">مصاريف اليوم</p>
            <h3 className="text-lg font-black text-indigo-900 dark:text-indigo-300 font-mono tabular-nums truncate">
              {formatDZD(todayExpenses)}
            </h3>
          </div>
        </div>

        {/* التبديل بين التبويبات */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-2 border border-slate-100 dark:border-slate-800 shadow-sm flex items-center justify-center">
          <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-full">
            <button
              onClick={() => setActiveTab('list')}
              className={`flex-1 py-2 rounded-lg font-bold text-xs transition-all ${
                activeTab === 'list'
                  ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              سجل المصاريف
            </button>
            <button
              onClick={() => setActiveTab('templates')}
              className={`flex-1 py-2 rounded-lg font-bold text-xs transition-all ${
                activeTab === 'templates'
                  ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              قوالب المصاريف
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'list' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
          {/* شريط الفلاتر والبحث */}
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3 bg-slate-50/50 dark:bg-slate-800/40">
            <div className="flex flex-wrap items-center gap-2">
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

              {/* فلتر التصنيف */}
              <select
                value={filterCategory}
                onChange={e => setFilterCategory(e.target.value)}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="all">كافة التصنيفات</option>
                <option value="إيجار">إيجار العقارات</option>
                <option value="رواتب">رواتب وأجور</option>
                <option value="خدمات">خدمات (كهرباء، ماء، إنترنت)</option>
                <option value="صيانة">صيانة وإصلاح</option>
                <option value="تسويق">تسويق وإعلان</option>
                <option value="نثريات">نثريات متنوعة</option>
              </select>
            </div>

            {/* حقل البحث */}
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="بحث في البيان أو الملاحظات..."
                className="ps-8 pe-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 w-56"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute start-2.5 top-2.5 pointer-events-none" />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <tr>
                  <th className="p-3.5 font-bold">التاريخ</th>
                  <th className="p-3.5 font-bold">التصنيف</th>
                  <th className="p-3.5 font-bold">مصدر السداد</th>
                  <th className="p-3.5 font-bold">البيان / المستلم</th>
                  <th className="p-3.5 font-bold">المبلغ (د.ج)</th>
                  <th className="p-3.5 font-bold text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.map((exp: Expense) => (
                  <tr
                    key={exp.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="p-3.5 text-slate-600 dark:text-slate-400 font-mono" dir="ltr">
                      {exp.date}
                    </td>
                    <td className="p-3.5">
                      <span className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-md font-bold text-xs">
                        {exp.category || 'عام'}
                      </span>
                    </td>
                    <td className="p-3.5">{getSourceBadge(exp.paymentSource)}</td>
                    <td className="p-3.5 font-medium text-slate-800 dark:text-slate-100">
                      <div>{exp.reference}</div>
                      {exp.recipient && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          المستلم: {exp.recipient}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 font-black text-rose-600 dark:text-rose-400 font-mono text-sm">
                      {formatDZD(exp.amount)}
                    </td>
                    <td className="p-3.5 text-center">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedExpenseForVoucher(exp)}
                          title="معاينة وطباعة سند الصرف"
                          aria-label="معاينة وطباعة سند الصرف"
                          className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors inline-flex items-center gap-1"
                        >
                          <Printer size={14} />
                          <span className="text-[11px] font-bold">طباعة السند</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedExpenseForAttachments(exp)}
                          title="عرض المرفقات الرقمية للمصروف"
                          aria-label="عرض المرفقات الرقمية للمصروف"
                          className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 transition-colors inline-flex items-center gap-1"
                        >
                          <Paperclip size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredExpenses.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="p-8 text-center text-slate-400 dark:text-slate-500 font-bold"
                    >
                      لا توجد مصاريف مسجلة تطابق معايير البحث
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'templates' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setIsTemplateModalOpen(true)}
              className="bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors"
            >
              <Settings2 className="w-4 h-4" /> إضافة قالب جديد
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {templates.map((tpl: ExpenseTemplate) => (
              <div
                key={tpl.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm hover:border-indigo-300 dark:hover:border-indigo-600 transition-colors group flex flex-col justify-between"
              >
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-indigo-500 dark:text-indigo-400">
                        <Tag size={20} />
                      </div>
                      <div>
                        <h4 className="font-bold text-slate-800 dark:text-white text-sm">
                          {tpl.name}
                        </h4>
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                          {tpl.category}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => handleDeleteTemplate(tpl.id)}
                      title="حذف القالب"
                      aria-label="حذف القالب"
                      className="text-slate-300 dark:text-slate-600 hover:text-rose-500 dark:hover:text-rose-400 transition-colors opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="flex justify-between items-end mt-4">
                    <div className="text-xs font-bold px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded">
                      {tpl.frequency === 'monthly'
                        ? 'شهري'
                        : tpl.frequency === 'weekly'
                          ? 'أسبوعي'
                          : tpl.frequency === 'yearly'
                            ? 'سنوي'
                            : 'حسب الحاجة'}
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mb-0.5">
                        {tpl.isFixed ? 'مبلغ ثابت' : 'مبلغ متغير'}
                      </p>
                      <p className="font-black text-slate-800 dark:text-white text-base font-mono">
                        {tpl.amount > 0 ? formatDZD(tpl.amount) : '--'}
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => {
                    setSelectedTemplate(tpl);
                    setExpenseForm(prev => ({
                      ...prev,
                      amount: tpl.amount > 0 ? String(tpl.amount) : '',
                    }));
                    setIsRecordModalOpen(true);
                  }}
                  className="w-full mt-4 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 py-2 rounded-xl text-xs font-bold transition-colors"
                >
                  استخدام القالب
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RECORD EXPENSE MODAL */}
      <Modal
        isOpen={isRecordModalOpen}
        onClose={() => {
          setIsRecordModalOpen(false);
          setSelectedTemplate(null);
          setShowOcrCapture(false);
          setScannedReceiptImage(null);
          setExpenseForm(prev => ({ ...prev, amount: '', notes: '', recipient: '' }));
        }}
        title={
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-white">
                تسجيل مصروف جديد
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                تسجيل قيد المصروف وخصمه محاسبياً
              </p>
            </div>
          </div>
        }
        maxWidth={showOcrCapture ? 'max-w-2xl' : 'max-w-md'}
      >
        <div className="space-y-4 pt-1">
          {showOcrCapture ? (
            <div className="space-y-3">
              <UnifiedCameraCapture
                onCapture={handleOcrExpenseCapture}
                onCancel={() => setShowOcrCapture(false)}
                title="تصوير إيصال المصروف (OCR)"
                description="وجه الكاميرا نحو فاتورة سونلغاز أو وصل الإيجار أو تذكرة الوقود"
                acceptPdf={true}
              />
            </div>
          ) : (
            <>
              {/* زر مسح الوصل بالذكاء الاصطناعي */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowOcrCapture(true)}
                  disabled={isScanningOcr || isSubmitting}
                  className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-rose-50 to-pink-50 dark:from-rose-950/30 dark:to-pink-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center gap-2 hover:bg-rose-100/70 transition-all shadow-sm"
                >
                  {isScanningOcr ? (
                    <>
                      <Loader2 className="w-4 h-4 text-rose-600 animate-spin" />
                      <span>جاري تحليل وقراءة الوصل بالذكاء الاصطناعي...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>تصوير أو مسح إيصال المصروف (OCR)</span>
                      <Sparkles className="w-3.5 h-3.5 text-rose-500" />
                    </>
                  )}
                </button>
              </div>

              {/* شريط الإشعار بوجود مرفق ممسوح */}
              {scannedReceiptImage && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between font-bold">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    تم مسح الوصل وسيتم حفظه كمرفق رقمي رسمي
                  </span>
                  <button
                    type="button"
                    onClick={() => setScannedReceiptImage(null)}
                    className="text-slate-400 hover:text-red-500 text-[11px]"
                  >
                    إلغاء المرفق
                  </button>
                </div>
              )}

              {!selectedTemplate && (
                <div>
                  <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                    اختر قالب سريع (اختياري)
                  </label>
                  <select
                    onChange={e => {
                      const tpl = templates.find((t: ExpenseTemplate) => t.id === e.target.value);
                      if (tpl) {
                        setSelectedTemplate(tpl);
                        setExpenseForm(prev => ({
                          ...prev,
                          amount: tpl.amount > 0 ? String(tpl.amount) : '',
                        }));
                      }
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-3 py-2 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-rose-500"
                  >
                    <option value="">بدون قالب (مصروف يدوي)</option>
                    {templates.map((t: ExpenseTemplate) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedTemplate && (
                <div className="bg-indigo-50 dark:bg-indigo-950/40 p-3 rounded-xl flex justify-between items-center border border-indigo-100 dark:border-indigo-800">
                  <span className="font-bold text-xs text-indigo-900 dark:text-indigo-200">
                    قالب: {selectedTemplate.name} ({selectedTemplate.category})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTemplate(null);
                      setExpenseForm(prev => ({ ...prev, amount: '' }));
                    }}
                    className="text-xs bg-white dark:bg-slate-800 px-2 py-1 rounded-md text-indigo-600 dark:text-indigo-400 font-bold border border-indigo-200 dark:border-indigo-700 shadow-sm"
                  >
                    تغيير
                  </button>
                </div>
              )}

              {/* مصدر سداد المصروف */}
              <div>
                <label className="block text-xs font-bold mb-1.5 text-slate-700 dark:text-slate-200">
                  مصدر سداد المصروف *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setExpenseForm(prev => ({ ...prev, paymentSource: 'cash' }))}
                    className={`py-2 px-2 rounded-xl border text-center transition-all flex flex-col items-center gap-1 ${
                      expenseForm.paymentSource === 'cash'
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-black ring-2 ring-emerald-500/20'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold'
                    }`}
                  >
                    <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-[11px]">صندوق الوردية</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExpenseForm(prev => ({ ...prev, paymentSource: 'safe' }))}
                    className={`py-2 px-2 rounded-xl border text-center transition-all flex flex-col items-center gap-1 ${
                      expenseForm.paymentSource === 'safe'
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 font-black ring-2 ring-indigo-500/20'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold'
                    }`}
                  >
                    <Landmark className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-[11px]">الخزينة المركزية</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExpenseForm(prev => ({ ...prev, paymentSource: 'bank' }))}
                    className={`py-2 px-2 rounded-xl border text-center transition-all flex flex-col items-center gap-1 ${
                      expenseForm.paymentSource === 'bank'
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 font-black ring-2 ring-blue-500/20'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold'
                    }`}
                  >
                    <Building className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span className="text-[11px]">الحساب البنكي</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                  المبلغ (د.ج) *
                </label>
                <input
                  type="number"
                  value={expenseForm.amount}
                  onChange={e => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                  min="1"
                  step="1"
                  placeholder="0"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-base font-black font-mono text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                  تاريخ الصرف
                </label>
                <input
                  type="date"
                  value={expenseForm.date}
                  onChange={e => setExpenseForm({ ...expenseForm, date: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                  البيان / تفاصيل المصروف *
                </label>
                <input
                  type="text"
                  value={expenseForm.notes}
                  onChange={e => setExpenseForm({ ...expenseForm, notes: e.target.value })}
                  placeholder={
                    selectedTemplate
                      ? `مصاريف ${selectedTemplate.name}`
                      : 'مثال: شراء مستلزمات نظافة للمحل'
                  }
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                  المستلم / المستفيد (اختياري)
                </label>
                <input
                  type="text"
                  value={expenseForm.recipient}
                  onChange={e => setExpenseForm({ ...expenseForm, recipient: e.target.value })}
                  placeholder="مثال: السيد فلان / مؤسسة الكهرباء"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              {!selectedTemplate && (
                <div>
                  <label className="block text-xs font-bold mb-1.5 text-slate-700 dark:text-slate-200">
                    تصنيف المصروف
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {EXPENSE_CATEGORIES.map(cat => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setExpenseForm(prev => ({ ...prev, category: cat }))}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                          expenseForm.category === cat
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setIsRecordModalOpen(false);
                setSelectedTemplate(null);
                setScannedReceiptImage(null);
                setExpenseForm(prev => ({
                  ...prev,
                  amount: '',
                  notes: '',
                  recipient: '',
                  category: 'مصروف عام',
                }));
              }}
              disabled={isSubmitting}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleRecordExpense}
              disabled={
                !expenseForm.amount ||
                Number(expenseForm.amount) <= 0 ||
                (!selectedTemplate && !expenseForm.notes.trim()) ||
                isSubmitting
              }
              className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black shadow-sm transition-colors flex items-center justify-center gap-1.5"
            >
              <CheckCircle className="w-4 h-4" />
              <span>{isSubmitting ? 'جاري التسجيل...' : 'تأكيد خصم المصروف'}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* CREATE TEMPLATE MODAL */}
      <Modal
        isOpen={isTemplateModalOpen}
        onClose={() => setIsTemplateModalOpen(false)}
        title={
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400">
              <Settings2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-white">
                قالب مصروف دوري جديد
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                تجهيز قالب سريع للمصاريف المتكررة
              </p>
            </div>
          </div>
        }
        maxWidth="max-w-md"
      >
        <div className="space-y-4 pt-1">
          <div>
            <label
              htmlFor="template-name"
              className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200"
            >
              اسم القالب (مثال: إيجار المحل) *
            </label>
            <input
              id="template-name"
              type="text"
              value={templateForm.name}
              onChange={e => setTemplateForm({ ...templateForm, name: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label
              htmlFor="template-category"
              className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200"
            >
              التصنيف المحاسبي *
            </label>
            <select
              id="template-category"
              value={templateForm.category}
              onChange={e => setTemplateForm({ ...templateForm, category: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                المبلغ الافتراضي
              </label>
              <input
                type="number"
                value={templateForm.amount}
                onChange={e => setTemplateForm({ ...templateForm, amount: Number(e.target.value) })}
                step="1"
                placeholder="0"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1 text-slate-700 dark:text-slate-200">
                التكرار
              </label>
              <select
                value={templateForm.frequency}
                onChange={e =>
                  setTemplateForm({
                    ...templateForm,
                    frequency: e.target.value as ExpenseTemplate['frequency'],
                  })
                }
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
              onChange={e => setTemplateForm({ ...templateForm, isFixed: e.target.checked })}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
              المبلغ ثابت لا يتغير غالباً
            </span>
          </label>

          <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsTemplateModalOpen(false)}
              disabled={isSubmittingTemplate}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleSaveTemplate}
              disabled={!templateForm.name || !templateForm.category || isSubmittingTemplate}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black shadow-sm transition-colors flex items-center justify-center gap-1.5"
            >
              <CheckCircle className="w-4 h-4" />
              <span>{isSubmittingTemplate ? 'جاري الحفظ...' : 'حفظ القالب'}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* سند صرف المصروف والطباعة */}
      <ExpenseVoucherModal
        isOpen={Boolean(selectedExpenseForVoucher)}
        onClose={() => setSelectedExpenseForVoucher(null)}
        expense={selectedExpenseForVoucher}
      />

      {/* المرفقات الرقمية المؤرشفة للمصروف */}
      <EntityAttachmentsModal
        isOpen={Boolean(selectedExpenseForAttachments)}
        onClose={() => setSelectedExpenseForAttachments(null)}
        entityType="expense"
        entityId={selectedExpenseForAttachments?.id ?? null}
        title={`مرفقات المصروف: ${selectedExpenseForAttachments?.reference || ''}`}
      />
    </div>
  );
}
