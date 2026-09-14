import React from 'react';

interface BackOfficeLayoutProps {
  children: React.ReactNode;
}

export const BackOfficeLayout: React.FC<BackOfficeLayoutProps> = ({ children }) => {
  return (
    <div dir="rtl" className="flex h-screen w-screen bg-neutral-50 dark:bg-neutral-950">
      <aside className="w-64 shrink-0 hidden md:flex flex-col bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800">
        <div className="h-14 flex items-center px-4 font-bold text-lg border-b border-neutral-200 dark:border-neutral-800">
          الإدارة
        </div>
        <nav className="flex-1 overflow-y-auto p-2 space-y-1">
          <a
            href="#dashboard"
            className="block px-3 py-2 rounded-md text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            لوحة التحكم
          </a>
          <a
            href="#reports"
            className="block px-3 py-2 rounded-md text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            التقارير
          </a>
          <a
            href="#settings"
            className="block px-3 py-2 rounded-md text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            الإعدادات
          </a>
        </nav>
      </aside>

      <div className="flex-1 flex flex-col">
        <header className="h-14 shrink-0 flex items-center justify-between px-4 bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 shadow-sm">
          <span className="font-bold text-lg">SuperPOS - الواجهة الخلفية</span>
        </header>
        <main className="flex-1 overflow-y-auto p-4">{children}</main>
      </div>
    </div>
  );
};

export default BackOfficeLayout;
