import React, { useState } from 'react';
import { Save, Package, DollarSign, Plus, Trash2, Wand2, Edit3, AlertCircle } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { Product } from '../../../../shared/types';
import { useStore, type AppState } from '../../../../store/useStore';
import { notify } from '../../../../shared/notify';

// ─── Helpers ──────────────────────────────────────────────────────────

const generateBarcode = () => {
  return Math.floor(10000000 + Math.random() * 90000000).toString();
};

type ProductMetadata = Record<string, unknown> & { additionalBarcodes?: string[] };
const toProductMetadata = (metadata: Product['metadata']): ProductMetadata => {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    return metadata as ProductMetadata;
  }
  return {};
};
const getAdditionalBarcodes = (metadata: Product['metadata']): string[] => {
  const additionalBarcodes = toProductMetadata(metadata).additionalBarcodes;
  return Array.isArray(additionalBarcodes)
    ? additionalBarcodes.filter((b): b is string => typeof b === 'string')
    : [];
};

// ─── Types ─────────────────────────────────────────────────────────────────────

type QuickEditFormData = {
  name: string;
  category: string;
  barcode: string;
  buyPrice: number;
  sellPrice: number;
  wholesalePrice: number | '';
  semiWholesalePrice: number | '';
  creditPrice: number | '';
  additionalBarcodes: string[];
};

interface QuickEditProductModalProps {
  product: Product;
  onClose: () => void;
  onSave: (updatedProduct: Product) => void;
}

// ─── Components ────────────────────────────────────────────────────────────

const FieldLabel = ({ children, optional }: { children: React.ReactNode; optional?: boolean }) => (
  <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
    {children}
    {optional && <span className="font-normal text-slate-400 normal-case">(اختياري)</span>}
  </label>
);

const TextInput = ({
  monospace,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { monospace?: boolean }) => (
  <input
    {...props}
    className={[
      'w-full bg-slate-50/50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 focus:bg-white focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all',
      monospace && 'font-mono',
    ]
      .filter(Boolean)
      .join(' ')}
  />
);

const PriceInput = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <div className="relative">
    <input
      type="number"
      min="0"
      step="0.01"
      {...props}
      className="w-full bg-slate-50/50 border border-slate-200 rounded-xl px-3.5 py-2.5 pe-12 text-sm text-slate-800 focus:bg-white focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
    />
    <span className="absolute end-0 top-0 bottom-0 flex items-center px-3 text-xs font-bold text-slate-400 border-s border-slate-200 bg-slate-100/50 rounded-e-xl pointer-events-none">
      دج
    </span>
  </div>
);

// ─── Main Component ────────────────────────────────────────────────────────────

