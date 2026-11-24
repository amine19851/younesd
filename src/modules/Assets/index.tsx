import React, { useState, useMemo } from 'react';
import { useStore, type AppState } from '../../store/useStore';
import { Briefcase, Plus, TrendingDown, ShieldCheck, Settings } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../shared/utils/format';
import type { ErpDocument, LedgerEntry } from '../../shared/types';
import type { FixedAsset } from '../../shared/types/treasury';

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

export default function Assets() {
  const ledger = useStore((state: AppState) => state.ledger) as LedgerEntry[];
  const setLedger = useStore((state: AppState) => state.setLedger);
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const isDateLocked = useStore((state: AppState) => state.isDateLocked);

  const assets = useStore((state: AppState) => state.fixedAssets) as FixedAsset[];
  const setFixedAssets = useStore((state: AppState) => state.setFixedAssets);

  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [assetForm, setAssetForm] = useState({
    name: '',
    category: 'معدات وأجهزة',
    purchaseDate: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
    purchaseValue: '',
    salvageValue: '0',
    usefulLifeMonths: '60',
    paymentSource: 'cash' as PaymentSource,
  });

  const totalAssetsValue = useMemo(
    () => assets.reduce((sum: number, a: FixedAsset) => sum + a.purchaseValue, 0),
    [assets]
  );
  const totalDepreciation = useMemo(
    () => assets.reduce((sum: number, a: FixedAsset) => sum + a.accumulatedDepreciation, 0),
    [assets]
  );
  const netBookValue = totalAssetsValue - totalDepreciation;

  const handleRecordAsset = () => {
    if (isSubmitting) return;
    if (!assetForm.name.trim() || !assetForm.purchaseValue) return;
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

    if (!Number.isFinite(lifeNum) || lifeNum <= 0) {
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
    const source = assetForm.paymentSource;
    const creditAccount = PAYMENT_SOURCE_ACCOUNTS[source];

    const docId = `AST-tmp_${uuid()}`;
    const newDoc: ErpDocument = {
      id: docId,
      type: 'asset_purchase',
      date: assetForm.purchaseDate,
      amount: valueNum,
      status: 'posted',
      reference: `شراء أصل ثابت: ${assetForm.name}`,
    };

    setDocuments([...documents, newDoc]);

    const newLedgerEntries: LedgerEntry[] = [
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
        account: creditAccount,
        debit: 0,
        credit: valueNum,
        description: `سداد قيمة شراء أصل: ${assetForm.name} من ${PAYMENT_SOURCE_LABELS[source]}`,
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
      salvageValue: salvageNum,
      usefulLifeMonths: lifeNum,
      accumulatedDepreciation: 0,
      lastDepreciationDate: assetForm.purchaseDate,
      status: 'active',
    };

    setFixedAssets([...assets, newAsset]);

    enqueue({
      endpoint: '/api/assets',
      method: 'POST',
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

    setIsSubmitting(false);
    setIsRecordModalOpen(false);
    setAssetForm({
      name: '',
      category: 'معدات وأجهزة',
      purchaseDate: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
      purchaseValue: '',
      salvageValue: '0',
      usefulLifeMonths: '60',
      paymentSource: 'cash',
    });
    notify.success('تم تسجيل الأصل بنجاح.');
  };

  const handleRunDepreciation = async () => {
    if (isSubmitting) return;
    const today = new Date().toISOString().split('T')[0] ?? new Date().toISOString();
    if (isDateLocked(today)) {
      notify.warning('اليوم يقع في فترة مقفلة محاسبياً، لا يمكن حساب الإهلاك.');
      return;
    }

    // Build per-asset depreciation deltas
    const depreciationItems: Array<{
      assetId: string;
      depreciationForPeriod: number;
      newAccumulated: number;
      newStatus: 'active' | 'disposed';
    }> = [];

    let totalDepreciationAmount = 0;
    const updatedAssets = assets.map((asset: FixedAsset) => {
      if (asset.status !== 'active') return asset;

      const lastDate = new Date(asset.lastDepreciationDate);
      const currentDate = new Date();
      // Phase-4 fix: use full calendar months (year * 12 + month) for accuracy
      const lastYM = lastDate.getFullYear() * 12 + lastDate.getMonth();
      const nowYM = currentDate.getFullYear() * 12 + currentDate.getMonth();
      const monthsPassed = nowYM - lastYM;

      if (
        monthsPassed > 0 &&
        asset.usefulLifeMonths > 0 &&
        asset.purchaseValue > asset.salvageValue
      ) {
        const depreciableAmount = asset.purchaseValue - asset.salvageValue;
        const monthlyDepreciation = depreciableAmount / asset.usefulLifeMonths;
        // Don't depreciate more than remaining book value; round to whole dinars
        const remainingDepreciable = Math.max(
          0,
          asset.purchaseValue - asset.accumulatedDepreciation - asset.salvageValue
        );
        const rawPeriodDepreciation = Math.round(monthlyDepreciation * monthsPassed);
        const depreciationForPeriod = Math.min(rawPeriodDepreciation, remainingDepreciable);

        if (depreciationForPeriod > 0) {
          const newAccumulated = asset.accumulatedDepreciation + depreciationForPeriod;
          const newStatus: 'active' | 'disposed' =
            newAccumulated >= depreciableAmount ? 'disposed' : 'active';
          totalDepreciationAmount += depreciationForPeriod;
          depreciationItems.push({
            assetId: asset.id,
            depreciationForPeriod,
            newAccumulated,
            newStatus,
          });
          return {
            ...asset,
            accumulatedDepreciation: newAccumulated,
            lastDepreciationDate: today,
            status: newStatus,
          };
        }
      }
      return asset;
    });

    if (totalDepreciationAmount === 0) {
      notify.info('لا توجد إهلاكات مستحقة للأصول المسجلة.');
      return;
    }

    if (
      await notify.confirm(
        `سيتم تسجيل قسط إهلاك بقيمة ${formatDZD(totalDepreciationAmount)} لـ${depreciationItems.length} أصل. هل توافق؟`
      )
    ) {
      setIsSubmitting(true);
      const docId = `DEP-tmp_${uuid()}`;
      const newDoc: ErpDocument = {
        id: docId,
        type: 'depreciation',
        date: today,
        amount: totalDepreciationAmount,
        status: 'posted',
        reference: `إهلاك الأصول الثابتة حتى تاريخ ${today}`,
      };

      setDocuments([...documents, newDoc]);

      const newLedgerEntries: LedgerEntry[] = [
        {
          id: `tmp_${uuid()}`,
          date: today,
          account: 'depreciation_expense',
          debit: totalDepreciationAmount,
          credit: 0,
          description: `مصروف إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
        {
          id: `tmp_${uuid()}`,
          date: today,
          account: 'fixed_assets',
          debit: 0,
          credit: totalDepreciationAmount,
          description: `مجمع إهلاك الأصول الثابتة`,
          documentRef: docId,
        },
      ];

      setLedger([...ledger, ...newLedgerEntries]);
      setFixedAssets(updatedAssets);

      // Phase-4: Send ONE atomic batch request instead of N individual requests
      enqueue({
        endpoint: '/api/assets/depreciation/batch',
        method: 'POST',
        payload: {
          idempotencyKey: docId,
          date: today,
          totalDepreciationAmount,
          items: depreciationItems,
          newDoc,
          entries: newLedgerEntries,
        },
      });

      setIsSubmitting(false);
      notify.success('تم اعتماد الإهلاك بنجاح وتحديث قيمة الأصول.');
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto" dir="rtl">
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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-indigo-50 text-indigo-500 rounded-xl flex items-center justify-center shrink-0">
            <ShieldCheck size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">إجمالي قيمة الأصول</p>
            <h3 className="text-2xl font-black text-slate-800 font-mono tabular-nums">
              {formatDZD(totalAssetsValue)}
            </h3>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-50 text-rose-500 rounded-xl flex items-center justify-center shrink-0">
            <TrendingDown size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">مجمع الإهلاك</p>
            <h3 className="text-2xl font-black text-rose-600 font-mono tabular-nums">
              {formatDZD(totalDepreciation)}
            </h3>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 text-emerald-500 rounded-xl flex items-center justify-center shrink-0">
            <Briefcase size={24} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-500">صافي القيمة الدفترية</p>
            <h3 className="text-2xl font-black text-emerald-600 font-mono tabular-nums">
              {formatDZD(netBookValue)}
            </h3>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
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
              {assets.map((asset: FixedAsset) => {
                const bookVal = asset.purchaseValue - asset.accumulatedDepreciation;
                return (
                  <tr key={asset.id} className="hover:bg-slate-50">
                    <td className="p-4 font-bold text-slate-800">{asset.name}</td>
                    <td className="p-4 text-slate-500">{asset.category}</td>
                    <td className="p-4 text-slate-600 font-mono tabular-nums" dir="ltr">
                      {asset.purchaseDate}
                    </td>
                    <td className="p-4 font-black text-slate-700 font-mono tabular-nums">
                      {formatDZD(asset.purchaseValue)}
                    </td>
                    <td className="p-4 font-medium text-rose-500 font-mono tabular-nums">
                      {formatDZD(asset.accumulatedDepreciation)}
                    </td>
                    <td className="p-4 font-black text-emerald-600 font-mono tabular-nums">
                      {formatDZD(bookVal)}
                    </td>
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
      </div>

      {/* RECORD ASSET MODAL */}
      <AnimatePresence>
        {isRecordModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto"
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
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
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
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold mb-1">التصنيف *</label>
                    <select
                      value={assetForm.category}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setAssetForm({ ...assetForm, category: e.target.value })
                      }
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
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, purchaseValue: e.target.value })
                      }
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
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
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
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setAssetForm({ ...assetForm, salvageValue: e.target.value })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2"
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
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={handleRecordAsset}
                  disabled={isSubmitting || !assetForm.name || !assetForm.purchaseValue}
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
