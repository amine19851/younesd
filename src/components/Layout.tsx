import React, { useState, useEffect } from 'react';
import { getMobileAppUrl } from '../config/mobileUrl';
import { getApiBase } from '../api/client';
import type { ReactNode } from 'react';
import {
  LayoutDashboard,
  Users,
  ShoppingCart,
  Package,
  UsersRound,
  FileBarChart,
  Settings,
  Bell,
  LogOut,
  Zap,
  Smartphone,
  X,
  Menu,
  Landmark,
  Receipt,
  Building2,
  HandCoins,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { translations } from '../data/translations';
import { useStore } from '../store/useStore';
import { useServerConnection } from '../hooks/useServerConnection';
import { SyncIndicator } from './SyncIndicator';
import { BackupStatusBanner } from './BackupStatusBanner';
import { useUnsentCount } from '../db/outbox';
import { UnsentSalesBadge } from './UnsentSalesBadge';
import { LogoutWarningModal } from './LogoutWarningModal';
import { OutboxManagerModal } from './OutboxManagerModal';
import { useBeforeUnloadGuard } from '../hooks/useBeforeUnloadGuard';

const menuItems = [
  { id: 'dashboard', icon: LayoutDashboard, color: '#6366f1' },
  { id: 'pos', icon: ShoppingCart, color: '#10b981' },
  { id: 'inventory', icon: Package, color: '#f59e0b' },
  { id: 'suppliers', icon: Users, color: '#3b82f6' },
  { id: 'customers', icon: UsersRound, color: '#ec4899' },
  { id: 'treasury', icon: Landmark, color: '#059669' },
  { id: 'expenses', icon: Receipt, color: '#e11d48' },
  { id: 'assets', icon: Building2, color: '#4f46e5' },
  { id: 'loans', icon: HandCoins, color: '#d97706' },
  { id: 'reports', icon: FileBarChart, color: '#8b5cf6' },
  { id: 'settings', icon: Settings, color: '#64748b' },
];

export interface LayoutProps {
  children: ReactNode;
  onLogout: () => void;
  activeTab: string;
  setActiveTab: (tab: string, sub?: string) => void;
  lang: 'ar' | 'fr';
  setLang: (lang: 'ar' | 'fr') => void;
}

export default function Layout({
  children,
  onLogout,
  activeTab,
  setActiveTab,
  lang,
  setLang,
}: LayoutProps) {
  const isPos = activeTab === 'pos';
  const t = translations[lang as 'ar' | 'fr'] || translations.ar;
  const now = new Date();
  const mobileAppUrl = getMobileAppUrl();

  const currentUser = useStore(state => state.currentUser);

  useServerConnection();

  const unsentCount = useUnsentCount();
  useBeforeUnloadGuard(unsentCount);

  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [showOutboxModal, setShowOutboxModal] = useState(false);

  const handleLogoutClick = () => {
    if (unsentCount > 0) {
      setIsLogoutModalOpen(true);
    } else {
      onLogout();
    }
  };

  const [time, setTime] = useState(now);
  const [showQRModal, setShowQRModal] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  useEffect(() => {
    const handleOpenDrawer = () => setIsDrawerOpen(true);
    window.addEventListener('open-pos-drawer', handleOpenDrawer);
    return () => window.removeEventListener('open-pos-drawer', handleOpenDrawer);
  }, []);

  const allowedMenuItems = menuItems.filter(item => {
    if (currentUser?.role.name === 'admin') return true;
    if (currentUser?.role.name === 'cashier') {
      return ['pos', 'dashboard'].includes(item.id ?? '');
    }
    return true; // fallback
  });

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-slate-50" dir={t.dir}>
      {/* ── UNIFIED TOP NAVIGATION BAR ──────────────────────────────────────── */}
      {!isPos && (
        <header
          className="no-print flex items-center justify-between px-4 shrink-0 shadow-sm z-50 border-b border-white/40"
          style={{
            height: 64,
            background: 'rgba(255, 255, 255, 0.75)',
            backdropFilter: 'blur(16px)',
          }}
        >
          {/* Left Side: Logo & Navigation */}
          <div className="flex items-center gap-3 lg:gap-5 h-full min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              aria-label="فتح القائمة"
              className="md:hidden w-10 h-10 rounded-xl bg-white border border-slate-200/60 hover:bg-slate-50 flex items-center justify-center shrink-0 transition-all shadow-sm text-slate-700"
            >
              <Menu size={20} />
            </button>
            {/* Logo */}
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-emerald-400 rounded-xl flex items-center justify-center shadow-md shadow-indigo-500/20">
                <Zap size={20} className="text-white fill-white" />
              </div>
              <div className="flex flex-col">
                <span className="text-[15px] font-black text-slate-800 leading-none">يونس POS</span>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                  ERP v2.0
                </span>
              </div>
            </div>

            {/* Divider */}
            <div className="w-px h-8 bg-slate-200/60 hidden md:block"></div>

            {/* Navigation Links */}
            <nav className="hidden md:flex items-center gap-0.5 lg:gap-1 h-full overflow-x-auto">
              {allowedMenuItems.map(item => {
                const isActive = activeTab === item.id;
                const label = t.menu[item.id as keyof typeof t.menu];
                return (
                  <a
                    key={item.id}
                    href={`#/${item.id}`}
                    onClick={() => setActiveTab(item.id)}
                    className={`relative flex items-center gap-2 px-2 lg:px-2.5 py-2 rounded-xl whitespace-nowrap shrink-0 transition-all duration-200 group ${
                      isActive
                        ? 'text-slate-900 font-bold'
                        : 'text-slate-500 font-semibold hover:text-slate-800 hover:bg-slate-100/80'
                    }`}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="active-nav-bg"
                        className="absolute inset-0 rounded-xl"
                        style={{ backgroundColor: `${item.color}15` }}
                        transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
                      />
                    )}
                    <item.icon
                      size={18}
                      className="relative z-10 transition-transform duration-200 group-hover:scale-110"
                      color={isActive ? item.color : 'currentColor'}
                    />
                    <span className="relative z-10 text-[13px]">{label}</span>
                  </a>
                );
              })}
            </nav>
          </div>

          {/* Right Side: Controls */}
          <div className="flex items-center gap-3 h-full">
            {/* Unsent Sales Badge (ARCH-1 PR1) */}
            <UnsentSalesBadge lang={lang} onClick={() => setShowOutboxModal(true)} />

            {/* Live Clock */}
            <div className="hidden lg:flex items-center px-3 py-1.5 bg-white rounded-lg border border-slate-200/60 shadow-sm font-mono text-[11px] font-bold text-slate-500">
              {time.toLocaleTimeString('fr-DZ')}
            </div>

            {/* QR Code */}
            <button
              onClick={() => setShowQRModal(true)}
              title="توصيل الهاتف"
              className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 flex items-center justify-center transition-all shadow-sm"
            >
              <Smartphone size={16} className="text-indigo-600" />
            </button>

            {/* Language Switcher */}
            <button
              onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
              title="تغيير اللغة"
              className="w-9 h-9 rounded-xl bg-white border border-slate-200/60 hover:bg-slate-50 flex items-center justify-center transition-all shadow-sm font-bold text-[11px] text-slate-500"
            >
              {lang === 'ar' ? 'FR' : 'ع'}
            </button>

            {/* Notifications */}
            <button
              type="button"
              aria-label={t.notifications}
              className="w-9 h-9 rounded-xl bg-white border border-slate-200/60 hover:bg-slate-50 flex items-center justify-center relative transition-all shadow-sm"
            >
              <Bell size={16} className="text-slate-500" />
              <span className="absolute top-2 right-2 w-2 h-2 bg-rose-500 rounded-full border border-white"></span>
            </button>

            {/* Divider */}
            <div className="w-px h-6 bg-slate-200/60 mx-1"></div>

            {/* User Profile & Logout */}
            <div className="flex items-center gap-2 pl-2">
              <div className="hidden sm:flex flex-col items-end">
                <span className="text-xs font-bold text-slate-800 leading-tight">
                  {currentUser?.fullName || currentUser?.fullName || t.admin}
                </span>
                <span className="text-[10px] font-bold text-slate-400 capitalize">
                  {currentUser?.role?.name || t.adminRole}
                </span>
              </div>
              <div className="w-9 h-9 bg-slate-100 rounded-xl border border-slate-200/60 flex items-center justify-center text-slate-600 font-black text-sm uppercase shadow-sm">
                {(currentUser?.fullName || currentUser?.fullName || 'A').charAt(0)}
              </div>
              <button
                data-testid="logout-button"
                onClick={handleLogoutClick}
                title={t.logout}
                className="w-9 h-9 ml-1 rounded-xl bg-rose-50 border border-rose-100 hover:bg-rose-100 flex items-center justify-center transition-all shadow-sm group"
              >
                <LogOut
                  size={16}
                  className="text-rose-500 group-hover:scale-110 transition-transform"
                />
              </button>
            </div>
          </div>
        </header>
      )}

      <BackupStatusBanner lang={lang} />

      {/* ── PAGE CONTENT ─────────────────────────────────────────────────── */}
      <main
        className="flex-1 overflow-auto custom-scrollbar relative"
        style={{ padding: isPos ? '0px' : '20px' }}
      >
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="h-full"
        >
          {children}
        </motion.div>
      </main>

      {/* ── QR CODE MODAL ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showQRModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9999] bg-white/80 backdrop-blur-xl flex items-center justify-center"
            onClick={() => setShowQRModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              onClick={e => e.stopPropagation()}
              className="bg-white p-8 rounded-[32px] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.1)] border border-slate-100 flex flex-col items-center relative max-w-sm w-[90%]"
            >
              <button
                type="button"
                aria-label={t.close}
                onClick={() => setShowQRModal(false)}
                className="absolute top-4 left-4 p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-full transition-all"
              >
                <X size={20} />
              </button>

              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-500 flex items-center justify-center text-white mb-4 shadow-lg shadow-indigo-500/20">
                <Smartphone size={28} />
              </div>

              <h2 className="text-xl font-black text-slate-800 mb-2 text-center">بوابة الهاتف</h2>
              <p className="text-sm text-slate-500 mb-6 text-center font-semibold leading-relaxed">
                امسح الكود باستخدام كاميرا هاتفك للدخول المباشر إلى التطبيق.
              </p>

              <div className="bg-white p-4 rounded-2xl border-2 border-slate-100 shadow-sm">
                <QRCodeSVG value={mobileAppUrl} size={200} level="H" includeMargin={false} />
              </div>

              <div className="mt-4 w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-center space-y-1">
                <p className="text-[11px] font-bold text-slate-500">
                  رابط خادم الـ API للربط المباشر:
                </p>
                <p className="text-xs font-mono font-bold text-indigo-700 break-all" dir="ltr">
                  {getApiBase()}
                </p>
                <p className="text-[11px] text-slate-400">
                  لاستخراج رمز المصادقة (Token): المخزون ← مراجعة جرد الهاتف ← ربط جهاز
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="no-print">
        <SyncIndicator />
      </div>

      {/* ── DRAWER (POS MENU) ─────────────────────────────────────────────── */}
      <AnimatePresence>
        {isDrawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDrawerOpen(false)}
              className="no-print fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9990]"
            />
            <motion.div
              initial={{ x: t.dir === 'rtl' ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: t.dir === 'rtl' ? '100%' : '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className={`no-print fixed top-0 bottom-0 ${t.dir === 'rtl' ? 'right-0' : 'left-0'} w-72 bg-white shadow-2xl z-[9991] flex flex-col`}
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-emerald-400 rounded-xl flex items-center justify-center shadow-md shadow-indigo-500/20">
                    <Zap size={20} className="text-white fill-white" />
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[15px] font-black text-slate-800 leading-none">
                      يونس POS
                    </span>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                      ERP v2.0
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={t.close}
                  onClick={() => setIsDrawerOpen(false)}
                  className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto py-4 px-3 custom-scrollbar">
                <nav className="flex flex-col gap-1">
                  {allowedMenuItems.map(item => {
                    const isActive = activeTab === item.id;
                    const label = t.menu[item.id as keyof typeof t.menu];
                    return (
                      <a
                        key={item.id}
                        href={`#/${item.id}`}
                        onClick={() => {
                          setActiveTab(item.id);
                          setIsDrawerOpen(false);
                        }}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 group ${
                          isActive
                            ? 'bg-slate-100 text-slate-900 font-bold'
                            : 'text-slate-600 font-semibold hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <item.icon
                          size={20}
                          className="transition-transform duration-200 group-hover:scale-110"
                          color={isActive ? item.color : 'currentColor'}
                        />
                        <span className="text-sm">{label}</span>
                      </a>
                    );
                  })}
                </nav>
              </div>

              <div className="p-4 border-t border-slate-100 bg-slate-50 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 bg-white rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 font-black text-sm uppercase shadow-sm">
                      {(currentUser?.fullName || 'A').charAt(0)}
                    </div>
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-slate-800 leading-tight">
                        {currentUser?.fullName || t.admin}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400 capitalize">
                        {currentUser?.role?.name || t.adminRole}
                      </span>
                    </div>
                  </div>
                  <button
                    data-testid="drawer-logout-button"
                    onClick={handleLogoutClick}
                    title={t.logout}
                    className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-100 hover:bg-rose-100 flex items-center justify-center transition-all shadow-sm group"
                  >
                    <LogOut
                      size={16}
                      className="text-rose-500 group-hover:scale-110 transition-transform"
                    />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
                    className="flex-1 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 transition-all font-bold text-xs text-slate-500"
                  >
                    {lang === 'ar' ? 'Français' : 'العربية'}
                  </button>
                  <button
                    onClick={() => {
                      setShowQRModal(true);
                      setIsDrawerOpen(false);
                    }}
                    className="flex-1 py-2 rounded-lg bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 transition-all font-bold text-xs text-indigo-600 flex items-center justify-center gap-2"
                  >
                    <Smartphone size={14} />
                    الهاتف
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Logout Warning Guard Modal (ARCH-1 PR1) */}
      <LogoutWarningModal
        isOpen={isLogoutModalOpen}
        unsentCount={unsentCount}
        onClose={() => setIsLogoutModalOpen(false)}
        onConfirm={() => {
          setIsLogoutModalOpen(false);
          onLogout();
        }}
        lang={lang}
      />

      {/* Outbox Manager Modal */}
      <OutboxManagerModal
        isOpen={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
        lang={lang}
      />
    </div>
  );
}
