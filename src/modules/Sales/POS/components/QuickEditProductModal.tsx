import React, { useState } from 'react';
import { X, Save, Plus, Trash2, Package, Tag, DollarSign, Barcode } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { Product } from '../../../../shared/types';

// ─── Metadata helpers ──────────────────────────────────────────────────────────

type ProductMetadata = Record<string, unknown> & {
  additionalBarcodes?: string[];
};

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

type Tab = 'info' | 'prices' | 'barcodes';

type QuickEditFormData = {
  // Info
  name: string;
  category: string;
  unitType: string;
  minStock: number;
  isActive: boolean;
  // Prices
  buyPrice: number;
  sellPrice: number;
  wholesalePrice: number | '';
  semiWholesalePrice: number | '';
  creditPrice: number | '';
  linkMargin: boolean;
  // Barcodes
  barcode: string;
  wholesaleBarcode: string;
  additionalBarcodes: string[];
};

interface QuickEditProductModalProps {
  product: Product;
  onClose: () => void;
  onSave: (updatedProduct: Product) => void;
}

// ─── Sub-components ────────────────────────────────────────────────────────────

interface FieldLabelProps {
  children: React.ReactNode;
  htmlFor?: string;
  optional?: boolean;
}
const FieldLabel = ({ children, htmlFor, optional }: FieldLabelProps) => (
  <label
    htmlFor={htmlFor}
    className="flex items-center gap-1.5 text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5"
  >
    {children}
    {optional && (
      <span className="text-[10px] font-normal text-slate-400 normal-case tracking-normal">
        (اختياري)
      </span>
    )}
  </label>
);

interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  monospace?: boolean;
}
const TextInput = ({ monospace, className = '', ...props }: TextInputProps) => (
  <input
    {...props}
    className={[
      'w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-800',
      'placeholder:text-slate-300 outline-none transition-all duration-200',
      'focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:shadow-sm',
      monospace ? 'font-mono' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')}
  />
);

interface PriceInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  id?: string;
}
const PriceInput = ({ id, className = '', ...props }: PriceInputProps) => (
  <div className="relative">
    <input
      id={id}
      type="number"
      min="0"
      step="0.01"
      {...props}
      className={[
        'w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 pe-14 text-sm text-slate-800',
        'placeholder:text-slate-300 outline-none transition-all duration-200',
        'focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:shadow-sm',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
    <span className="absolute end-0 top-0 bottom-0 flex items-center px-3.5 text-xs font-bold text-slate-400 border-s border-slate-200 rounded-e-xl bg-slate-50 pointer-events-none">
      دج
    </span>
  </div>
);

// ─── Margin badge ──────────────────────────────────────────────────────────────

interface MarginBadgeProps {
  buyPrice: number;
  sellPrice: number;
}
const MarginBadge = ({ buyPrice, sellPrice }: MarginBadgeProps) => {
  if (!buyPrice || !sellPrice) return null;
  const margin = ((sellPrice - buyPrice) / buyPrice) * 100;
  const isNeg = margin < 0;
  const color = isNeg
    ? 'bg-red-100 text-red-600 border-red-200'
    : margin < 10
      ? 'bg-orange-100 text-orange-600 border-orange-200'
      : margin < 30
        ? 'bg-yellow-100 text-yellow-600 border-yellow-200'
        : 'bg-emerald-100 text-emerald-600 border-emerald-200';

  return (
    <motion.span
      key={Math.round(margin)}
      initial={{ scale: 0.85, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className={`inline-flex items-center gap-1 border text-xs font-bold px-2.5 py-1 rounded-full ${color}`}
    >
      {isNeg ? '▼' : '▲'} {Math.abs(margin).toFixed(1)}% هامش
    </motion.span>
  );
};

// ─── Tab definitions ───────────────────────────────────────────────────────────

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'info', label: 'المعلومات', icon: <Package className="w-3.5 h-3.5" /> },
  { id: 'prices', label: 'الأسعار', icon: <DollarSign className="w-3.5 h-3.5" /> },
  { id: 'barcodes', label: 'الباركود', icon: <Barcode className="w-3.5 h-3.5" /> },
];

const UNIT_OPTIONS = ['قطعة', 'كرتون', 'كيلو', 'لتر'];

// ─── Main component ────────────────────────────────────────────────────────────

export const QuickEditProductModal = ({ product, onClose, onSave }: QuickEditProductModalProps) => {
  const [activeTab, setActiveTab] = useState<Tab>('info');
  const [newBarcode, setNewBarcode] = useState('');

  const [formData, setFormData] = useState<QuickEditFormData>({
    name: product.name,
    category: product.category ?? '',
    unitType: product.unitType ?? 'قطعة',
    minStock: product.minStock ?? 0,
    isActive: product.isActive ?? true,
    buyPrice: product.buyPrice,
    sellPrice: product.sellPrice,
    wholesalePrice: product.wholesalePrice ?? '',
    semiWholesalePrice: product.semiWholesalePrice ?? '',
    creditPrice: product.creditPrice ?? '',
    linkMargin: product.linkMargin ?? false,
    barcode: product.barcode,
    wholesaleBarcode: product.wholesaleBarcode ?? '',
    additionalBarcodes: getAdditionalBarcodes(product.metadata),
  });

  // ── Handlers ──────────────────────────────────────────────────────────────────

  const setField = <K extends keyof QuickEditFormData>(key: K, value: QuickEditFormData[K]) =>
    setFormData(prev => ({ ...prev, [key]: value }));

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handlePriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    const parsed = value === '' ? '' : parseFloat(value) || 0;
    setFormData(prev => ({ ...prev, [name]: parsed }));
  };

  const handleIntChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: parseInt(value, 10) || 0 }));
  };

  const addBarcode = () => {
    const trimmed = newBarcode.trim();
    if (!trimmed) return;
    if (!formData.additionalBarcodes.includes(trimmed) && formData.barcode !== trimmed) {
      setField('additionalBarcodes', [...formData.additionalBarcodes, trimmed]);
    }
    setNewBarcode('');
  };

  const removeBarcode = (b: string) =>
    setField(
      'additionalBarcodes',
      formData.additionalBarcodes.filter(x => x !== b)
    );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const updatedMetadata: ProductMetadata = {
      ...toProductMetadata(product.metadata),
      additionalBarcodes: formData.additionalBarcodes,
    };

    const updatedProduct: Product = {
      ...product,
      name: formData.name,
      category: formData.category,
      unitType: formData.unitType,
      minStock: formData.minStock,
      isActive: formData.isActive,
      buyPrice: formData.buyPrice,
      sellPrice: formData.sellPrice,
      wholesalePrice: formData.wholesalePrice === '' ? undefined : formData.wholesalePrice,
      semiWholesalePrice:
        formData.semiWholesalePrice === '' ? undefined : formData.semiWholesalePrice,
      creditPrice: formData.creditPrice === '' ? undefined : formData.creditPrice,
      linkMargin: formData.linkMargin,
      barcode: formData.barcode,
      wholesaleBarcode: formData.wholesaleBarcode || undefined,
      metadata: updatedMetadata,
    };

    onSave(updatedProduct);
  };

  // ── Product initial badge colour ───────────────────────────────────────────────

  const initials = product.name.charAt(0).toUpperCase();
  const hue = (product.name.charCodeAt(0) * 37) % 360;

  // ── Render tabs ────────────────────────────────────────────────────────────────

  const renderInfo = () => (
    <div className="space-y-4">
      <div>
        <FieldLabel htmlFor="name">
          <Package className="w-3.5 h-3.5" /> اسم المنتج
        </FieldLabel>
        <TextInput
          id="name"
          name="name"
          value={formData.name}
          onChange={handleTextChange}
          required
          placeholder="اسم المنتج..."
        />
      </div>

      <div>
        <FieldLabel htmlFor="category">
          <Tag className="w-3.5 h-3.5" /> الفئة
        </FieldLabel>
        <TextInput
          id="category"
          name="category"
          value={formData.category}
          onChange={handleTextChange}
          placeholder="مثال: مشروبات، حلويات..."
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="unitType">نوع الوحدة</FieldLabel>
          <select
            id="unitType"
            name="unitType"
            value={formData.unitType}
            onChange={handleTextChange}
            className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-800 outline-none transition-all duration-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 appearance-none cursor-pointer"
          >
            {UNIT_OPTIONS.map(u => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div>
          <FieldLabel htmlFor="minStock">الحد الأدنى للمخزون</FieldLabel>
          <TextInput
            id="minStock"
            name="minStock"
            type="number"
            min="0"
            value={formData.minStock}
            onChange={handleIntChange}
            placeholder="0"
          />
        </div>
      </div>

      <div>
        <FieldLabel>الحالة</FieldLabel>
        <button
          type="button"
          onClick={() => setField('isActive', !formData.isActive)}
          className={[
            'relative inline-flex h-9 w-full items-center justify-between rounded-xl px-4 text-sm font-bold transition-all duration-300 border',
            formData.isActive
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100',
          ].join(' ')}
        >
          <span>{formData.isActive ? 'نشط' : 'غير نشط'}</span>
          <span
            className={[
              'w-5 h-5 rounded-full transition-colors duration-300',
              formData.isActive ? 'bg-emerald-500' : 'bg-slate-300',
            ].join(' ')}
          />
        </button>
      </div>
    </div>
  );

  const renderPrices = () => (
    <div className="space-y-4">
      {/* Margin badge */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
          هامش الربح
        </span>
        <MarginBadge buyPrice={formData.buyPrice} sellPrice={formData.sellPrice} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="buyPrice">سعر الشراء</FieldLabel>
          <PriceInput
            id="buyPrice"
            name="buyPrice"
            value={formData.buyPrice}
            onChange={handlePriceChange}
          />
        </div>
        <div>
          <FieldLabel htmlFor="sellPrice">سعر البيع</FieldLabel>
          <PriceInput
            id="sellPrice"
            name="sellPrice"
            value={formData.sellPrice}
            onChange={handlePriceChange}
          />
        </div>
      </div>

      <div className="h-px bg-slate-100" />

      <div className="grid grid-cols-3 gap-3">
        <div>
          <FieldLabel htmlFor="wholesalePrice" optional>
            جملة
          </FieldLabel>
          <PriceInput
            id="wholesalePrice"
            name="wholesalePrice"
            value={formData.wholesalePrice}
            onChange={handlePriceChange}
            placeholder="—"
          />
        </div>
        <div>
          <FieldLabel htmlFor="semiWholesalePrice" optional>
            نصف جملة
          </FieldLabel>
          <PriceInput
            id="semiWholesalePrice"
            name="semiWholesalePrice"
            value={formData.semiWholesalePrice}
            onChange={handlePriceChange}
            placeholder="—"
          />
        </div>
        <div>
          <FieldLabel htmlFor="creditPrice" optional>
            دَيْن
          </FieldLabel>
          <PriceInput
            id="creditPrice"
            name="creditPrice"
            value={formData.creditPrice}
            onChange={handlePriceChange}
            placeholder="—"
          />
        </div>
      </div>

      <label className="flex items-center gap-3 cursor-pointer group select-none">
        <div
          onClick={() => setField('linkMargin', !formData.linkMargin)}
          className={[
            'w-10 h-6 rounded-full relative transition-all duration-300 flex-shrink-0',
            formData.linkMargin ? 'bg-indigo-500' : 'bg-slate-200',
          ].join(' ')}
        >
          <span
            className={[
              'absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-all duration-300',
              formData.linkMargin ? 'start-5' : 'start-1',
            ].join(' ')}
          />
        </div>
        <span className="text-sm font-semibold text-slate-700 group-hover:text-indigo-600 transition-colors">
          ربط الهامش (linkMargin)
        </span>
      </label>
    </div>
  );

  const renderBarcodes = () => (
    <div className="space-y-4">
      <div>
        <FieldLabel htmlFor="barcode">
          <Barcode className="w-3.5 h-3.5" /> الباركود الأساسي
        </FieldLabel>
        <TextInput
          id="barcode"
          name="barcode"
          value={formData.barcode}
          onChange={handleTextChange}
          required
          monospace
          placeholder="000000000000"
        />
      </div>

      <div>
        <FieldLabel htmlFor="wholesaleBarcode" optional>
          باركود الجملة
        </FieldLabel>
        <TextInput
          id="wholesaleBarcode"
          name="wholesaleBarcode"
          value={formData.wholesaleBarcode}
          onChange={handleTextChange}
          monospace
          placeholder="باركود كرتون/علبة..."
        />
      </div>

      <div>
        <FieldLabel optional>باركودات إضافية</FieldLabel>
        <div className="flex gap-2 mb-3">
          <TextInput
            value={newBarcode}
            onChange={e => setNewBarcode(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addBarcode())}
            placeholder="امسح أو أدخل الباركود واضغط Enter"
            monospace
          />
          <button
            type="button"
            onClick={addBarcode}
            className="flex-shrink-0 bg-indigo-600 text-white p-2.5 rounded-xl hover:bg-indigo-700 active:scale-95 transition-all duration-150 shadow-sm"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <AnimatePresence>
          {formData.additionalBarcodes.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="flex flex-wrap gap-2 overflow-hidden"
            >
              {formData.additionalBarcodes.map((b, i) => (
                <motion.div
                  key={b}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ delay: i * 0.03 }}
                  className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg text-xs font-mono text-slate-700 group"
                >
                  <span>{b}</span>
                  <button
                    type="button"
                    onClick={() => removeBarcode(b)}
                    className="text-slate-300 hover:text-red-500 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </motion.div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );

  // ── Render ─────────────────────────────────────────────────────────────────────

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" dir="rtl">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Modal */}
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 16 }}
          transition={{ type: 'spring', stiffness: 360, damping: 30 }}
          className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden"
          style={{ maxHeight: '90vh' }}
        >
          {/* ── Gradient header ── */}
          <div
            className="px-5 pt-5 pb-4 flex items-center gap-4"
            style={{
              background: `linear-gradient(135deg, hsl(${hue} 60% 18%) 0%, hsl(${(hue + 40) % 360} 55% 26%) 100%)`,
            }}
          >
            {/* Initial badge */}
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center text-xl font-black text-white shadow-lg flex-shrink-0"
              style={{ background: `hsl(${hue} 70% 55%)` }}
            >
              {initials}
            </div>

            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-semibold text-white/50 uppercase tracking-widest mb-0.5">
                تعديل سريع
              </p>
              <h2 className="text-base font-black text-white leading-tight truncate">
                {product.name}
              </h2>
              <p className="text-[11px] text-white/40 font-mono mt-0.5">{product.barcode}</p>
            </div>

            <button
              onClick={onClose}
              className="flex-shrink-0 p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-all"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* ── Tabs ── */}
          <div className="flex border-b border-slate-100 bg-slate-50/80">
            {TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'relative flex-1 flex items-center justify-center gap-1.5 py-3 text-xs font-bold transition-colors duration-200',
                  activeTab === tab.id ? 'text-indigo-600' : 'text-slate-400 hover:text-slate-600',
                ].join(' ')}
              >
                {tab.icon}
                {tab.label}
                {activeTab === tab.id && (
                  <motion.div
                    layoutId="tab-underline"
                    className="absolute bottom-0 start-2 end-2 h-0.5 rounded-full bg-indigo-500"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
              </button>
            ))}
          </div>

          {/* ── Body ── */}
          <div className="flex-1 overflow-y-auto">
            <form id="quick-edit-form" onSubmit={handleSubmit}>
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 10 }}
                  transition={{ duration: 0.18 }}
                  className="p-5"
                >
                  {activeTab === 'info' && renderInfo()}
                  {activeTab === 'prices' && renderPrices()}
                  {activeTab === 'barcodes' && renderBarcodes()}
                </motion.div>
              </AnimatePresence>
            </form>
          </div>

          {/* ── Footer ── */}
          <div className="px-5 py-4 border-t border-slate-100 bg-slate-50/80 flex gap-3">
            <button
              type="submit"
              form="quick-edit-form"
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black text-white shadow-md shadow-indigo-200 transition-all duration-200 hover:shadow-lg hover:shadow-indigo-300 active:scale-[0.97]"
              style={{
                background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
              }}
            >
              <Save className="w-4 h-4" />
              حفظ التعديلات
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl text-sm font-bold text-slate-600 border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.97] transition-all duration-200"
            >
              إلغاء
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
