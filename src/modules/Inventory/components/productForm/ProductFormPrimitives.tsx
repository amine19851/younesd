import React from 'react';
import { motion } from 'framer-motion';
import type { ProductPackTier } from '../../../../shared/types';

export type ProductFormData = {
  name: string;
  barcode: string;
  additionalBarcodes: string[];
  packTiers: ProductPackTier[];
  taxRatePct: string;
  category: string;
  unitType: string;
  unitsPerPack: number;
  wholesaleBarcode: string;
  buyPrice: number | string;
  buyPriceCarton: number | string;
  sellPrice: number | string;
  creditPrice: number | string;
  wholesalePrice: number | string;
  semiWholesalePrice: number | string;
  shopStock: number;
  warehouseStock: number;
  minStock: number;
  expiryDate: string;
  batchNo: string;
  imageUrl: string;
  isComposite: boolean;
  components: Array<{ productId: string | number; quantity: number }>;
  allowNegativeStock: boolean;
};

export const MarginBadge = ({ buyPrice, sellPrice }: { buyPrice: number; sellPrice: number }) => {
  if (!buyPrice || !sellPrice || buyPrice <= 0) return null;
  const margin = ((sellPrice - buyPrice) / buyPrice) * 100;
  const isNeg = margin < 0;
  const color = isNeg
    ? 'bg-red-100 text-red-600 border-red-200'
    : margin < 10
      ? 'bg-orange-100 text-orange-600 border-orange-200'
      : margin < 30
        ? 'bg-yellow-100 text-yellow-700 border-yellow-200'
        : 'bg-emerald-100 text-emerald-700 border-emerald-200';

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

export const FieldLabel = ({
  children,
  required,
  optional,
}: {
  children: React.ReactNode;
  required?: boolean;
  optional?: boolean;
}) => (
  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
    {children}
    {required && <span className="text-rose-500 ms-1">*</span>}
    {optional && (
      <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500 ms-1">
        (اختياري)
      </span>
    )}
  </label>
);

export const PriceField = ({
  value,
  onChange,
  onFocus,
  onMouseUp,
  onBlur,
  required,
  className = '',
}: {
  value: number | string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => void;
  onMouseUp: (e: React.MouseEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  required?: boolean;
  className?: string;
}) => (
  <div className="relative">
    <input
      type="text"
      inputMode="decimal"
      required={required}
      value={value}
      onChange={onChange}
      onFocus={onFocus}
      onMouseUp={onMouseUp}
      onBlur={onBlur}
      className={[
        'w-full px-4 py-2.5 pe-14 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-sm',
        'outline-none transition-all duration-200',
        'focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:shadow-sm',
        'font-semibold',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
    <span className="absolute end-0 top-0 bottom-0 flex items-center px-3 text-xs font-bold text-slate-400 dark:text-slate-400 border-s border-slate-200 dark:border-slate-700 rounded-e-xl bg-slate-50 dark:bg-slate-800 pointer-events-none">
      دج
    </span>
  </div>
);
