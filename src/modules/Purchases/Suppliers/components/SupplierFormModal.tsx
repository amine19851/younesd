import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  Phone,
  MapPin,
  Building2,
  Shield,
  Truck,
  FileSpreadsheet,
  FileText,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { notify } from '../../../../shared/notify';
import type { Supplier } from '../../../../data/procurementTypes';

interface SupplierFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (supplier: Partial<Supplier>) => void;
  editingSupplier?: Supplier | null;
}

const defaultFormState: Partial<Supplier> = {
  name: '',
  company: '',
  phone: '',
  phoneSecondary: '',
  category: 'مواد غذائية عامة',
  creditLimit: 500000,
  communicationMethod: 'الهاتف',
  driverName: '',
  driverPlate: '',
  paymentTerms: 'دفع نقدي',
  address: '',
  nif: '',
  rc: '',
  nis: '',
  articleNo: '',
  ccp: '',
  rib: '',
  internalNotes: '',
};

export const SupplierFormModal = ({
  isOpen,
  onClose,
  onSave,
  editingSupplier,
}: SupplierFormModalProps) => {
  const isEditing = !!editingSupplier;

  const [form, setForm] = useState<Partial<Supplier>>(editingSupplier ?? defaultFormState);
  const [showFiscalSection, setShowFiscalSection] = useState(false);

  useEffect(() => {
    if (editingSupplier) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm({ ...defaultFormState, ...editingSupplier });
      // إذا كان المورد يحتوي على بيانات جبائية، نفتح القسم تلقائياً
      if (
        editingSupplier.nif ||
        editingSupplier.rc ||
        editingSupplier.nis ||
        editingSupplier.ccp ||
        editingSupplier.rib
      ) {
        setShowFiscalSection(true);
      }
    } else {
      setForm(defaultFormState);
      setShowFiscalSection(false);
    }
  }, [editingSupplier, isOpen]);

  const handleSave = () => {
    if (!form.name?.trim()) {
      notify.error('الرجاء إدخال اسم المورد أو المندوب');
      return;
    }
    if (!form.company?.trim()) {
      notify.error('الرجاء إدخال اسم الشركة أو العلامة التجارية');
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
    'منتجات تجميل',
    'حبوب وبقوليات',
    'تجهيزات ومعدات',
    'أخرى',
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-3xl"
      title={
        <div className="flex items-center gap-3 text-slate-800">
          <div className="p-2.5 rounded-2xl bg-indigo-50 text-indigo-600 shadow-sm">
            <UserPlus size={22} />
          </div>
          <div>
            <span className="font-bold text-base sm:text-lg block">
              {isEditing ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}
            </span>
            <span className="text-xs text-slate-500 font-normal">
              إدارة بيانات الموردين والموزعين والشاحنات في السوق الجزائري
            </span>
          </div>
        </div>
      }
    >
      <div
        className="p-5 sm:p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar max-h-[70vh]"
        dir="rtl"
      >
        {/* القسم الأول: البيانات الأساسية */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 block">
              اسم المورد / المندوب <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={form.name || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, name: e.target.value }))
              }
              placeholder="مثال: ياسين بن علي"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-bold text-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Building2 size={14} className="text-indigo-500" />
              <span>الشركة / العلامة التجارية</span> <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={form.company || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, company: e.target.value }))
              }
              placeholder="مثال: سيفيتال Cevital"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-bold text-slate-800 text-sm"
            />
          </div>
        </div>

        {/* أرقام الهواتف والتصنيف */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Phone size={14} className="text-emerald-500" />
              <span>الهاتف الرئيسي</span>
            </label>
            <input
              type="tel"
              value={form.phone || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, phone: e.target.value }))
              }
              placeholder="05XXXXXXXX"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-mono font-bold text-slate-800 text-left text-sm"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Phone size={14} className="text-slate-400" />
              <span>هاتف إضافي / السائق</span>
            </label>
            <input
              type="tel"
              value={form.phoneSecondary || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, phoneSecondary: e.target.value }))
              }
              placeholder="06XXXXXXXX"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-mono font-bold text-slate-800 text-left text-sm"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 block">التصنيف</label>
            <select
              value={form.category || 'مواد غذائية عامة'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, category: e.target.value }))
              }
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-bold text-slate-800 cursor-pointer text-sm"
            >
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* سقف الائتمان والعنوان وشروط الدفع */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Shield size={14} className="text-amber-500" />
              <span>سقف الكريدي المسموح (د.ج)</span>
            </label>
            <input
              type="number"
              value={form.creditLimit ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, creditLimit: Number(e.target.value) }))
              }
              placeholder="500000"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-mono font-bold text-slate-800 text-left text-sm"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <MapPin size={14} className="text-rose-500" />
              <span>العنوان / المنطقة التجارية</span>
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, address: e.target.value }))
              }
              placeholder="مثال: المنطقة الصناعية الرويبة"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-medium text-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-600 mb-1.5 block">
              شروط الدفع والتسديد
            </label>
            <input
              type="text"
              value={form.paymentTerms || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setForm((f: Partial<Supplier>) => ({ ...f, paymentTerms: e.target.value }))
              }
              placeholder="مثال: دفع نقدي عند التسليم / بعد 30 يوم"
              className="w-full py-2.5 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-medium text-slate-800 text-sm"
            />
          </div>
        </div>

        {/* القسم الثاني: بيانات السائق وشاحنة التوزيع (Logistics) */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-slate-700 font-bold text-xs">
            <Truck size={16} className="text-indigo-600" />
            <span>بيانات شاحنة التوزيع وسائق التسليم (Livreur)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1 block">
                اسم السائق / الموزع
              </label>
              <input
                type="text"
                value={form.driverName || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setForm((f: Partial<Supplier>) => ({ ...f, driverName: e.target.value }))
                }
                placeholder="مثال: عمي السعيد"
                className="w-full py-2 px-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1 block">
                رقم لوحة الشاحنة (Matricule)
              </label>
              <input
                type="text"
                value={form.driverPlate || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setForm((f: Partial<Supplier>) => ({ ...f, driverPlate: e.target.value }))
                }
                placeholder="مثال: 01452-320-16"
                className="w-full py-2 px-3 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 text-left"
                dir="ltr"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1 block">
                وسيلة التواصل المفضلة
              </label>
              <select
                value={form.communicationMethod || 'الهاتف'}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setForm((f: Partial<Supplier>) => ({
                    ...f,
                    communicationMethod: e.target.value as Supplier['communicationMethod'],
                  }))
                }
                className="w-full py-2 px-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {['الهاتف', 'الواتساب', 'عبر السائق', 'الإيميل'].map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* القسم الثالث: البيانات الجبائية والبنكية (Fiscal & Banking Info) */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setShowFiscalSection(!showFiscalSection)}
            className="w-full p-3.5 bg-slate-50/80 hover:bg-slate-100 text-slate-700 flex items-center justify-between text-xs font-bold transition-colors"
          >
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={16} className="text-teal-600" />
              <span>البيانات الجبائية والبنكية الرسمية (NIF / RC / NIS / CCP / RIB)</span>
              <span className="text-[10px] text-slate-400 font-normal mr-1">
                (اختياري للفوترة والمطابقة)
              </span>
            </div>
            {showFiscalSection ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>

          {showFiscalSection && (
            <div className="p-4 space-y-3 bg-white border-t border-slate-100 animate-fadeIn">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    رقم السجل التجاري (RC)
                  </label>
                  <input
                    type="text"
                    value={form.rc || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, rc: e.target.value }))
                    }
                    placeholder="مثال: 16/00-1234567B18"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    المعرف الجبائي (NIF)
                  </label>
                  <input
                    type="text"
                    value={form.nif || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, nif: e.target.value }))
                    }
                    placeholder="مثال: 001216012345678"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    رقم التعريف الإحصائي (NIS)
                  </label>
                  <input
                    type="text"
                    value={form.nis || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, nis: e.target.value }))
                    }
                    placeholder="مثال: 00121601234"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    رقم المادة (Article)
                  </label>
                  <input
                    type="text"
                    value={form.articleNo || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, articleNo: e.target.value }))
                    }
                    placeholder="مثال: 16123456789"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    رقم الحساب البريدي (CCP)
                  </label>
                  <input
                    type="text"
                    value={form.ccp || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, ccp: e.target.value }))
                    }
                    placeholder="مثال: 0012345678 Clé 99"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1 block">
                    رقم الحساب البنكي (RIB)
                  </label>
                  <input
                    type="text"
                    value={form.rib || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f: Partial<Supplier>) => ({ ...f, rib: e.target.value }))
                    }
                    placeholder="مثال: 002 00123 1234567890 12"
                    className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left"
                    dir="ltr"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ملاحظات داخلية */}
        <div>
          <label className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
            <FileText size={14} className="text-slate-400" />
            <span>ملاحظات داخلية حول المورد (خاصة بالإدارة)</span>
          </label>
          <textarea
            rows={2}
            value={form.internalNotes || ''}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
              setForm((f: Partial<Supplier>) => ({ ...f, internalNotes: e.target.value }))
            }
            placeholder="مواعيد التوزيع، جودة البضاعة، شروط إرجاع التالف، خصومات الكمية..."
            className="w-full py-2 px-3.5 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-medium text-slate-800 text-xs resize-none"
          />
        </div>
      </div>

      {/* Footer */}
      <div
        className="p-4 sm:p-5 bg-slate-50/80 border-t border-slate-200 flex justify-end gap-3"
        dir="rtl"
      >
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2 font-bold text-xs sm:text-sm bg-transparent text-slate-600 hover:bg-slate-200/60 rounded-xl transition-all"
        >
          إلغاء
        </button>
        <button
          type="button"
          onClick={handleSave}
          className="px-6 py-2 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md shadow-indigo-100 transition-all active:scale-95"
        >
          <UserPlus size={16} />
          {isEditing ? 'حفظ التعديلات' : 'إضافة المورد'}
        </button>
      </div>
    </Modal>
  );
};
