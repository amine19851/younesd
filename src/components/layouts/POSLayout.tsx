import React from 'react';

interface POSLayoutProps {
  children: React.ReactNode;
}

export const POSLayout: React.FC<POSLayoutProps> = ({ children }) => {
  return (
    <div dir="rtl" className="flex flex-col h-screen w-screen bg-neutral-50 dark:bg-neutral-950">
      <header className="h-14 shrink-0 flex items-center justify-between px-4 bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 shadow-sm">
        <span className="font-bold text-lg">SuperPOS</span>
      </header>

      <main className="flex-1 overflow-y-auto">{children}</main>

      <nav className="h-16 shrink-0 flex items-center justify-around bg-white dark:bg-neutral-900 border-t border-neutral-200 dark:border-neutral-800">
        <button type="button" className="flex-1 h-full text-sm font-medium">
          المبيعات
        </button>
        <button type="button" className="flex-1 h-full text-sm font-medium">
          المنتجات
        </button>
        <button type="button" className="flex-1 h-full text-sm font-medium">
          العملاء
        </button>
        <button type="button" className="flex-1 h-full text-sm font-medium">
          المزيد
        </button>
      </nav>
    </div>
  );
};

export default POSLayout;
