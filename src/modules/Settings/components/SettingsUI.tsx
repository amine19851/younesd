import React from 'react';
import { motion } from 'framer-motion';

export const COLOR: Record<string, string> = {
  indigo: 'bg-indigo-50 text-indigo-600',
  emerald: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
  pink: 'bg-pink-50 text-pink-600',
  rose: 'bg-rose-50 text-rose-600',
  slate: 'bg-slate-100 text-slate-600',
};

export const SPRING = { type: 'spring' as const, stiffness: 500, damping: 30 };

export const TAB_MOTION = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.2 },
};

export const inputCls =
  'w-full px-4 py-2.5 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 transition-all bg-white';

export const SectionCard = ({
  icon: Icon,
  title,
  color = 'indigo',
  children,
}: {
  icon: React.ElementType;
  title: string;
  color?: string;
  children: React.ReactNode;
}) => (
  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
    <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-3">
      <div
        className={`w-9 h-9 rounded-xl ${COLOR[color] ?? COLOR.indigo} flex items-center justify-center`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="font-bold text-slate-800">{title}</h3>
    </div>
    <div className="p-6 space-y-5">{children}</div>
  </div>
);

export const Field = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) => (
  <div>
    <label className="block text-sm font-semibold text-slate-700 mb-1.5">{label}</label>
    {children}
    {hint && <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{hint}</p>}
  </div>
);

export const TextInput = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={inputCls} />
);

export const Toggle = ({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) => (
  <div className="flex items-start justify-between gap-4">
    <div className="flex-1">
      <p className="text-sm font-semibold text-slate-700">{label}</p>
      {hint && <p className="text-xs text-slate-400 mt-1 leading-relaxed">{hint}</p>}
    </div>
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
        checked ? 'bg-indigo-600' : 'bg-slate-300'
      }`}
    >
      <motion.span
        layout
        transition={SPRING}
        className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow-sm ${
          checked ? 'left-1' : 'right-1'
        }`}
      />
    </button>
  </div>
);
