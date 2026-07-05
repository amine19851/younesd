import React from 'react';

type IconButtonVariant = 'ghost' | 'outline' | 'primary' | 'danger';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  children: React.ReactNode;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const IconButton = ({
  variant = 'ghost',
  size = 'md',
  children,
  className = '',
  ...props
}: IconButtonProps) => {
  const baseStyle =
    'flex items-center justify-center rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none';

  let variantStyle = '';
  switch (variant) {
    case 'ghost':
      variantStyle = 'bg-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-100';
      break;
    case 'outline':
      variantStyle =
        'bg-white text-slate-600 border border-slate-200 hover:border-slate-300 hover:bg-slate-50 shadow-sm';
      break;
    case 'primary':
      variantStyle =
        'bg-emerald-50 text-emerald-600 border border-emerald-100 hover:bg-emerald-100';
      break;
    case 'danger':
      variantStyle = 'bg-rose-50 text-rose-600 border border-rose-100 hover:bg-rose-100';
      break;
  }

  let sizeStyle = '';
  switch (size) {
    case 'sm':
      sizeStyle = 'p-1.5';
      break;
    case 'md':
      sizeStyle = 'p-2';
      break;
    case 'lg':
      sizeStyle = 'p-3';
      break;
  }

  return (
    <button className={`${baseStyle} ${variantStyle} ${sizeStyle} ${className}`} {...props}>
      {children}
    </button>
  );
};
