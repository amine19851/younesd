

===== FILE: src/modules/Assets/index.tsx (433 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { useStore } from '../../store/useStore';
import { Briefcase, Plus, TrendingDown, ShieldCheck, Settings } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';

import { uuid } from '../../lib/uuid';

export interface FixedAsset {
  id: string;
  name: string;
  category: string;
  purchaseDate: string;
  purchaseValue: number;
  salvageValue: number;
  usefulLifeMonths: number;
  accumulatedDepreciation: number;
  lastDepreciationDate: string;
  status: 'active' | 'disposed';
}

export default function Assets() {
  const ledger = useStore(state => state.ledger);
  const setLedger = useStore(state => state.setLedger);
  const documents = useStore(state => state.documents);
  const setDocuments = useStore(state => state.setDocuments);
  const isDateLocked = useStore(state => state.isDateLocked);

  const [assets, setAssets] = useState<FixedAsset[]>(() => {
    const saved = localStorage.getItem('younes_fixed_assets');
    return saved ? JSON.parse(saved) : [];
  });

  const saveAssets = (newAssets: FixedAsset[]) => {
    setAssets(newAssets);
    localStorage.setItem('younes_fixed_assets', JSON.stringify(newAssets));
  };

  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [assetForm, setAssetForm] = useState({
    name: '',
    category: 'معدات وأجهزة',
    purchaseDate: new Date().toISOString().split('T')[0],
    purchaseValue: '',
    salvageValue: '0',
    usefulLifeMonths: '60',
  });

  const totalAssetsValue = useMemo(
    () => assets.reduce((sum, a) => sum + a.purchaseValue, 0),
    [assets]
  );
  const totalDepreciation = useMemo(
    () => assets.reduce((sum, a) => sum + a.accumulatedDepreciation, 0),
    [assets]
  );
  const netBookValue = totalAssetsValue - totalDepreciation;

  const handleRecordAsset = () => {
    if (!assetForm.name || !assetForm.purchaseValue) return;
    const valueNum = Number(assetForm.purchaseValue);

    if (isDateLocked(assetForm.purchaseDate)) {
      alert('تاريخ الشراء يقع في فترة مقفلة محاسبياً.');
      return;
    }

    const docId = `AST-tmp_${uuid()}`;
    const newDoc: unknown = {
      id: docId,
      type: 'asset_purchase',
      date: assetForm.purchaseDate,
      amount: valueNum,
      status: 'posted',
      reference: `شراء أصل ثابت: ${assetForm.name}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: unknown[] = [
      {
        id: `tmp_${uuid()}`,
        date: assetForm.purchaseDate,
        account: 'fixed_assets',
        debit: valueNum,
        credit: 0,
        description: `شراء أصل ثابت: ${assetForm.name}`,
        documentRef: docId,
      },
      {
        id: `tmp_${uuid()}`,
        date: assetForm.purchaseDate,
        account: 'cash',
        debit: 0,
        credit: valueNum,
        description: `سداد قيمة شراء أصل: ${assetForm.name}`,
        documentRef: docId,
      },
    ];

    setLedger([...ledger, ...newLedgerEntries]);

    const newAsset: FixedAsset = {
      id: docId,
      name: assetForm.name,
      category: assetForm.category,
      purchaseDate: assetForm.purchaseDate,
      purchaseValue: valueNum,
      salvageValue: Number(assetForm.salvageValue) || 0,
      usefulLifeMonths: Number(assetForm.usefulLifeMonths) || 60,
      accumulatedDepreciation: 0,
      lastDepreciationDate: assetForm.purchaseDate,
      status: 'active',
    };

    saveAssets([...assets, newAsset]);
    setIsRecordModalOpen(false);
    setAssetForm({
      name: '',
      category: 'معدات وأجهزة',
      purchaseDate: new Date().toISOString().split('T')[0],
      purchaseValue: '',
      salvageValue: '0',
      usefulLifeMonths: '60',
    });
    alert('تم تسجيل الأصل بنجاح.');
  };

  const handleRunDepreciation = () => {
    const today = new Date().toISOString().split('T')[0];
    if (isDateLocked(today)) {
      alert('اليوم يقع في فترة مقفلة محاسبياً، لا يمكن حساب الإهلاك.');
      return;
    }

    let totalDepreciationAmount = 0;
    const updatedAssets = assets.map(asset => {
      if (asset.status !== 'active') return asset;

      const lastDate = new Date(asset.lastDepreciationDate);
      const currentDate = new Date();
      // Calculate months passed
      const monthsPassed =
        (currentDate.getFullYear() - lastDate.getFullYear()) * 12 +
        (currentDate.getMonth() - lastDate.getMonth());

      if (monthsPassed > 0) {
        const depreciableAmount = asset.purchaseValue - asset.salvageValue;
        const monthlyDepreciation = depreciableAmount / asset.usefulLifeMonths;
        // Don't depreciate more than book value
        const maxAllowed = asset.purchaseValue - asset.accumulatedDepreciation - asset.salvageValue;
        const depreciationForPeriod = Math.min(monthlyDepreciation * monthsPassed, maxAllowed);

        if (depreciationForPeriod > 0) {
          totalDepreciationAmount += depreciationForPeriod;
          return {
            ...asset,
            accumulatedDepreciation: asset.accumulatedDepreciation + depreciationForPeriod,
            lastDepreciationDate: today,
            status: (asset.accumulatedDepreciation + depreciationForPeriod >=
            asset.purchaseValue - asset.salvageValue
              ? 'disposed'
              : 'active') as 'active' | 'disposed',
          };
        }
      }
      return asset;
    });

    if (totalDepreciationAmount === 0) {
      alert('لا توجد إهلاكات مستحقة للأصول المسجلة.');
      return;
    }

    if (
      window.confirm(`سيتم تسجيل قسط إهلاك بقيمة ${formatDZD(totalDepreciationAmount)}. هل توافق؟`)
    ) {
      const docId = `DEP-tmp_${uuid()}`;
      const newDoc: unknown = {
        id: docId,
        type: 'depreciation',
        date: today,
        amount: Math.round(totalDepreciationAmount),
        status: 'posted',
        reference: `إهلاك الأصول الثابتة حتى تاريخ ${today}`,
      };

      setDocuments([...documents, newDoc]);

      const newLedgerEntries: unknown[] = [
        {
          id: `tmp_${uuid()}`,
          date: today,
          account: 'depreciation_expense',
          debit: Math.round(totalDepreciationAmount),
          credit: 0,
          description: `مصروف إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: today,
          account: 'fixed_assets',
          debit: 0,
          credit: Math.round(totalDepreciationAmount),
          description: `مجمع إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
      ];

      setLedger([...ledger, ...newLedgerEntries]);
      saveAssets(updatedAssets);
      alert('تم اعتماد الإهلاك بنجاح وتحديث قيمة الأصول.');
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800">
            <Briefcase className="text-indigo-500 w-8 h-8" /> إدارة الأصول والإهلاكات
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            تتبع ممتلكات المؤسسة وحساب التدهور المستمر في قيمتها (Depreciation)
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleRunDepreciation}
            className="bg-amber-100 hover:bg-amber-200 text-amber-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Settings className="w-4 h-4" /> احتساب إهلاك الفترة
          </button>
          <button
            onClick={() => setIsRecordModalOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> تسجيل أصل جديد
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-indigo-50 text-indigo-500 rounded-2xl flex items-center justify-center shrink-0">
            <ShieldCheck size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">إجمالي قيمة الأصول</p>
            <h3 className="text-2xl font-black text-slate-800">{formatDZD(totalAssetsValue)}</h3>
          </div>
        </div>
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-rose-50 text-rose-500 rounded-2xl flex items-center justify-center shrink-0">
            <TrendingDown size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">مجمع الإهلاك</p>
            <h3 className="text-2xl font-black text-rose-600">{formatDZD(totalDepreciation)}</h3>
          </div>
        </div>
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-emerald-50 text-emerald-500 rounded-2xl flex items-center justify-center shrink-0">
            <Briefcase size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">صافي القيمة الدفترية</p>
            <h3 className="text-2xl font-black text-emerald-600">{formatDZD(netBookValue)}</h3>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <table className="w-full text-sm text-right">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="p-4 font-bold">اسم الأصل</th>
              <th className="p-4 font-bold">التصنيف</th>
              <th className="p-4 font-bold">تاريخ الشراء</th>
              <th className="p-4 font-bold">قيمة الشراء</th>
              <th className="p-4 font-bold">مجمع الإهلاك</th>
              <th className="p-4 font-bold">القيمة الدفترية</th>
              <th className="p-4 font-bold">الحالة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {assets.map(asset => {
              const bookVal = asset.purchaseValue - asset.accumulatedDepreciation;
              return (
                <tr key={asset.id} className="hover:bg-slate-50">
                  <td className="p-4 font-bold text-slate-800">{asset.name}</td>
                  <td className="p-4 text-slate-500">{asset.category}</td>
                  <td className="p-4 text-slate-600 font-mono" dir="ltr">
                    {asset.purchaseDate}
                  </td>
                  <td className="p-4 font-black text-slate-700">
                    {formatDZD(asset.purchaseValue)}
                  </td>
                  <td className="p-4 font-medium text-rose-500">
                    {formatDZD(asset.accumulatedDepreciation)}
                  </td>
                  <td className="p-4 font-black text-emerald-600">{formatDZD(bookVal)}</td>
                  <td className="p-4">
                    {asset.status === 'active' ? (
                      <span className="px-2 py-1 bg-emerald-50 text-emerald-600 rounded text-xs font-bold">
                        نشط
                      </span>
                    ) : (
                      <span className="px-2 py-1 bg-slate-100 text-slate-500 rounded text-xs font-bold">
                        مستهلك بالكامل
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {assets.length === 0 && (
              <tr>
                <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                  لا توجد أصول مسجلة
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* RECORD ASSET MODAL */}
      <AnimatePresence>
        {isRecordModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-lg w-full"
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
                      onChange={e => setAssetForm({ ...assetForm, name: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                      placeholder="مثال: سيارة توصيل بيك أب"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">تاريخ الشراء *</label>
                    <input
                      type="date"
                      value={assetForm.purchaseDate}
                      onChange={e => setAssetForm({ ...assetForm, purchaseDate: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">التصنيف *</label>
                    <select
                      value={assetForm.category}
                      onChange={e => setAssetForm({ ...assetForm, category: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    >
                      <option value="معدات وأجهزة">معدات وأجهزة</option>
                      <option value="سيارات ومركبات">سيارات ومركبات</option>
                      <option value="أثاث ومفروشات">أثاث ومفروشات</option>
                      <option value="عقارات ومباني">عقارات ومباني</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-bold mb-1">قيمة الشراء (د.ج) *</label>
                    <input
                      type="number"
                      value={assetForm.purchaseValue}
                      onChange={e => setAssetForm({ ...assetForm, purchaseValue: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">
                      العمر الافتراضي (بالأشهر)
                    </label>
                    <input
                      type="number"
                      value={assetForm.usefulLifeMonths}
                      onChange={e =>
                        setAssetForm({ ...assetForm, usefulLifeMonths: e.target.value })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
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
                      onChange={e => setAssetForm({ ...assetForm, salvageValue: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    />
                  </div>
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handleRecordAsset}
                  disabled={!assetForm.name || !assetForm.purchaseValue}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تسجيل وخصم القيمة من الصندوق
                </button>
                <button
                  onClick={() => setIsRecordModalOpen(false)}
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

```


===== FILE: src/modules/Expenses/index.tsx (543 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { useStore } from '../../store/useStore';
import { Receipt, Plus, Settings2, Trash2, Tag, Wallet } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';

import { uuid } from '../../lib/uuid';

export interface ExpenseTemplate {
  id: string;
  name: string;
  amount: number;
  category: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'adhoc';
  isFixed: boolean;
}

const DEFAULT_TEMPLATES: ExpenseTemplate[] = [
  {
    id: '1',
    name: 'إيجار المحل',
    amount: 50000,
    category: 'إيجار',
    frequency: 'monthly',
    isFixed: true,
  },
  {
    id: '2',
    name: 'فاتورة الكهرباء',
    amount: 15000,
    category: 'خدمات',
    frequency: 'monthly',
    isFixed: false,
  },
  {
    id: '3',
    name: 'رواتب العمال',
    amount: 80000,
    category: 'رواتب',
    frequency: 'monthly',
    isFixed: true,
  },
  { id: '4', name: 'إنترنت', amount: 3500, category: 'خدمات', frequency: 'monthly', isFixed: true },
  {
    id: '5',
    name: 'صيانة ونظافة',
    amount: 0,
    category: 'صيانة',
    frequency: 'adhoc',
    isFixed: false,
  },
];

export default function Expenses() {
  const ledger = useStore(state => state.ledger);
  const setLedger = useStore(state => state.setLedger);
  const documents = useStore(state => state.documents);
  const setDocuments = useStore(state => state.setDocuments);
  const isDateLocked = useStore(state => state.isDateLocked);

  // Load templates from localStorage or use defaults
  const [templates, setTemplates] = useState<ExpenseTemplate[]>(() => {
    const saved = localStorage.getItem('younes_expense_templates');
    return saved ? JSON.parse(saved) : DEFAULT_TEMPLATES;
  });

  const [activeTab, setActiveTab] = useState<'list' | 'templates'>('list');
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);

  const [selectedTemplate, setSelectedTemplate] = useState<ExpenseTemplate | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    notes: '',
    date: new Date().toISOString().split('T')[0],
  });

  const [templateForm, setTemplateForm] = useState<Partial<ExpenseTemplate>>({
    name: '',
    amount: 0,
    category: '',
    frequency: 'adhoc',
    isFixed: false,
  });

  const saveTemplates = (newTemplates: ExpenseTemplate[]) => {
    setTemplates(newTemplates);
    localStorage.setItem('younes_expense_templates', JSON.stringify(newTemplates));
  };

  // Expenses from documents
  const expensesList = useMemo(() => {
    return documents
      .filter(d => d.type === 'expense')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [documents]);

  const totalExpenses = useMemo(() => {
    return expensesList.reduce((sum, d) => sum + d.amount, 0);
  }, [expensesList]);

  const handleRecordExpense = () => {
    if (!selectedTemplate || !expenseForm.amount) return;
    const amountNum = Number(expenseForm.amount);

    if (isDateLocked(expenseForm.date)) {
      alert('لا يمكن تسجيل مصروف في تاريخ مقفل محاسبياً.');
      return;
    }

    const docId = `EXP-tmp_${uuid()}`;
    const newDoc: unknown = {
      id: docId,
      type: 'expense',
      date: expenseForm.date,
      amount: amountNum,
      status: 'posted',
      reference: `${selectedTemplate.name} - ${expenseForm.notes}`,
      category: selectedTemplate.category,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: unknown[] = [
      {
        id: `tmp_${uuid()}`,
        date: expenseForm.date,
        account: 'expense',
        debit: amountNum,
        credit: 0,
        description: `مصروف: ${selectedTemplate.name} - ${expenseForm.notes}`,
        documentRef: docId,
      },
      {
        id: `tmp_${uuid()}`,
        date: expenseForm.date,
        account: 'cash',
        debit: 0,
        credit: amountNum,
        description: `سداد مصروف: ${selectedTemplate.name} - ${expenseForm.notes}`,
        documentRef: docId,
      },
    ];

    setLedger([...ledger, ...newLedgerEntries]);
    setIsRecordModalOpen(false);
    setSelectedTemplate(null);
    setExpenseForm({ amount: '', notes: '', date: new Date().toISOString().split('T')[0] });
    alert('تم تسجيل المصروف بنجاح وخصم المبلغ من الصندوق.');
  };

  const handleSaveTemplate = () => {
    if (!templateForm.name || !templateForm.category) return;

    const newTemplate = {
      id: `tmp_${uuid()}`,
      name: templateForm.name,
      amount: Number(templateForm.amount) || 0,
      category: templateForm.category,
      frequency: templateForm.frequency as unknown,
      isFixed: templateForm.isFixed || false,
    };

    saveTemplates([...templates, newTemplate]);
    setIsTemplateModalOpen(false);
    setTemplateForm({ name: '', amount: 0, category: '', frequency: 'adhoc', isFixed: false });
  };

  const handleDeleteTemplate = (id: string) => {
    if (window.confirm('هل أنت متأكد من حذف هذا القالب؟')) {
      saveTemplates(templates.filter(t => t.id !== id));
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto" dir="rtl">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-black flex items-center gap-2 text-slate-800">
            <Receipt className="text-rose-500 w-8 h-8" /> إدارة المصاريف والقوالب
          </h2>
          <p className="text-slate-500 text-sm mt-1">تتبع مصاريفك التشغيلية وأتمتة المتكرر منها</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setIsRecordModalOpen(true)}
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
              {expensesList.map(exp => (
                <tr key={exp.id} className="hover:bg-slate-50">
                  <td className="p-4 text-slate-600 font-mono" dir="ltr">
                    {exp.date}
                  </td>
                  <td className="p-4">
                    <span className="px-3 py-1 bg-rose-50 text-rose-600 rounded-md font-bold text-xs">
                      {(exp as unknown).category || 'عام'}
                    </span>
                  </td>
                  <td className="p-4 font-medium text-slate-800">{(exp as unknown).reference}</td>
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
            {templates.map(tpl => (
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
                    setExpenseForm(prev => ({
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
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">تسجيل مصروف</h3>
              <div className="space-y-4">
                {!selectedTemplate && (
                  <div>
                    <label className="block text-sm font-bold mb-1">اختر قالب سريع (اختياري)</label>
                    <select
                      onChange={e => {
                        const tpl = templates.find(t => t.id === e.target.value);
                        if (tpl) {
                          setSelectedTemplate(tpl);
                          setExpenseForm(prev => ({
                            ...prev,
                            amount: tpl.amount > 0 ? String(tpl.amount) : '',
                          }));
                        }
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    >
                      <option value="">بدون قالب</option>
                      {templates.map(t => (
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
                    onChange={e => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ الصرف</label>
                  <input
                    type="date"
                    value={expenseForm.date}
                    onChange={e => setExpenseForm({ ...expenseForm, date: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold mb-1">البيان / ملاحظات</label>
                  <input
                    type="text"
                    value={expenseForm.notes}
                    onChange={e => setExpenseForm({ ...expenseForm, notes: e.target.value })}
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
                  disabled={!expenseForm.amount || (!selectedTemplate && !expenseForm.notes)}
                  className="flex-1 bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition-colors"
                >
                  تأكيد الخصم من الصندوق
                </button>
                <button
                  onClick={() => setIsRecordModalOpen(false)}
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
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full"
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
                    onChange={e => setTemplateForm({ ...templateForm, name: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">التصنيف المحاسبي *</label>
                  <select
                    value={templateForm.category}
                    onChange={e => setTemplateForm({ ...templateForm, category: e.target.value })}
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
                      onChange={e =>
                        setTemplateForm({ ...templateForm, amount: Number(e.target.value) })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-sm font-bold mb-1">التكرار</label>
                    <select
                      value={templateForm.frequency}
                      onChange={e =>
                        setTemplateForm({ ...templateForm, frequency: e.target.value as unknown })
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
                    onChange={e => setTemplateForm({ ...templateForm, isFixed: e.target.checked })}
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

```


===== FILE: src/modules/Loans/index.tsx (459 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { useStore } from '../../store/useStore';
import { HandCoins, Plus, ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';

import { uuid } from '../../lib/uuid';

export interface Loan {
  id: string;
  employeeName: string;
  issueDate: string;
  totalAmount: number;
  paidAmount: number;
  status: 'active' | 'paid';
  notes: string;
}

export default function Loans() {
  const ledger = useStore(state => state.ledger);
  const setLedger = useStore(state => state.setLedger);
  const documents = useStore(state => state.documents);
  const setDocuments = useStore(state => state.setDocuments);
  const isDateLocked = useStore(state => state.isDateLocked);

  const [loans, setLoans] = useState<Loan[]>(() => {
    const saved = localStorage.getItem('younes_loans');
    return saved ? JSON.parse(saved) : [];
  });

  const saveLoans = (newLoans: Loan[]) => {
    setLoans(newLoans);
    localStorage.setItem('younes_loans', JSON.stringify(newLoans));
  };

  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);

  const [issueForm, setIssueForm] = useState({
    employeeName: '',
    issueDate: new Date().toISOString().split('T')[0],
    amount: '',
    notes: '',
  });

  const [payForm, setPayForm] = useState({
    date: new Date().toISOString().split('T')[0],
    amount: '',
    notes: '',
  });

  const { totalIssued, totalPaid, totalOutstanding } = useMemo(() => {
    return loans.reduce(
      (acc, loan) => ({
        totalIssued: acc.totalIssued + loan.totalAmount,
        totalPaid: acc.totalPaid + loan.paidAmount,
        totalOutstanding: acc.totalOutstanding + (loan.totalAmount - loan.paidAmount),
      }),
      { totalIssued: 0, totalPaid: 0, totalOutstanding: 0 }
    );
  }, [loans]);

  const handleIssueLoan = () => {
    const amountNum = Number(issueForm.amount);
    if (!issueForm.employeeName || amountNum <= 0) return;

    if (isDateLocked(issueForm.issueDate)) {
      alert('لا يمكن منح سلفة في تاريخ مقفل محاسبياً.');
      return;
    }

    const docId = `LNI-tmp_${uuid()}`;
    const newDoc: unknown = {
      id: docId,
      type: 'loan_issue',
      date: issueForm.issueDate,
      amount: amountNum,
      status: 'posted',
      reference: `منح سلفة للموظف: ${issueForm.employeeName}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: unknown[] = [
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
        account: 'cash',
        debit: 0,
        credit: amountNum,
        description: `خروج نقدية لسلفة: ${issueForm.employeeName}`,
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

    saveLoans([...loans, newLoan]);
    setIsIssueModalOpen(false);
    setIssueForm({
      employeeName: '',
      issueDate: new Date().toISOString().split('T')[0],
      amount: '',
      notes: '',
    });
    alert('تم صرف السلفة وخصم المبلغ من الصندوق بنجاح.');
  };

  const handlePayLoan = () => {
    if (!selectedLoan) return;
    const amountNum = Number(payForm.amount);
    if (amountNum <= 0 || amountNum > selectedLoan.totalAmount - selectedLoan.paidAmount) {
      alert('المبلغ غير صحيح أو يتجاوز الرصيد المتبقي.');
      return;
    }

    if (isDateLocked(payForm.date)) {
      alert('لا يمكن تسجيل سداد سلفة في تاريخ مقفل محاسبياً.');
      return;
    }

    const docId = `LNP-tmp_${uuid()}`;
    const newDoc: unknown = {
      id: docId,
      type: 'loan_payment',
      date: payForm.date,
      amount: amountNum,
      status: 'posted',
      reference: `استرداد سلفة من الموظف: ${selectedLoan.employeeName}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: unknown[] = [
      {
        id: `tmp_${uuid()}`,
        date: payForm.date,
        account: 'cash',
        debit: amountNum,
        credit: 0,
        description: `دخول نقدية سداد سلفة: ${selectedLoan.employeeName} - ${payForm.notes}`,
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

    const updatedLoans = loans.map(loan => {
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

    saveLoans(updatedLoans);
    setIsPayModalOpen(false);
    setSelectedLoan(null);
    setPayForm({ date: new Date().toISOString().split('T')[0], amount: '', notes: '' });
    alert('تم تسجيل السداد وإضافة المبلغ للصندوق بنجاح.');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto" dir="rtl">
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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-amber-50 text-amber-500 rounded-2xl flex items-center justify-center shrink-0">
            <ArrowUpRight size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">إجمالي السلف المنصرفة</p>
            <h3 className="text-2xl font-black text-slate-800">{formatDZD(totalIssued)}</h3>
          </div>
        </div>
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-emerald-50 text-emerald-500 rounded-2xl flex items-center justify-center shrink-0">
            <ArrowDownRight size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">السلف المستردة</p>
            <h3 className="text-2xl font-black text-emerald-600">{formatDZD(totalPaid)}</h3>
          </div>
        </div>
        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm flex items-center gap-4">
          <div className="w-14 h-14 bg-rose-50 text-rose-500 rounded-2xl flex items-center justify-center shrink-0">
            <HandCoins size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">الرصيد المتبقي (الذمم)</p>
            <h3 className="text-2xl font-black text-rose-600">{formatDZD(totalOutstanding)}</h3>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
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
            {loans.map(loan => {
              const remaining = loan.totalAmount - loan.paidAmount;
              return (
                <tr key={loan.id} className="hover:bg-slate-50">
                  <td className="p-4 font-bold text-slate-800">{loan.employeeName}</td>
                  <td className="p-4 text-slate-600 font-mono" dir="ltr">
                    {loan.issueDate}
                  </td>
                  <td className="p-4 font-black text-slate-700">{formatDZD(loan.totalAmount)}</td>
                  <td className="p-4 font-bold text-emerald-500">{formatDZD(loan.paidAmount)}</td>
                  <td className="p-4 font-black text-rose-500">{formatDZD(remaining)}</td>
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
                          setPayForm(prev => ({ ...prev, amount: String(remaining) }));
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

      {/* ISSUE LOAN MODAL */}
      <AnimatePresence>
        {isIssueModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full"
              dir="rtl"
            >
              <h3 className="text-lg font-black mb-4">صرف سلفة للموظفين</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold mb-1">اسم الموظف *</label>
                  <input
                    type="text"
                    value={issueForm.employeeName}
                    onChange={e => setIssueForm({ ...issueForm, employeeName: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                    placeholder="مثال: أحمد محمد"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">المبلغ (د.ج) *</label>
                  <input
                    type="number"
                    value={issueForm.amount}
                    onChange={e => setIssueForm({ ...issueForm, amount: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ الصرف *</label>
                  <input
                    type="date"
                    value={issueForm.issueDate}
                    onChange={e => setIssueForm({ ...issueForm, issueDate: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">ملاحظات</label>
                  <input
                    type="text"
                    value={issueForm.notes}
                    onChange={e => setIssueForm({ ...issueForm, notes: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handleIssueLoan}
                  disabled={!issueForm.employeeName || !issueForm.amount}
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
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full"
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
                    onChange={e => setPayForm({ ...payForm, amount: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-lg font-bold text-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">تاريخ السداد *</label>
                  <input
                    type="date"
                    value={payForm.date}
                    onChange={e => setPayForm({ ...payForm, date: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold mb-1">ملاحظات السداد</label>
                  <input
                    type="text"
                    value={payForm.notes}
                    onChange={e => setPayForm({ ...payForm, notes: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
                  />
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handlePayLoan}
                  disabled={!payForm.amount}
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

```
