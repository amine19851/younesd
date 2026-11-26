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
      variantStyle =
        'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800';
      break;
    case 'danger':
      variantStyle =
        'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800';
      break;
    case 'warning':
      variantStyle =
        'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
      break;
    case 'info':
      variantStyle =
        'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800';
      break;
    case 'neutral':
      variantStyle =
        'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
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