export const QuickEditProductModal = ({ product, onClose, onSave }: QuickEditProductModalProps) => {
  const currentUser = useStore((state: AppState) => state.currentUser);
  const products = useStore((state: AppState) => state.products);
  const canEdit =
    !currentUser || currentUser.role?.name === 'admin' || currentUser.role?.name === 'manager';
  const [newBarcode, setNewBarcode] = useState('');
  const [formData, setFormData] = useState<QuickEditFormData>({
    name: product.name,
    category: product.category || '',
    barcode: product.barcode || '',
    buyPrice: product.buyPrice || 0,
    sellPrice: product.sellPrice || 0,
    wholesalePrice: product.wholesalePrice || '',
    semiWholesalePrice: product.semiWholesalePrice || '',
    creditPrice: product.creditPrice || '',
    additionalBarcodes: getAdditionalBarcodes(product.metadata),
  });

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handlePriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value === '' ? '' : parseFloat(e.target.value) || 0;
    setFormData(prev => ({ ...prev, [e.target.name]: val }));
  };

  const handleAutoBarcode = () => {
    setFormData(prev => ({ ...prev, barcode: generateBarcode() }));
  };

  const addBarcode = () => {
    const trimmed = newBarcode.trim();
    if (!trimmed) return;
    if (formData.additionalBarcodes.includes(trimmed) || formData.barcode === trimmed) {
      notify.warning('هذا الباركود مضاف بالفعل لهذا المنتج.');
      return;
    }
    const conflict = products.find(
      p =>
        String(p.id) !== String(product.id) &&
        ((p.barcode && p.barcode.trim() === trimmed) ||
          (p.wholesaleBarcode && p.wholesaleBarcode.trim() === trimmed) ||
          getAdditionalBarcodes(p.metadata).some(b => b.trim() === trimmed))
    );
    if (conflict) {
      notify.error(`الباركود "${trimmed}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }
    setFormData(prev => ({ ...prev, additionalBarcodes: [...prev.additionalBarcodes, trimmed] }));
    setNewBarcode('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const finalBarcode = formData.barcode.trim() || generateBarcode();

    const conflict = products.find(
      p =>
        String(p.id) !== String(product.id) &&
        ((p.barcode && p.barcode.trim() === finalBarcode) ||
          (p.wholesaleBarcode && p.wholesaleBarcode.trim() === finalBarcode) ||
          getAdditionalBarcodes(p.metadata).some(b => b.trim() === finalBarcode))
    );
    if (conflict) {
      notify.error(`الباركود "${finalBarcode}" مستخدم بالفعل للمنتج: "${conflict.name}"`);
      return;
    }

    const updatedMetadata = {
      ...toProductMetadata(product.metadata),
      additionalBarcodes: formData.additionalBarcodes,
    };

    onSave({
      ...product,
      name: formData.name,
      category: formData.category,
      barcode: finalBarcode,
      buyPrice: formData.buyPrice,
      sellPrice: formData.sellPrice,
      wholesalePrice: formData.wholesalePrice === '' ? undefined : formData.wholesalePrice,
      semiWholesalePrice:
        formData.semiWholesalePrice === '' ? undefined : formData.semiWholesalePrice,
      creditPrice: formData.creditPrice === '' ? undefined : formData.creditPrice,
      metadata: updatedMetadata,
    });
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      maxWidth="max-w-md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center border border-indigo-100/80">
            <Edit3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black leading-tight text-slate-800">تعديل سريع</h2>
            <p className="text-xs text-slate-400 font-bold mt-0.5 truncate max-w-[250px]">
              {product.name}
            </p>
          </div>
        </div>
      }
    >
      {/* Form */}
      <div className="flex-1 overflow-y-auto p-5">
        <form id="quick-edit-form" onSubmit={handleSubmit} className="space-y-5">
          {!canEdit && (
            <div className="flex items-center gap-2.5 p-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>تنبيه: تعديل بيانات وأسعار المنتجات يتطلب صلاحية المدير أو المشرف.</span>
            </div>
          )}

          {/* Section 1: Info */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-indigo-600 font-bold border-b border-slate-100 pb-2">
              <Package className="w-4 h-4" /> <span>المعلومات الأساسية</span>
            </div>
            <div>
              <FieldLabel>اسم المنتج</FieldLabel>
              <TextInput name="name" value={formData.name} onChange={handleTextChange} required />
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <FieldLabel>الباركود</FieldLabel>
                <div className="flex gap-2">
                  <TextInput
                    name="barcode"
                    value={formData.barcode}
                    onChange={handleTextChange}
                    monospace
                    placeholder="اتركه فارغاً للتوليد"
                  />
                  <button
                    type="button"
                    onClick={handleAutoBarcode}
                    className="px-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100 hover:bg-indigo-100 transition-colors shrink-0"
                    title="توليد باركود تلقائي"
                  >
                    <Wand2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Prices */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-600 font-bold border-b border-slate-100 pb-2 pt-2">
              <DollarSign className="w-4 h-4" /> <span>الأسعار</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>سعر البيع</FieldLabel>
                <PriceInput
                  name="sellPrice"
                  value={formData.sellPrice}
                  onChange={handlePriceChange}
                  required
                  className="!border-emerald-200 !bg-emerald-50 focus:!ring-emerald-100 font-bold text-emerald-700"
                />
              </div>
              <div>
                <FieldLabel>سعر الشراء</FieldLabel>
                <PriceInput
                  name="buyPrice"
                  value={formData.buyPrice}
                  onChange={handlePriceChange}
                  required
                  className="!border-rose-200 !bg-rose-50 text-rose-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel optional>جملة</FieldLabel>
                <PriceInput
                  name="wholesalePrice"
                  value={formData.wholesalePrice}
                  onChange={handlePriceChange}
                />
              </div>
              <div>
                <FieldLabel optional>نصف جملة</FieldLabel>
                <PriceInput
                  name="semiWholesalePrice"
                  value={formData.semiWholesalePrice}
                  onChange={handlePriceChange}
                />
              </div>
              <div>
                <FieldLabel optional>دَيْن</FieldLabel>
                <PriceInput
                  name="creditPrice"
                  value={formData.creditPrice}
                  onChange={handlePriceChange}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Extra Barcodes */}
          <div className="space-y-4 pt-2">
            <FieldLabel optional>باركودات إضافية</FieldLabel>
            <div className="flex gap-2">
              <TextInput
                value={newBarcode}
                onChange={e => setNewBarcode(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addBarcode())}
                monospace
                placeholder="أدخل باركود إضافي"
              />
              <button
                type="button"
                onClick={addBarcode}
                className="px-3 bg-slate-100 text-slate-600 rounded-xl hover:bg-slate-200 transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {formData.additionalBarcodes.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {formData.additionalBarcodes.map(b => (
                  <div
                    key={b}
                    className="flex items-center gap-1.5 bg-slate-100 px-2 py-1 rounded-lg text-xs font-mono"
                  >
                    {b}{' '}
                    <button
                      type="button"
                      onClick={() =>
                        setFormData(prev => ({
                          ...prev,
                          additionalBarcodes: prev.additionalBarcodes.filter(x => x !== b),
                        }))
                      }
                      className="text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-3">
        <button
          type="submit"
          form="quick-edit-form"
          disabled={!canEdit}
          className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 rounded-xl font-bold shadow-md shadow-indigo-200 transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Save className="w-4 h-4" /> حفظ التعديلات
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2.5 bg-white border border-slate-200 text-slate-600 rounded-xl font-bold hover:bg-slate-50 active:scale-[0.98] transition-all"
        >
          إلغاء
        </button>
      </div>
    </Modal>
  );
};
