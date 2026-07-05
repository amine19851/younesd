import React, { useState, useEffect } from 'react';
import { UserPlus, Phone, MapPin, StickyNote, Shield, AlertTriangle } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { Modal } from '../../../../shared/components/Modal';
import toast from 'react-hot-toast';

interface CustomerFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (customer: Partial<Customer>) => void;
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
    }
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (editingCustomer) setForm(editingCustomer);
    else
      setForm({
        name: '',
        phone: '',
        category: 'عادي',
        creditLimit: 10000,
        address: '',
        note: '',
        blacklist: false,
      });
  }, [editingCustomer, isOpen]);

  const handleSave = () => {
    if (!form.name?.trim()) {
      toast.error('الرجاء إدخال اسم الزبون');
      return;
    }
    if (!form.phone?.trim()) {
      toast.error('الرجاء إدخال رقم الهاتف');
      return;
    }
    onSave(form);
    onClose();
  };

  const categories = ['عادي', 'زبون حي', 'VIP', 'تاجر جملة'];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-3 text-slate-800">
          <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
            <UserPlus size={22} />
          </div>
          <span>{isEditing ? 'تعديل بيانات الزبون' : 'إضافة زبون جديد'}</span>
        </div>
      }
    >
      <div className="p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar max-h-[60vh]">
        {/* Name */}
        <div>
          <label className="text-sm font-bold text-slate-600 mb-1.5 block">
            الاسم الكامل <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={form.name || ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((f: Partial<Customer>) => ({ ...f, name: e.target.value }))
            }
            placeholder="مثال: محمد بن عبد الله"
            className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-bold text-slate-800"
          />
        </div>

        {/* Phone + Address Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Phone size={14} /> رقم الهاتف <span className="text-rose-500">*</span>
            </label>
            <input
              type="tel"
              value={form.phone || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, phone: e.target.value }))
              }
              placeholder="07XXXXXXXX"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <MapPin size={14} /> العنوان
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, address: e.target.value }))
              }
              placeholder="حي / مدينة..."
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-semibold text-slate-800"
            />
          </div>
        </div>

        {/* Category + Credit Limit */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">التصنيف</label>
            <select
              value={form.category || 'عادي'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, category: e.target.value }))
              }
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-bold text-slate-800 cursor-pointer"
            >
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Shield size={14} /> سقف الكريدي المسموح (د.ج)
            </label>
            <input
              type="number"
              value={form.creditLimit || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Customer>) => ({ ...f, creditLimit: Number(e.target.value) }))
              }
              placeholder="10000"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
            <StickyNote size={14} /> ملاحظات داخلية
          </label>
          <textarea
            value={form.note || ''}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
              setForm((f: Partial<Customer>) => ({ ...f, note: e.target.value }))
            }
            placeholder="ملاحظة خاصة عن هذا الزبون..."
            rows={2}
            className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-semibold text-slate-800 resize-none custom-scrollbar"
          />
        </div>

        {/* Blacklist Toggle */}
        <label
          className={`flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${form.blacklist ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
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
              إضافة للقائمة السوداء (ممنوع من الكريدي)
            </span>
            <span className="text-xs opacity-80 mt-0.5">
              سيتم منع الزبون من أخذ ديون جديدة إذا تم تفعيل هذا الخيار.
            </span>
          </div>
        </label>
      </div>

      {/* Footer */}
      <div className="p-6 bg-slate-50/80 border-t border-slate-200 flex justify-end gap-3">
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2.5 font-bold bg-transparent text-slate-600 hover:bg-slate-100 rounded-xl transition-all active:scale-95"
        >
          إلغاء
        </button>
        <button
          type="button"
          onClick={handleSave}
          className="px-8 py-2.5 font-bold flex items-center justify-center gap-2 bg-emerald-600 text-white hover:bg-emerald-700 rounded-xl transition-all active:scale-95"
        >
          <UserPlus size={18} />
          {isEditing ? 'حفظ التعديلات' : 'إضافة الزبون'}
        </button>
      </div>
    </Modal>
  );
};
