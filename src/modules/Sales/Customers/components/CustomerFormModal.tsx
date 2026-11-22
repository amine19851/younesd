import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  Phone,
  MapPin,
  StickyNote,
  Shield,
  AlertTriangle,
  Building2,
} from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { Modal } from '../../../../shared/components/Modal';
import { notify } from '../../../../shared/notify';

interface CustomerFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (customer: Partial<Customer>) => Promise<void> | void;
  editingCustomer?: Customer | null;
}

export const CustomerFormModal = ({
  isOpen,
  onClose,
  onSave,
  editingCustomer,
}: CustomerFormModalProps) => {
  const isEditing = !!editingCustomer;
  const [form, setForm] = useState<Partial<Customer>>(
    editingCustomer ?? {
      name: '',
      phone: '',
      category: 'عادي',
      creditLimit: 10000,
      address: '',
      note: '',
      blacklist: false,
      rc: '',
      nif: '',
      nis: '',
      art: '',
    }
  );

  const [showCommercial, setShowCommercial] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (editingCustomer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm(editingCustomer);
      if (
        editingCustomer.category === 'تاجر جملة' ||
        editingCustomer.rc ||
        editingCustomer.nif ||
        editingCustomer.nis ||
        editingCustomer.art
      ) {
        setShowCommercial(true);
      }
    } else {
      setForm({
        name: '',
        phone: '',
        category: 'عادي',
        creditLimit: 10000,
        address: '',
        note: '',
        blacklist: false,
        rc: '',
        nif: '',
        nis: '',
        art: '',
      });
      setShowCommercial(false);
    }
  }, [editingCustomer, isOpen]);

  const handleSave = async () => {
    if (!form.name?.trim()) {
      notify.error('الرجاء إدخال اسم الزبون');
      return;
    }

    const trimmedPhone = form.phone?.trim() || '';
    const payload: Partial<Customer> = {
      ...form,
      name: form.name.trim(),
      phone: trimmedPhone,
      address: form.address?.trim() || '',
      note: form.note?.trim() || '',
      creditLimit:
        form.creditLimit === null
          ? null
          : typeof form.creditLimit === 'number'
            ? Math.max(0, form.creditLimit)
            : 10000,
      rc: form.rc?.trim() || '',
      nif: form.nif?.trim() || '',
      nis: form.nis?.trim() || '',
      art: form.art?.trim() || '',
    };

    try {
      setIsSubmitting(true);
      await onSave(payload);
      onClose();
    } catch {
      // On save failure, keep modal open to prevent data loss
    } finally {
      setIsSubmitting(false);
    }
  };

  const categories = ['عادي', 'زبون حي', 'VIP', 'تاجر جملة'];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-3 text-slate-800 dark:text-slate-100">
          <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
            <UserPlus size={22} />
          </div>
          <span>{isEditing ? 'تعديل بيانات الزبون' : 'إضافة زبون جديد'}</span>
        </div>
      }
    >
      <div className="p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar max-h-[60vh]" dir="rtl">
        {/* Name */}
        <div>
          <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 block">
            الاسم الكامل <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={form.name || ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((f: Partial<Customer>) => ({ ...f, name: e.target.value }))
            }
            placeholder="مثال: محمد بن عبد الله"
            className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-bold text-slate-800 dark:text-slate-100"
          />
        </div>

        {/* Phone + Address Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1">
              <Phone size={14} /> رقم الهاتف (اختياري)
            </label>
            <input
              type="tel"
              value={form.phone || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, phone: e.target.value }))
              }
              placeholder="07XXXXXXXX"
              className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-mono font-bold text-slate-800 dark:text-slate-100 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1">
              <MapPin size={14} /> العنوان
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, address: e.target.value }))
              }
              placeholder="حي / بلدية..."
              className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-semibold text-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Category + Credit Limit */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 block">
              التصنيف
            </label>
            <select
              value={form.category || 'عادي'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                const newCat = e.target.value;
                setForm((f: Partial<Customer>) => ({ ...f, category: newCat }));
                if (newCat === 'تاجر جملة') setShowCommercial(true);
              }}
              className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {categories.map(c => (
                <option key={c} value={c} className="dark:bg-slate-800 dark:text-slate-100">
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1">
              <Shield size={14} /> سقف الائتمان المسموح (د.ج)
            </label>
            <input
              type="number"
              value={form.creditLimit ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({
                  ...f,
                  creditLimit: e.target.value === '' ? null : Number(e.target.value),
                }))
              }
              placeholder="10000"
              className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-mono font-bold text-slate-800 dark:text-slate-100 text-left"
              dir="ltr"
            />
          </div>
        </div>

        {/* Commercial & Tax Details (Expandable) */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowCommercial(!showCommercial)}
            className="flex items-center justify-between w-full text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 transition-colors py-1 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Building2 size={14} /> البيانات الجبائية والتجارية (اختياري - لزبائن الجملة)
            </span>
            <span>{showCommercial ? 'إخفاء ▲' : 'عرض ▼'}</span>
          </button>
          {showCommercial && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 p-3 bg-slate-50/80 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-1 block">
                  السجل التجاري (RC)
                </label>
                <input
                  type="text"
                  value={form.rc || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setForm((f: Partial<Customer>) => ({ ...f, rc: e.target.value }))
                  }
                  placeholder="رقم السجل التجاري..."
                  className="w-full py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-1 block">
                  الرقم الجبائي (NIF)
                </label>
                <input
                  type="text"
                  value={form.nif || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setForm((f: Partial<Customer>) => ({ ...f, nif: e.target.value }))
                  }
                  placeholder="NIF..."
                  className="w-full py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-1 block">
                  رقم الإحصاء (NIS)
                </label>
                <input
                  type="text"
                  value={form.nis || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setForm((f: Partial<Customer>) => ({ ...f, nis: e.target.value }))
                  }
                  placeholder="NIS..."
                  className="w-full py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-1 block">
                  رقم المادة (Article)
                </label>
                <input
                  type="text"
                  value={form.art || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setForm((f: Partial<Customer>) => ({ ...f, art: e.target.value }))
                  }
                  placeholder="Article d'imposition..."
                  className="w-full py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-bold text-slate-800 dark:text-slate-100"
                />
              </div>
            </div>
          )}
        </div>

        {/* Notes */}
        <div>
          <label className="text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1">
            <StickyNote size={14} /> ملاحظات داخلية
          </label>
          <textarea
            value={form.note || ''}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
              setForm((f: Partial<Customer>) => ({ ...f, note: e.target.value }))
            }
            placeholder="ملاحظة خاصة عن هذا الزبون..."
            rows={2}
            className="w-full py-3 px-4 bg-slate-50/50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/40 focus:border-blue-400 dark:focus:border-blue-500 transition-all font-semibold text-slate-800 dark:text-slate-100 resize-none custom-scrollbar"
          />
        </div>

        {/* Blacklist Toggle */}
        <label
          className={`flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${form.blacklist ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/40 text-rose-700 dark:text-rose-300' : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
        >
          <input
            type="checkbox"
            checked={form.blacklist || false}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((f: Partial<Customer>) => ({ ...f, blacklist: e.target.checked }))
            }
            className="w-5 h-5 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="font-bold flex items-center gap-1">
              <AlertTriangle size={16} />
              إضافة للقائمة السوداء (حظر البيع الآجل)
            </span>
            <span className="text-xs opacity-80 mt-0.5">
              سيتم منع الزبون من أخذ ديون جديدة إذا تم تفعيل هذا الخيار.
            </span>
          </div>
        </label>
      </div>

      {/* Footer */}
      <div
        className="p-6 bg-slate-50/80 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-3"
        dir="rtl"
      >
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2.5 font-bold bg-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60 rounded-xl transition-all active:scale-95 cursor-pointer"
        >
          إلغاء
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isSubmitting}
          className="px-8 py-2.5 font-bold flex items-center justify-center gap-2 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all active:scale-95 cursor-pointer"
        >
          <UserPlus size={18} />
          {isSubmitting ? 'جاري الحفظ...' : isEditing ? 'حفظ التعديلات' : 'إضافة الزبون'}
        </button>
      </div>
    </Modal>
  );
};
