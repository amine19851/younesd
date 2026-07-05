import React, { useState, useEffect } from 'react';
import { UserPlus, Phone, MapPin, Building2, Shield } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import toast from 'react-hot-toast';
import type { Supplier } from '../../../../data/procurementTypes';

interface SupplierFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (supplier: Partial<Supplier>) => void;
  editingSupplier?: Supplier | null;
}

export const SupplierFormModal = ({
  isOpen,
  onClose,
  onSave,
  editingSupplier,
}: SupplierFormModalProps) => {
  const isEditing = !!editingSupplier;
  const [form, setForm] = useState<Partial<Supplier>>(
    editingSupplier ?? {
      name: '',
      company: '',
      phone: '',
      category: 'مواد غذائية عامة',
      creditLimit: 500000,
      communicationMethod: 'الهاتف',
      driverName: '',
      paymentTerms: 'دفع نقدي',
    }
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (editingSupplier) setForm(editingSupplier);
    else
      setForm({
        name: '',
        company: '',
        phone: '',
        category: 'مواد غذائية عامة',
        creditLimit: 500000,
        communicationMethod: 'الهاتف',
        driverName: '',
        paymentTerms: 'دفع نقدي',
      });
  }, [editingSupplier, isOpen]);

  const handleSave = () => {
    if (!form.name?.trim()) {
      toast.error('الرجاء إدخال اسم المورد');
      return;
    }
    if (!form.company?.trim()) {
      toast.error('الرجاء إدخال اسم الشركة / العلامة');
      return;
    }
    onSave(form);
    onClose();
  };

  const categories = [
    'مواد غذائية عامة',
    'ألبان وأجبان',
    'لحوم ودواجن',
    'مشروبات وعصائر',
    'منظفات وعناية شخصية',
    'منتجات تجميد',
    'حبوب وبقوليات',
    'أخرى',
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-3 text-slate-800">
          <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
            <UserPlus size={22} />
          </div>
          <span>{isEditing ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}</span>
        </div>
      }
    >
      <div className="p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar max-h-[60vh]">
        {/* Name & Company */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">
              اسم المورد / المندوب <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={form.name || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, name: e.target.value }))
              }
              placeholder="مثال: ياسين صيد"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-bold text-slate-800"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Building2 size={14} /> الشركة / العلامة <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={form.company || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, company: e.target.value }))
              }
              placeholder="مثال: سيفيتال"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-bold text-slate-800"
            />
          </div>
        </div>

        {/* Phone + Category Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Phone size={14} /> رقم الهاتف
            </label>
            <input
              type="tel"
              value={form.phone || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, phone: e.target.value }))
              }
              placeholder="05XXXXXXXX"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">التصنيف</label>
            <select
              value={form.category || 'مواد غذائية عامة'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, category: e.target.value }))
              }
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-bold text-slate-800 cursor-pointer"
            >
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Credit Limit & Address */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Shield size={14} /> سقف الكريدي المسموح (د.ج)
            </label>
            <input
              type="number"
              value={form.creditLimit || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, creditLimit: Number(e.target.value) }))
              }
              placeholder="500000"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <MapPin size={14} /> العنوان (NIF/RC إن وجد)
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, address: e.target.value }))
              }
              placeholder="معلومات إضافية..."
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-slate-800"
            />
          </div>
        </div>

        {/* Additional Edit Fields */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">طريقة التواصل</label>
            <select
              value={form.communicationMethod || 'الهاتف'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setForm((f: Partial<Supplier>) => ({
                  ...f,
                  communicationMethod: e.target.value as Supplier['communicationMethod'],
                }))
              }
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-bold text-slate-800 cursor-pointer"
            >
              {['الهاتف', 'الواتساب', 'عبر السائق', 'الإيميل'].map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">
              السائق / التوصيل
            </label>
            <input
              type="text"
              value={form.driverName || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, driverName: e.target.value }))
              }
              placeholder="اسم السائق..."
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-slate-800"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">شروط الدفع</label>
            <input
              type="text"
              value={form.paymentTerms || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, paymentTerms: e.target.value }))
              }
              placeholder="مثال: دفع نقدي"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-slate-800"
            />
          </div>
        </div>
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
          className="px-8 py-2.5 font-bold flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition-all active:scale-95"
        >
          <UserPlus size={18} />
          {isEditing ? 'حفظ التعديلات' : 'إضافة المورد'}
        </button>
      </div>
    </Modal>
  );
};
