

===== FILE: src/modules/Purchases/Suppliers/components/OCR/OCRQueueSidebar.tsx (116 lines) =====
```typescript
import React from 'react';
import { Layers, UploadCloud } from 'lucide-react';
import type { QueueItem, EnhanceMode } from '../../utils/ocrParser';

interface OCRQueueSidebarProps {
  invoiceQueue: QueueItem[];
  ocrProgress: number;
  enhanceMode: EnhanceMode;
  setEnhanceMode: (mode: EnhanceMode) => void;
  fileInputRef: React.RefObject<HTMLInputElement>;
  handleFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  setPreviewImageUrl: (url: string | null) => void;
  setSelectedFile: (name: string | null) => void;
}

export function OCRQueueSidebar({
  invoiceQueue,
  ocrProgress,
  enhanceMode,
  setEnhanceMode,
  fileInputRef,
  handleFileSelect,
  setPreviewImageUrl,
  setSelectedFile,
}: OCRQueueSidebarProps) {
  return (
    <div className="lg:col-span-1 border border-slate-200 bg-white rounded-3xl p-5 shadow-sm flex flex-col h-full">
      <h4 className="font-black text-sm text-slate-800 flex items-center gap-2 mb-4">
        <Layers className="w-5 h-5 text-indigo-600" />
        طابور الفواتير
      </h4>

      <div className="space-y-3 flex-1 overflow-y-auto">
        {invoiceQueue.length === 0 ? (
          <div className="text-center p-6 border border-dashed border-slate-200 rounded-2xl bg-slate-50">
            <p className="text-xs text-slate-500 font-medium">لا توجد فواتير</p>
          </div>
        ) : (
          invoiceQueue.map(inv => (
            <div
              key={inv.id}
              onClick={() => {
                if (inv.status === 'done' && inv.imageUrl) {
                  setPreviewImageUrl(inv.imageUrl);
                  setSelectedFile(inv.name);
                }
              }}
              className={`p-3 rounded-xl border cursor-pointer transition-all ${inv.status === 'processing' ? 'bg-indigo-50 border-indigo-200' : inv.status === 'done' ? 'bg-emerald-50 border-emerald-200 hover:shadow-md' : inv.status === 'error' ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200'}`}
            >
              <p className="text-xs font-bold text-slate-700 truncate">{inv.name}</p>
              <div className="flex justify-between items-center mt-2">
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${inv.status === 'processing' ? 'bg-indigo-200 text-indigo-800 animate-pulse' : inv.status === 'done' ? 'bg-emerald-200 text-emerald-800' : inv.status === 'error' ? 'bg-rose-200 text-rose-800' : 'bg-slate-200 text-slate-600'}`}
                >
                  {inv.status === 'processing'
                    ? 'جاري القراءة...'
                    : inv.status === 'done'
                      ? 'مكتمل'
                      : inv.status === 'error'
                        ? 'خطأ'
                        : 'في الانتظار'}
                </span>
              </div>
              {inv.status === 'processing' && (
                <div className="w-full bg-indigo-100 h-1.5 rounded-full mt-2 overflow-hidden">
                  <div
                    className="bg-indigo-500 h-full rounded-full transition-all duration-300"
                    style={{ width: `${ocrProgress}%` }}
                  />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="mt-4 pt-4 border-t border-slate-100 space-y-2">
        <p className="text-[10px] font-bold text-slate-500 mb-1">فلتر المعالجة المسبقة:</p>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['grayscale', 'رمادي'],
              ['highContrast', 'تباين عالي'],
              ['binarize', 'أبيض/أسود'],
              ['none', 'بدون'],
            ] as [EnhanceMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setEnhanceMode(mode)}
              className={`text-[10px] py-1.5 rounded-lg font-bold transition-colors ${enhanceMode === mode ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <label className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors">
          <UploadCloud className="w-4 h-4" />
          رفع صورة فاتورة
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={handleFileSelect}
            multiple
          />
        </label>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/components/OCR/OCRViewer.tsx (135 lines) =====
```typescript
import React, { useState } from 'react';
import { Image, ZoomOut, ZoomIn, FileText, MessageSquare, Send } from 'lucide-react';
import { getAssetUrl } from '../../../../../api/client';

interface OCRViewerProps {
  previewImageUrl: string | null;
  totalAmount: number;
  totalExtracted: number;
  newCount: number;
  hikeCount: number;
  avgConfidence: number;
  detectedSupplierName?: string;
  invoiceNumber?: string;
}

export function OCRViewer({
  previewImageUrl,
  totalAmount,
  totalExtracted,
  newCount,
  hikeCount,
  avgConfidence,
  detectedSupplierName,
  invoiceNumber,
}: OCRViewerProps) {
  const [imageZoom, setImageZoom] = useState(1);
  const [chatMessages, setChatMessages] = useState<{ role: string; text: string }[]>([]);
  const [chatInput, setChatInput] = useState('');

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    setChatMessages([...chatMessages, { role: 'user', text: chatInput }]);
    setChatInput('');
    setTimeout(() => {
      setChatMessages(prev => [
        ...prev,
        {
          role: 'ai',
          text:
            `حسب الفاتورة المقروءة: الإجمالي ${totalAmount.toLocaleString()} دج، ${totalExtracted} منتج، ${newCount} جديد، ${hikeCount} ارتفاع سعر. متوسط الثقة ${avgConfidence}%.` +
            (detectedSupplierName ? ` المورد: ${detectedSupplierName}` : '') +
            (invoiceNumber ? ` رقم الفاتورة: ${invoiceNumber}` : ''),
        },
      ]);
    }, 500);
  };

  return (
    <div className="xl:col-span-1 space-y-6 flex flex-col">
      {/* Image Preview */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 shadow-sm flex flex-col h-72 relative overflow-hidden">
        <div className="flex justify-between items-center mb-3">
          <h4 className="font-black text-xs text-slate-800 flex items-center gap-1.5">
            <Image className="w-4 h-4 text-indigo-500" /> المستند الأصلي
          </h4>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setImageZoom(z => Math.max(0.5, z - 0.25))}
              className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5 text-slate-600" />
            </button>
            <span className="text-[10px] font-mono font-bold text-slate-500 w-8 text-center">
              {Math.round(imageZoom * 100)}%
            </span>
            <button
              onClick={() => setImageZoom(z => Math.min(3, z + 0.25))}
              className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5 text-slate-600" />
            </button>
          </div>
        </div>
        <div className="flex-1 bg-slate-100 rounded-2xl border border-slate-200 overflow-auto relative">
          {previewImageUrl ? (
            <img
              src={getAssetUrl(previewImageUrl)}
              alt="فاتورة أصلية"
              className="transition-transform duration-200 origin-top-right"
              style={{
                transform: `scale(${imageZoom})`,
                maxWidth: imageZoom <= 1 ? '100%' : 'none',
              }}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-slate-400">
              <FileText className="w-8 h-8" />
            </div>
          )}
        </div>
      </div>

      {/* Chat */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm flex-1 flex flex-col min-h-[280px]">
        <div className="bg-indigo-50 border-b border-indigo-100 p-4 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-indigo-600" />
          <h4 className="font-black text-xs text-indigo-900">اسأل عن الفاتورة</h4>
        </div>
        <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-50/50">
          <div className="bg-indigo-100/50 text-indigo-800 p-3 rounded-xl rounded-tr-none text-xs font-medium w-5/6 shadow-sm border border-indigo-100">
            مرحباً! يمكنك سؤالي عن تفاصيل الفاتورة.
          </div>
          {chatMessages.map((msg, i) => (
            <div
              key={i}
              className={`p-3 rounded-xl text-xs font-medium w-5/6 shadow-sm border ${msg.role === 'user' ? 'bg-indigo-600 text-white rounded-tl-none self-end mr-auto border-indigo-700' : 'bg-indigo-100/50 text-indigo-800 rounded-tr-none border-indigo-100'}`}
            >
              {msg.text}
            </div>
          ))}
        </div>
        <form
          onSubmit={handleSendChat}
          className="p-3 border-t border-slate-100 bg-white flex gap-2"
        >
          <input
            type="text"
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            placeholder="اسأل هنا..."
            className="flex-1 bg-slate-100 border border-slate-200 rounded-xl px-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-semibold"
          />
          <button
            type="submit"
            className="w-9 h-9 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl flex items-center justify-center transition-colors shadow-md shadow-indigo-200"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/components/SupplierFormModal.tsx (237 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { UserPlus, Phone, MapPin, Building2, Shield } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { Button } from '../../../../shared/components/ui/Button';
import toast from 'react-hot-toast';
import type { Supplier } from '../../../../data/procurementTypes';

interface SupplierFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (supplier: Partial<Supplier>) => void;
  editingSupplier?: Supplier | null;
}

export const SupplierFormModal: React.FC<SupplierFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingSupplier,
}) => {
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
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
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
              onChange={e => setForm(f => ({ ...f, company: e.target.value }))}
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
              onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
              placeholder="05XXXXXXXX"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">التصنيف</label>
            <select
              value={form.category || 'مواد غذائية عامة'}
              onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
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
              onChange={e => setForm(f => ({ ...f, creditLimit: Number(e.target.value) }))}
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
              onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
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
              onChange={e =>
                setForm(f => ({ ...f, communicationMethod: e.target.value as unknown }))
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
              onChange={e => setForm(f => ({ ...f, driverName: e.target.value }))}
              placeholder="اسم السائق..."
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-slate-800"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">شروط الدفع</label>
            <input
              type="text"
              value={form.paymentTerms || ''}
              onChange={e => setForm(f => ({ ...f, paymentTerms: e.target.value }))}
              placeholder="مثال: دفع نقدي"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-slate-800"
            />
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="p-6 bg-slate-50/80 border-t border-slate-200 flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose} className="px-6 font-bold">
          إلغاء
        </Button>
        <Button
          variant="primary"
          onClick={handleSave}
          className="px-8 font-bold flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          <UserPlus size={18} />
          {isEditing ? 'حفظ التعديلات' : 'إضافة المورد'}
        </Button>
      </div>
    </Modal>
  );
};

```


===== FILE: src/modules/Purchases/Suppliers/components/SupplierProfile.tsx (170 lines) =====
```typescript
import React from 'react';
import { Edit, FileText, DollarSign, Phone, Mail, MapPin } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import type { AgingBuckets, LedgerDocument } from '../utils/supplierLedger';
import type { Supplier } from '../../../../data/procurementTypes';

interface Props {
  supplier: Supplier;
  balance: number;
  aging: AgingBuckets;
  recentDocs: LedgerDocument[];
  onEdit: () => void;
  onViewStatement: () => void;
  onMakePayment: () => void;
}

const Field = ({ label, value }: { label: string; value?: string }) => (
  <div className="flex flex-col">
    <span className="text-gray-500 text-xs">{label}</span>
    <span className="font-medium text-sm">{value || '—'}</span>
  </div>
);

export default function SupplierProfile({
  supplier,
  balance,
  aging,
  recentDocs,
  onEdit,
  onViewStatement,
  onMakePayment,
}: Props) {
  const limit = supplier.creditLimit ?? 0;
  const usage = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;
  const overdue = aging.d90_plus > 0;

  return (
    <div dir="rtl" className="space-y-4">
      {/* الرأس */}
      <div className="flex items-center justify-between rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-indigo-100 text-xl font-bold text-indigo-600">
            {supplier.name.charAt(0)}
          </div>
          <div>
            <h2 className="text-lg font-bold text-gray-900">{supplier.name}</h2>
            <p className="text-sm text-gray-500">{supplier.category || 'مورد'}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onMakePayment}
            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white hover:bg-emerald-700 transition-colors"
          >
            <DollarSign size={16} /> تسجيل دفعة
          </button>
          <button
            onClick={onViewStatement}
            className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white hover:bg-indigo-700 transition-colors"
          >
            <FileText size={16} /> كشف الحساب
          </button>
          <button
            onClick={onEdit}
            className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            <Edit size={16} /> تعديل
          </button>
        </div>
      </div>

      {/* الدين + استهلاك السقف */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div
          className={`rounded-2xl p-5 shadow-sm border ${overdue ? 'bg-red-50 border-red-100' : 'bg-white border-slate-100'}`}
        >
          <p className="text-sm text-gray-500">الرصيد المستحق</p>
          <p
            className={`mt-1 text-2xl font-bold ${balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZD(balance)}
          </p>
          {overdue && (
            <p className="mt-1 text-xs font-medium text-red-500">⚠ يوجد متأخر أكثر من 90 يومًا</p>
          )}
        </div>
        <div className="col-span-2 rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <div className="mb-2 flex justify-between text-sm">
            <span className="text-gray-600 font-medium">استهلاك سقف الائتمان</span>
            <span className="font-mono text-gray-800 font-bold">
              {limit > 0 ? `${formatDZD(balance)} / ${formatDZD(limit)}` : 'بلا سقف'}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 mt-3">
            <div
              className={`h-full rounded-full transition-all duration-500 ${usage >= 90 ? 'bg-red-500' : usage >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              style={{ width: `${usage}%` }}
            />
          </div>
        </div>
      </div>

      {/* الاتصال + البيانات الجبائية */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">معلومات الاتصال</h3>
          <div className="space-y-3 text-sm text-gray-700 pt-1">
            <p className="flex items-center gap-3">
              <Phone size={16} className="text-indigo-400" /> {supplier.phone || '—'}
            </p>
            <p className="flex items-center gap-3">
              <Mail size={16} className="text-indigo-400" /> {supplier.email || '—'}
            </p>
            <p className="flex items-center gap-3">
              <MapPin size={16} className="text-indigo-400" /> {supplier.address || '—'}
            </p>
          </div>
        </div>
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">البيانات الجبائية</h3>
          <div className="grid grid-cols-2 gap-4 pt-1">
            <Field label="NIF" value={supplier.nif} />
            <Field label="RC" value={supplier.rc} />
            <Field label="NIS" value={supplier.nis} />
            <Field label="CCP" value={supplier.ccp} />
            <Field label="RIB" value={supplier.rib} />
          </div>
        </div>
      </div>

      {/* ملاحظات */}
      {supplier.internalNotes && (
        <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800 border border-amber-100 shadow-sm">
          <span className="font-bold block mb-1">ملاحظات:</span>
          {supplier.internalNotes}
        </div>
      )}

      {/* آخر الحركات */}
      <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">آخر الحركات</h3>
        {recentDocs.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center">لا توجد حركات مسجلة بعد.</p>
        ) : (
          <ul className="divide-y divide-slate-50">
            {recentDocs.slice(0, 5).map(d => (
              <li
                key={d.id}
                className="flex items-center justify-between py-3 text-sm hover:bg-slate-50/50 px-2 rounded-lg transition-colors"
              >
                <div className="flex flex-col">
                  <span className="font-bold text-slate-700">{d.label ?? d.ref ?? d.type}</span>
                  <span className="text-xs text-slate-400">
                    {new Date(d.date).toLocaleDateString('fr-DZ')}
                  </span>
                </div>
                <span
                  className={`font-mono font-bold ${d.type === 'payment' ? 'text-emerald-600' : 'text-slate-700'}`}
                >
                  {formatDZD(d.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/components/SupplierStatement.tsx (119 lines) =====
```typescript
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import type { SupplierStatement } from '../utils/supplierLedger';

const kindLabel: Record<string, string> = {
  invoice: 'فاتورة',
  payment: 'دفعة',
  return: 'مرتجع',
  opening_balance: 'رصيد افتتاحي',
};

export default function SupplierStatementView({
  statement,
  supplierName,
  onBack,
}: {
  statement: SupplierStatement;
  supplierName: string;
  onBack: () => void;
}) {
  const { rows, totalDebt, aging } = statement;

  const cards = [
    { k: '0-30 يوم', v: aging.d0_30, c: 'text-emerald-600' },
    { k: '31-60 يوم', v: aging.d31_60, c: 'text-amber-600' },
    { k: '61-90 يوم', v: aging.d61_90, c: 'text-orange-600' },
    { k: 'أكثر من 90', v: aging.d90_plus, c: 'text-red-600' },
  ];

  return (
    <div dir="rtl" className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-900">كشف حساب — {supplierName}</h2>
        <button
          onClick={onBack}
          className="flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 transition-colors"
        >
          رجوع <ArrowRight size={16} />
        </button>
      </div>

      {/* تقادم الديون */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map(c => (
          <div
            key={c.k}
            className="rounded-2xl bg-white p-4 shadow-sm border border-slate-100 flex flex-col justify-center items-center"
          >
            <p className="text-xs font-bold text-gray-500">{c.k}</p>
            <p className={`mt-1 text-lg font-mono font-black ${c.c}`}>{formatDZD(c.v)}</p>
          </div>
        ))}
      </div>

      {/* الدفتر */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm border border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 text-gray-500 border-b border-slate-100">
              <tr>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">البيان</th>
                <th className="p-4 font-bold">المبلغ</th>
                <th className="p-4 font-bold">الرصيد بعد الحركة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-gray-400">
                    لا توجد حركات مسجلة
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const isPositive =
                    r.kind === 'invoice' || r.kind === ('opening_balance' as unknown);
                  return (
                    <tr key={`${r.id}-${i}`} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-4 font-mono text-gray-600">
                        {new Date(r.date).toLocaleDateString('fr-DZ')}
                      </td>
                      <td className="p-4">
                        <span className="font-bold text-gray-700">{r.label}</span>
                        <span className="text-xs text-gray-400 mr-2">
                          ({kindLabel[r.kind] || r.kind})
                        </span>
                      </td>
                      <td
                        className={`p-4 font-mono font-bold ${isPositive ? 'text-rose-600' : 'text-emerald-600'}`}
                      >
                        {isPositive ? '+' : '-'}
                        {formatDZD(Math.abs(r.amount))}
                      </td>
                      <td className="p-4 font-mono font-bold text-indigo-700 bg-indigo-50/30">
                        {formatDZD(r.runningBalance)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-slate-50 p-5 flex justify-between items-center border-t border-slate-100">
          <span className="font-bold text-gray-700">الرصيد النهائي المستحق:</span>
          <span
            className={`text-xl font-mono font-black ${totalDebt > 0 ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZD(totalDebt)}
          </span>
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/hooks/useMigrateSupplierRefs.ts (39 lines) =====
```typescript
import { useEffect, useRef } from 'react';
import { useStore } from '../../../../store/useStore';
import { migrateDocumentSupplierIds } from '../utils/supplierMigration';

// يعمل مرّة واحدة بعد hydration؛ يملأ supplierId على المستندات القديمة ويحفظها.
export function useMigrateSupplierRefs() {
  const isHydrated = useStore(s => s.isHydrated);
  const done = useRef(false);

  useEffect(() => {
    if (!isHydrated || done.current) return;
    const st = useStore.getState();
    const docs = st.documents ?? [];
    const needs = docs.some(
      (d: unknown) => (d.supplierId == null || d.supplierId === '') && d.supplierName
    );

    if (!needs) {
      done.current = true;
      return;
    }

    const res = migrateDocumentSupplierIds(docs, st.suppliers ?? []);
    if (res.changed > 0 && typeof st.setDocuments === 'function') {
      st.setDocuments(res.migrated as unknown);
    }

    if (res.ambiguousNames.length || res.unmatchedNames.length) {
      console.warn(
        '[migration] مستندات بحاجة مراجعة يدوية:',
        res.ambiguousNames,
        res.unmatchedNames
      );
    }

    done.current = true;
  }, [isHydrated]);
}

```


===== FILE: src/modules/Purchases/Suppliers/hooks/useOCRInvoices.ts (364 lines) =====
```typescript
import { logger } from '../../../../shared/utils/logger';
import { useState, useRef } from 'react';
import { useStore } from '../../../../store/useStore';
import {
  type OCRProduct,
  type QueueItem,
  type InvoiceMeta,
  type EnhanceMode,
  preprocessImage,
  parseInvoiceText,
} from '../utils/ocrParser';
import * as pdfjsLib from 'pdfjs-dist';
import Tesseract from 'tesseract.js';

import { uuid } from '../../../../lib/uuid';
import { getApiBase } from '../../../../api/client';

export function useOCRInvoices() {
  const products = useStore(state => state.products);
  const suppliers = useStore(state => state.suppliers);
  const supplierInvoices = useStore(state => state.supplierInvoices);
  const ingestOcrInvoice = useStore(state => state.ingestOcrInvoice);
  const draftInvoices = useStore(state => state.draftInvoices);
  const setDraftInvoices = useStore(state => state.setDraftInvoices);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [ocrExtractedProducts, setOcrExtractedProducts] = useState<OCRProduct[]>([]);
  const [invoiceQueue, setInvoiceQueue] = useState<QueueItem[]>([]);
  const [detectedSupplier, setDetectedSupplier] = useState<{
    name: string;
    nif: string;
    isVerified: boolean;
  } | null>(null);
  const [filter, setFilter] = useState<'all' | 'review' | 'new' | 'hike'>('all');

  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatus, setOcrStatus] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [rawOcrText, setRawOcrText] = useState<string>('');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [enhanceMode, setEnhanceMode] = useState<EnhanceMode>('grayscale');
  const [useGemini, setUseGemini] = useState<boolean>(true);
  const [invoiceMeta, setInvoiceMeta] = useState<InvoiceMeta>({
    invoiceNumber: '',
    invoiceDate: '',
    subtotal: 0,
    tva: 0,
    totalTTC: 0,
  });
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const compressImage = (file: File, maxWidth = 1600): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = event => {
        if (file.type === 'application/pdf') {
          resolve(event.target?.result as string);
          return;
        }
        const img = new window.Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.onerror = error => reject(error);
      };
      reader.onerror = error => reject(error);
    });
  };

  const addFileToQueue = (file: File) => {
    const imageUrl = URL.createObjectURL(file);
    const newItem: QueueItem = {
      id: `tmp_${uuid()}`,
      name: file.name,
      status: 'pending',
      file,
      imageUrl,
    };
    setInvoiceQueue(prev => [...prev, newItem]);
  };

  const processInvoice = async (item: QueueItem, mode: EnhanceMode) => {
    if (!item.file) return;
    setIsProcessing(true);
    setSelectedFile(item.name);
    setPreviewImageUrl(item.imageUrl || null);
    setOcrProgress(0);
    setOcrStatus(useGemini ? 'جاري تجهيز الصورة للذكاء الاصطناعي...' : 'معالجة الصورة مسبقاً...');
    setOcrExtractedProducts([]);
    setDetectedSupplier(null);
    setRawOcrText('');
    setCurrentFile(item.file);
    setInvoiceMeta({ invoiceNumber: '', invoiceDate: '', subtotal: 0, tva: 0, totalTTC: 0 });
    setInvoiceQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'processing' } : q)));

    try {
      if (useGemini) {
        setOcrProgress(20);
        setOcrStatus('جاري القراءة والتحليل الذكي عبر خوادم Google Gemini...');
        const base64Data = await compressImage(item.file);
        const [mimeTypeStr, base64Image] = base64Data.split(';base64,');
        const mimeType = mimeTypeStr.split(':')[1];

        const res = await fetch(`${getApiBase()}/ocr/scan-invoice`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: base64Image, mimeType }),
        });

        if (res.status === 429) throw new Error('Rate Limit');

        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'فشل الذكاء الاصطناعي');

        setOcrProgress(90);
        // eslint-disable-next-line unused-imports/no-unused-vars
        const productsList: OCRProduct[] = data.products.map((p: unknown, i: number) => ({
          id: `tmp_${uuid()}`,
          name: p.productName,
          barcode: p.barcode || '',
          buyPrice: p.buyPrice,
          sellPrice: p.suggestedRetailPrice || Math.ceil(p.buyPrice * 1.25),
          qty: p.qty,
          unit: 'وحدة',
          status: 'new',
          category: 'عام',
          confidence: 99,
          margin: '25%',
          isSelected: true,
          isNew: p.isNew,
          priceIncreased: p.priceIncreased,
          isMathCorrected: p.isMathCorrected,
        }));

        setOcrExtractedProducts(productsList);

        if (data.meta.supplierName) {
          const match = suppliers.find(
            s => s.name.includes(data.meta.supplierName) || data.meta.supplierName.includes(s.name)
          );
          if (match)
            setDetectedSupplier({
              name: match.name,
              nif: (match as unknown).nif || '',
              isVerified: true,
            });
        }

        setInvoiceMeta({
          invoiceNumber: data.meta.invoiceNumber || '',
          invoiceDate: data.meta.date || new Date().toISOString().split('T')[0],
          subtotal: data.meta.subtotal || 0,
          tva: 0,
          totalTTC:
            data.meta.totalTTC || productsList.reduce((acc, p) => acc + p.buyPrice * p.qty, 0),
        });

        setOcrProgress(100);
        setInvoiceQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'done' } : q)));
        setOcrStatus(
          productsList.length > 0
            ? `تم استخراج ${productsList.length} منتج بنجاح بفضل Gemini ✨!`
            : 'الفاتورة فارغة أو غير مقروءة.'
        );
      } else {
        let extractedText = '';
        if (item.file.type === 'application/pdf') {
          setOcrStatus('جاري قراءة ملف الـ PDF...');
          const arrayBuffer = await item.file.arrayBuffer();
          const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
          for (let i = 1; i <= pdf.numPages; i++) {
            setOcrProgress(Math.round((i / pdf.numPages) * 100));
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            const strings = content.items.map((it: unknown) => it.str);
            extractedText += strings.join(' ') + '\n';
          }
        } else {
          setOcrStatus(`معالجة الصورة (${mode})...`);
          const processedImage = await preprocessImage(item.file, mode);
          const result = await Tesseract.recognize(processedImage, 'ara+fra+eng', {
            logger: (m: unknown) => {
              if (m.status === 'recognizing text') {
                setOcrProgress(50 + Math.round(m.progress * 50));
                setOcrStatus('جاري قراءة الفاتورة...');
              }
            },
          });
          extractedText = result.data.text;
        }

        setRawOcrText(extractedText);
        setOcrProgress(100);
        const parsed = parseInvoiceText(extractedText, products, suppliers);

        setOcrExtractedProducts(parsed.products);
        setDetectedSupplier(parsed.supplier);
        setInvoiceMeta(parsed.meta);
        setInvoiceQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'done' } : q)));
        setOcrStatus(
          parsed.products.length > 0
            ? `تم استخراج ${parsed.products.length} منتج بنجاح!`
            : 'لم يتم اكتشاف جدول.'
        );
      }
    } catch (error: unknown) {
      if (error.message && error.message.includes('Rate Limit')) {
        alert('تنبيه: تم الوصول للحد المجاني لـ Gemini. سيتم تحويل النظام لمحرك Tesseract المحلي.');
        setUseGemini(false);
        setInvoiceQueue(prev =>
          prev.map(q => (q.id === item.id ? { ...q, status: 'pending' } : q))
        );
      } else {
        setOcrStatus('خطأ في القراءة: ' + (error.message || 'غير معروف'));
        setInvoiceQueue(prev =>
          prev.map(q => (q.id === item.id ? { ...q, status: 'error', error: error.message } : q))
        );
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRescan = (mode: EnhanceMode) => {
    if (!currentFile) return;
    setEnhanceMode(mode);
    const fakeItem: QueueItem = {
      id: `rescan-tmp_${uuid()}`,
      name: selectedFile || currentFile.name,
      status: 'pending',
      file: currentFile,
      imageUrl: previewImageUrl || undefined,
    };
    processInvoice(fakeItem, mode);
  };

  const handleApproveMigration = async () => {
    const selectedProducts = ocrExtractedProducts.filter(p => p.isSelected);
    if (selectedProducts.length === 0) throw new Error('يجب تحديد منتج واحد على الأقل للترحيل!');

    setIsMigrating(true);
    const totalAmount = selectedProducts.reduce(
      (sum, p) => sum + p.buyPrice * (p.convertedQty || p.qty),
      0
    );
    const matchedSup = detectedSupplier
      ? suppliers.find(s => s.name === detectedSupplier.name)
      : null;
    const sId = matchedSup?.id || (suppliers.length > 0 ? suppliers[0].id : 1);

    if (invoiceMeta.invoiceNumber) {
      const isDuplicate = supplierInvoices.some(
        inv => inv.supplierId === sId && inv.invoiceNumber === invoiceMeta.invoiceNumber
      );
      if (isDuplicate) {
        const confirmProceed = window.confirm(
          `الفاتورة (${invoiceMeta.invoiceNumber}) مسجلة مسبقاً. متأكد من تكرارها؟`
        );
        if (!confirmProceed) {
          setIsMigrating(false);
          return false;
        }
      }
    }

    ingestOcrInvoice(
      selectedProducts as unknown[],
      sId,
      totalAmount,
      invoiceMeta.invoiceNumber
    ).catch(err => logger.error('Migration error:', err));
    setIsMigrating(false);
    setOcrExtractedProducts([]);
    setSelectedFile(null);
    setPreviewImageUrl(null);
    setRawOcrText('');
    setCurrentFile(null);
    return true;
  };

  const handleSaveDraft = async () => {
    const draftId = `DRAFT-tmp_${uuid()}`;
    const matchedSup = detectedSupplier
      ? suppliers.find(s => s.name === detectedSupplier.name)
      : null;
    const sId = matchedSup?.id || (suppliers.length > 0 ? suppliers[0].id : 1);

    const newDraft = {
      id: draftId,
      date: new Date().toISOString().split('T')[0],
      supplierId: sId,
      products: ocrExtractedProducts,
      rawText: rawOcrText,
      totalAmount: ocrExtractedProducts.reduce(
        (sum, p) => sum + p.buyPrice * (p.convertedQty || p.qty),
        0
      ),
    };
    await setDraftInvoices([newDraft as unknown, ...draftInvoices]);
    setOcrExtractedProducts([]);
    setRawOcrText('');
    setCurrentFile(null);
  };

  return {
    state: {
      selectedFile,
      ocrExtractedProducts,
      invoiceQueue,
      detectedSupplier,
      filter,
      ocrProgress,
      ocrStatus,
      isProcessing,
      rawOcrText,
      previewImageUrl,
      enhanceMode,
      useGemini,
      invoiceMeta,
      currentFile,
      isMigrating,
      fileInputRef,
      products,
      suppliers,
      draftInvoices,
    },
    setters: {
      setOcrExtractedProducts,
      setInvoiceQueue,
      setDetectedSupplier,
      setFilter,
      setRawOcrText,
      setPreviewImageUrl,
      setEnhanceMode,
      setUseGemini,
      setInvoiceMeta,
      setSelectedFile,
    },
    actions: {
      addFileToQueue,
      processInvoice,
      handleRescan,
      handleApproveMigration,
      handleSaveDraft,
    },
  };
}

```


===== FILE: src/modules/Purchases/Suppliers/hooks/useSeedSuppliersDev.ts (22 lines) =====
```typescript
import { useEffect } from 'react';
import { useStore } from '../../../../store/useStore';
import { initialSuppliers, initialDetailedInvoices } from '../mockData';

// يبذر بيانات mock فقط في التطوير وبعد اكتمال hydration من Dexie،
// ولا يكتب أبدًا في قاعدة بيانات إنتاج حقيقية.
export function useSeedSuppliersDev() {
  const isHydrated = useStore(s => s.isHydrated);
  const suppliers = useStore(s => s.suppliers);
  const setSuppliers = useStore(s => s.setSuppliers);
  const setInvoices = useStore(s => s.setSupplierInvoices);

  useEffect(() => {
    if (!import.meta.env.DEV) return; // إنتاج: لا شيء أبدًا
    if (!isHydrated) return; // انتظر اكتمال التحميل من Dexie
    if (suppliers.length > 0) return; // لا تدُس بيانات موجودة

    setSuppliers(initialSuppliers);
    setInvoices(initialDetailedInvoices as unknown);
  }, [isHydrated, suppliers.length, setSuppliers, setInvoices]);
}

```
