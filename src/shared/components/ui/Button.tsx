import React from 'react';

type ButtonVariant = 'primary' | 'danger' | 'ghost' | 'outline';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: React.ReactNode;
  className?: string;
}

export const Button = ({
  variant = 'primary',
  children,
  className = '',
  ...props
}: ButtonProps) => {
  const baseStyle =
    'flex items-center justify-center gap-2 font-bold rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none';

  let variantStyle = '';
  switch (variant) {
    case 'primary':
      variantStyle =
        'bg-emerald-600 text-white hover:bg-emerald-700 shadow-md shadow-emerald-600/20';
      break;
    case 'danger':
      variantStyle = 'bg-rose-600 text-white hover:bg-rose-700 shadow-md shadow-rose-600/20';
      break;
    case 'ghost':
      variantStyle = 'bg-transparent text-slate-600 hover:bg-slate-100';
      break;
    case 'outline':
      variantStyle =
        'bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:bg-slate-50';
      break;
  }

  // default padding if not overridden
  const padding =
    className.includes('px-') || className.includes('py-') || className.includes('p-')
      ? ''
      : 'px-4 py-2.5';

  return (
    <button className={`${baseStyle} ${variantStyle} ${padding} ${className}`} {...props}>
      {children}
    </button>
  );
};
