import React, { Suspense, lazy, useState } from 'react';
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
  Gift,
  Brain,
  Loader2,
} from 'lucide-react';
import StoreProfileSettings from './pages/StoreProfileSettings';
import DisplaySettings from './pages/DisplaySettings';
import TaxesSettings from './pages/TaxesSettings';
import HardwareSettings from './pages/HardwareSettings';
import ShiftsSettings from './pages/ShiftsSettings';
import { useStore } from '../../store/useStore';

const UsersSettings = lazy(() => import('./pages/UsersSettings'));
const BackupSettings = lazy(() => import('./pages/BackupSettings'));
const ImportCenterSettings = lazy(() => import('./pages/ImportCenterSettings'));
const AiSettings = lazy(() => import('./pages/AiSettings'));
const LoyaltyPromotionsSettings = lazy(() => import('./pages/LoyaltyPromotionsSettings'));

type RoleName = 'admin' | 'manager' | 'cashier';

interface NavItem {
  id: string;
  label: string;
  icon: typeof Store;
  roles?: RoleName[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'profile', label: 'إعدادات المتجر', icon: Store },
  { id: 'display', label: 'الشاشة والعرض', icon: Monitor },
  { id: 'taxes', label: 'الضرائب والرسوم', icon: Percent },
  { id: 'hardware', label: 'الأجهزة والطابعات', icon: Printer },
  { id: 'shifts', label: 'الورديات والصلاحيات', icon: Clock },
  { id: 'loyalty', label: 'الولاء والعروض', icon: Gift, roles: ['admin', 'manager'] },
  { id: 'users', label: 'المستخدمون والصلاحيات', icon: Users, roles: ['admin'] },
  { id: 'ai', label: 'الذكاء الاصطناعي و OCR', icon: Brain, roles: ['admin', 'manager'] },
  { id: 'backup', label: 'النسخ الاحتياطي', icon: HardDrive, roles: ['admin'] },
  { id: 'import', label: 'مركز الاستيراد', icon: FileUp, roles: ['admin', 'manager'] },
];

export function SettingsLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('profile');
  const currentUser = useStore(state => state.currentUser);
  const roleName = currentUser?.role?.name as RoleName | undefined;

  const visibleNavItems = NAV_ITEMS.filter(item => {
    if (!roleName || !item.roles) return true;
    return item.roles.includes(roleName);
  });

  const handleNavClick = (id: string) => {
    setActiveTab(id);
    setMobileOpen(false);
  };

  const activeItem =
    visibleNavItems.find(item => item.id === activeTab) || visibleNavItems[0] || NAV_ITEMS[0];
  const activeTabId = activeItem?.id || 'profile';
  const activeLabel = activeItem?.label ?? 'الإعدادات';
  const isReadOnlySystemTab =
    Boolean(roleName) &&
    roleName !== 'admin' &&
    ['profile', 'display', 'taxes', 'hardware', 'shifts', 'ai'].includes(activeTabId);

  const renderContent = () => {
    switch (activeTabId) {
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
      case 'loyalty':
        return (
          <Suspense
            fallback={
              <div className="p-8 flex items-center justify-center text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <LoyaltyPromotionsSettings />
          </Suspense>
        );
      case 'users':
        return (
          <Suspense
            fallback={
              <div className="p-8 flex items-center justify-center text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <UsersSettings />
          </Suspense>
        );
      case 'ai':
        return (
          <Suspense
            fallback={
              <div className="p-8 flex items-center justify-center text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <AiSettings />
          </Suspense>
        );
      case 'backup':
        return (
          <Suspense
            fallback={
              <div className="p-8 flex items-center justify-center text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <BackupSettings />
          </Suspense>
        );
      case 'import':
        return (
          <Suspense
            fallback={
              <div className="p-8 flex items-center justify-center text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <ImportCenterSettings />
          </Suspense>
        );
      default:
        return <StoreProfileSettings />;
    }
  };

  return (
    <div dir="rtl" className="flex flex-col md:flex-row gap-6 min-h-[70vh]">
      {/* Mobile header / hamburger */}
      <div className="md:hidden flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 shadow-sm">
        <span className="font-bold text-slate-800 dark:text-slate-100">{activeLabel}</span>
        <button
          type="button"
          aria-label="فتح قائمة الإعدادات"
          onClick={() => setMobileOpen(prev => !prev)}
          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Sidebar */}
      <aside
        className={`${
          mobileOpen ? 'block' : 'hidden'
        } md:block w-full md:w-64 shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-3 h-fit`}
      >
        <nav className="flex flex-col gap-1">
          {visibleNavItems.map(item => {
            const isActive = activeTabId === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-sm transition-colors text-right ${
                  isActive
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-slate-800 dark:hover:text-slate-100'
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
      <main className="flex-1 min-w-0 space-y-4">
        {isReadOnlySystemTab && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200 px-4 py-3 rounded-xl text-xs font-bold">
            وضع المعاينة فقط: حفظ وتعديل هذه الإعدادات يتطلب صلاحية مدير النظام (Admin).
          </div>
        )}
        {renderContent()}
      </main>
    </div>
  );
}
