import React from 'react';

type BadgeVariant = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
}

export const Badge = ({ variant = 'neutral', children, className = '', ...props }: BadgeProps) => {
  const baseStyle = 'inline-flex items-center gap-1 font-bold rounded-full';

  let variantStyle = '';
  switch (variant) {
    case 'success':
      variantStyle = 'bg-emerald-100 text-emerald-700 border border-emerald-200';
      break;
    case 'danger':
      variantStyle = 'bg-rose-100 text-rose-700 border border-rose-200';
      break;
    case 'warning':
      variantStyle = 'bg-amber-100 text-amber-700 border border-amber-200';
      break;
    case 'info':
      variantStyle = 'bg-blue-100 text-blue-700 border border-blue-200';
      break;
    case 'neutral':
      variantStyle = 'bg-slate-100 text-slate-700 border border-slate-200';
      break;
  }

  const padding =
    className.includes('px-') || className.includes('py-') || className.includes('p-')
      ? ''
      : 'px-2.5 py-0.5 text-xs';

  return (
    <span className={`${baseStyle} ${variantStyle} ${padding} ${className}`} {...props}>
      {children}
    </span>
  );
};
