import React, { useState } from 'react';
import {
  Store,
  Percent,
  Printer,
  Clock,
  HardDrive,
  Menu,
  X,
  FileUp,
  Monitor,
  Users,
} from 'lucide-react';
import StoreProfileSettings from './pages/StoreProfileSettings';
import DisplaySettings from './pages/DisplaySettings';
import TaxesSettings from './pages/TaxesSettings';
import HardwareSettings from './pages/HardwareSettings';
import ShiftsSettings from './pages/ShiftsSettings';
import UsersSettings from './pages/UsersSettings';
import BackupSettings from './pages/BackupSettings';
import ImportCenterSettings from './pages/ImportCenterSettings';
import AiSettings from './pages/AiSettings';
import { Brain } from 'lucide-react';

const NAV_ITEMS = [
  { id: 'profile', label: 'إعدادات المتجر', icon: Store },
  { id: 'display', label: 'الشاشة والعرض', icon: Monitor },
  { id: 'taxes', label: 'الضرائب والرسوم', icon: Percent },
  { id: 'hardware', label: 'الأجهزة والطابعات', icon: Printer },
  { id: 'shifts', label: 'الورديات والصلاحيات', icon: Clock },
  { id: 'users', label: 'المستخدمون والصلاحيات', icon: Users },
  { id: 'ai', label: 'الذكاء الاصطناعي و OCR', icon: Brain },
  { id: 'backup', label: 'النسخ الاحتياطي', icon: HardDrive },
  { id: 'import', label: 'مركز الاستيراد', icon: FileUp },
];

export function SettingsLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('profile');

  const handleNavClick = (id: string) => {
    setActiveTab(id);
    setMobileOpen(false);
  };

  const activeItem = NAV_ITEMS.find(item => item.id === activeTab);
  const activeLabel = activeItem?.label ?? 'الإعدادات';

  const renderContent = () => {
    switch (activeTab) {
      case 'profile':
        return <StoreProfileSettings />;
      case 'display':
        return <DisplaySettings />;
      case 'taxes':
        return <TaxesSettings />;
      case 'hardware':
        return <HardwareSettings />;
      case 'shifts':
        return <ShiftsSettings />;
      case 'users':
        return <UsersSettings />;
      case 'ai':
        return <AiSettings />;
      case 'backup':
        return <BackupSettings />;
      case 'import':
        return <ImportCenterSettings />;
      default:
        return <StoreProfileSettings />;
    }
  };

  return (
    <div dir="rtl" className="flex flex-col md:flex-row gap-6 min-h-[70vh]">
      {/* Mobile header / hamburger */}
      <div className="md:hidden flex items-center justify-between bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
        <span className="font-bold text-slate-800">{activeLabel}</span>
        <button
          type="button"
          aria-label="فتح قائمة الإعدادات"
          onClick={() => setMobileOpen(prev => !prev)}
          className="p-2 rounded-lg hover:bg-slate-100 text-slate-600"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Sidebar */}
      <aside
        className={`${
          mobileOpen ? 'block' : 'hidden'
        } md:block w-full md:w-64 shrink-0 bg-white border border-slate-200 rounded-2xl shadow-sm p-3 h-fit`}
      >
        <nav className="flex flex-col gap-1">
          {NAV_ITEMS.map(item => {
            const isActive = activeTab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-sm transition-colors text-right ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-600'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main content */}
      <main className="flex-1 min-w-0">{renderContent()}</main>
    </div>
  );
}
