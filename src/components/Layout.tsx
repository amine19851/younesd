import type { ErpDocument, Product, Customer } from '../shared/types';
import React, { useState, useEffect } from 'react';
import { getMobileAppUrl } from '../config/mobileUrl';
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
  ChevronRight,
  Activity,
  Zap,
  Smartphone,
  X,
  Eye,
  EyeOff,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { translations } from '../data/translations';
import { useStore, type AppState } from '../store/useStore';
import { useServerConnection } from '../hooks/useServerConnection';
import { ChatWidget } from '../ai/components/ChatWidget';

const menuItems = [
  { id: 'dashboard', icon: LayoutDashboard, color: '#6366f1' },
  { id: 'pos', icon: ShoppingCart, color: '#10b981' },
  { id: 'inventory', icon: Package, color: '#f59e0b' },
  { id: 'suppliers', icon: Users, color: '#3b82f6' },
  { id: 'customers', icon: UsersRound, color: '#ec4899' },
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

  const currentUser = useStore((state: AppState) => state.currentUser);
  const hideNumbers = useStore((state: AppState) => state.hideNumbers);
  const toggleHideNumbers = useStore((state: AppState) => state.toggleHideNumbers);

  const documents = useStore((state: AppState) => state.documents);
  const products = useStore((state: AppState) => state.products);
  const customers = useStore((state: AppState) => state.customers);

  const todayStr = now.toISOString().split('T')[0] ?? '';
  const todayInvoices = documents.filter(
    (d: ErpDocument) =>
      (d.type === 'invoice' || d.type === 'فاتورة') &&
      d.date?.startsWith(todayStr) &&
      d.status !== 'cancelled' &&
      d.status !== 'ملغاة'
  );
  const todaySales = todayInvoices.reduce(
    (sum: number, doc: ErpDocument) => sum + (doc.total || 0),
    0
  );
  const todayTransactions = todayInvoices.length;
  const lowStockCount = products.filter(
    (p: Product) => p.shopStock + p.warehouseStock <= p.minStock
  ).length;
  const totalDebt = customers.reduce((sum: number, c: Customer) => sum + (c.debt || 0), 0);

  // eslint-disable-next-line unused-imports/no-unused-vars
  const { isOnline, pendingOps } = useServerConnection();

  const [time, setTime] = useState(now);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const allowedMenuItems = menuItems.filter(item => {
    if (currentUser?.role === 'admin') return true;
    if (currentUser?.role === 'cashier') {
      // Cashier is restricted
      return ['pos', 'inventory', 'customers'].includes(item.id ?? '');
    }
    return true; // fallback
  });

  // eslint-disable-next-line unused-imports/no-unused-vars
  const activeItem = allowedMenuItems.find(m => m.id === activeTab) || allowedMenuItems[0];

  return (
    <div
      className="flex h-screen overflow-hidden bg-slate-50"
      dir={t.dir}
      style={{ fontFamily: "'Tajawal','Inter',system-ui,sans-serif" }}
    >
      {/* ── SIDEBAR ──────────────────────────────────────────────────────────── */}
      <aside
        onMouseEnter={() => setSidebarExpanded(true)}
        onMouseLeave={() => setSidebarExpanded(false)}
        style={{
          width: sidebarExpanded ? 200 : 64,
          transition: 'width 0.3s cubic-bezier(0.4,0,0.2,1)',
          background: '#ffffff',
          borderRight: '1px solid #e2e8f0',
          boxShadow: '2px 0 15px rgba(0,0,0,0.02)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          zIndex: 100,
          overflow: 'hidden',
        }}
      >
        {/* Logo */}
        <div
          style={{
            padding: '16px 0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: sidebarExpanded ? 'flex-start' : 'center',
            paddingLeft: sidebarExpanded ? 16 : 0,
            gap: 12,
            borderBottom: '1px solid #f1f5f9',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              flexShrink: 0,
              background: 'linear-gradient(135deg, #6366f1, #10b981)',
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(99,102,241,0.25)',
            }}
          >
            <Zap size={18} color="#fff" fill="#fff" />
          </div>
          <AnimatePresence>
            {sidebarExpanded && (
              <motion.div
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.2 }}
                style={{ overflow: 'hidden', whiteSpace: 'nowrap' }}
              >
                <p style={{ color: '#0f172a', fontSize: 14, fontWeight: 900, lineHeight: 1.1 }}>
                  يونس POS
                </p>
                <p
                  style={{
                    color: '#64748b',
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: 1.2,
                    textTransform: 'uppercase',
                  }}
                >
                  ERP v2.0
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Live clock strip */}
        <div
          style={{
            padding: '8px 0',
            display: 'flex',
            justifyContent: 'center',
            borderBottom: '1px solid #f1f5f9',
            flexShrink: 0,
            background: '#f8fafc',
          }}
        >
          <span
            style={{
              fontSize: sidebarExpanded ? 12 : 10,
              fontWeight: 800,
              color: '#475569',
              fontFamily: 'monospace',
              letterSpacing: 0.5,
            }}
          >
            {sidebarExpanded
              ? time.toLocaleTimeString('fr-DZ')
              : time.toLocaleTimeString('fr-DZ', { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>

        {/* Nav */}
        <nav
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '10px 8px',
            overflowY: 'auto',
          }}
          className="custom-scrollbar"
        >
          {allowedMenuItems.map(item => {
            const isActive = activeTab === item.id;
            const label = t.menu[item.id as keyof typeof t.menu];
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                title={label}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '10px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  border: 'none',
                  transition: 'all 0.2s ease',
                  position: 'relative',
                  justifyContent: sidebarExpanded ? 'flex-start' : 'center',
                  background: isActive ? `${item.color}15` : 'transparent',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  if (!isActive) (e.currentTarget as HTMLElement).style.background = '#f1f5f9';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  if (!isActive) (e.currentTarget as HTMLElement).style.background = 'transparent';
                }}
              >
                <item.icon
                  size={20}
                  color={isActive ? item.color : '#64748b'}
                  style={{ flexShrink: 0, transition: 'color 0.2s' }}
                />
                <AnimatePresence>
                  {sidebarExpanded && (
                    <motion.span
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -6 }}
                      transition={{ duration: 0.15 }}
                      style={{
                        fontSize: 13,
                        fontWeight: 800,
                        whiteSpace: 'nowrap',
                        color: isActive ? '#0f172a' : '#64748b',
                      }}
                    >
                      {label}
                    </motion.span>
                  )}
                </AnimatePresence>
                {isActive && (
                  <motion.div
                    layoutId="active-dot"
                    style={{
                      position: 'absolute',
                      [t.dir === 'rtl' ? 'left' : 'right']: -4,
                      width: 4,
                      height: '60%',
                      top: '20%',
                      background: item.color,
                      borderRadius: 4,
                    }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer */}
        <div
          style={{
            borderTop: '1px solid #f1f5f9',
            padding: '12px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            flexShrink: 0,
            background: '#f8fafc',
          }}
        >
          {sidebarExpanded && currentUser && (
            <div className="flex flex-col items-center justify-center py-4 border-t border-slate-100 bg-slate-50/50">
              <div className="w-10 h-10 bg-indigo-100 text-indigo-700 rounded-full flex items-center justify-center font-bold shadow-inner mb-2">
                {currentUser.name.charAt(0)}
              </div>
              <span className="text-xs font-bold text-slate-700">{currentUser.name}</span>
              <span className="text-[10px] text-slate-400 font-mono mt-0.5 uppercase">
                {currentUser.role}
              </span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              gap: 6,
              justifyContent: sidebarExpanded ? 'flex-start' : 'center',
            }}
          >
            <button
              onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
              title="تغيير اللغة"
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                border: '1px solid #e2e8f0',
                background: '#ffffff',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#64748b',
                fontSize: 12,
                fontWeight: 900,
                transition: 'all 0.2s',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
              }}
              onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) =>
                ((e.currentTarget as HTMLElement).style.background = '#f1f5f9')
              }
              onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) =>
                ((e.currentTarget as HTMLElement).style.background = '#ffffff')
              }
            >
              {lang === 'ar' ? 'FR' : 'ع'}
            </button>
            {sidebarExpanded && (
              <motion.button
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                onClick={onLogout}
                style={{
                  flex: 1,
                  height: 32,
                  borderRadius: 8,
                  border: '1px solid #fecaca',
                  background: '#fff5f5',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  color: '#ef4444',
                  fontSize: 12,
                  fontWeight: 800,
                  padding: '0 12px',
                  transition: 'all 0.2s',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) =>
                  ((e.currentTarget as HTMLElement).style.background = '#fee2e2')
                }
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) =>
                  ((e.currentTarget as HTMLElement).style.background = '#fff5f5')
                }
              >
                <LogOut size={14} />
                <span>خروج</span>
              </motion.button>
            )}
          </div>

          {!sidebarExpanded && (
            <button
              onClick={onLogout}
              title={t.logout}
              style={{
                width: '100%',
                height: 32,
                borderRadius: 8,
                border: '1px solid #fecaca',
                background: '#fff5f5',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto',
              }}
            >
              <LogOut size={16} color="#ef4444" />
            </button>
          )}
        </div>
      </aside>

      {/* ── MAIN AREA ────────────────────────────────────────────────────────── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* ── TOP BAR (hidden on POS) ───────────────────────────────────────── */}
        {!isPos && (
          <header
            style={{
              height: 56,
              background: '#ffffff/80',
              backdropFilter: 'blur(12px)',
              borderBottom: `1px solid #e2e8f0`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 24px',
              flexShrink: 0,
              gap: 12,
              zIndex: 50,
            }}
          >
            {/* Breadcrumb */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="p-1.5 bg-indigo-50 rounded-lg">
                <Activity size={16} color="#6366f1" />
              </div>
              <span style={{ color: '#64748b', fontSize: 13, fontWeight: 700 }}>يونس ERP</span>
              <ChevronRight
                size={14}
                color="#94a3b8"
                style={{ transform: t.dir === 'rtl' ? 'scaleX(-1)' : undefined }}
              />
              <span style={{ color: '#0f172a', fontSize: 14, fontWeight: 900 }}>
                {t.menu[activeTab as keyof typeof t.menu]}
              </span>
            </div>

            {/* Right controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {/* Date/time */}
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#475569',
                  fontFamily: 'monospace',
                  letterSpacing: 0.5,
                  background: '#f1f5f9',
                  padding: '6px 12px',
                  borderRadius: 10,
                  border: '1px solid #e2e8f0',
                }}
              >
                {time.toLocaleDateString('ar-DZ')} — {time.toLocaleTimeString('fr-DZ')}
              </span>

              {/* Privacy Mode Toggle */}
              <button
                onClick={toggleHideNumbers}
                title={hideNumbers ? 'إظهار الأرقام' : 'إخفاء الأرقام'}
                className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center transition-all shadow-sm"
              >
                {hideNumbers ? (
                  <EyeOff size={16} className="text-pink-500" />
                ) : (
                  <Eye size={16} className="text-slate-500" />
                )}
              </button>

              {/* Mobile Connect QR */}
              <button
                onClick={() => setShowQRModal(true)}
                title="توصيل هاتف المدير"
                className="w-9 h-9 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 flex items-center justify-center transition-all shadow-sm"
              >
                <Smartphone size={16} className="text-indigo-600" />
              </button>

              {/* Bell */}
              <button className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center relative transition-all shadow-sm">
                <Bell size={16} color="#64748b" />
                <span
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    width: 8,
                    height: 8,
                    background: '#ef4444',
                    borderRadius: '50%',
                    border: '2px solid white',
                  }}
                />
              </button>

              {/* User chip */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '4px 16px 4px 6px',
                  borderRadius: 14,
                  background: '#f8fafc',
                  border: `1px solid #e2e8f0`,
                }}
              >
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 10,
                    background: 'linear-gradient(135deg,#6366f1,#10b981)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyItems: 'center',
                    fontSize: 10,
                    fontWeight: 900,
                    color: '#fff',
                    letterSpacing: 0.5,
                    paddingRight: 6,
                  }}
                >
                  AM
                </div>
                <div style={{ lineHeight: 1.2 }}>
                  <p style={{ fontSize: 12, fontWeight: 900, color: '#0f172a' }}>{t.admin}</p>
                  <p style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>{t.adminRole}</p>
                </div>
              </div>
            </div>
          </header>
        )}

        {/* ── PAGE CONTENT ─────────────────────────────────────────────────── */}
        <main
          style={{
            flex: 1,
            overflow: 'auto',
            padding: isPos ? '6px' : '20px',
          }}
          className="custom-scrollbar"
        >
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            style={{ height: '100%' }}
          >
            {children}
          </motion.div>
        </main>
      </div>

      {/* ── QR CODE MODAL ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showQRModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(255,255,255,0.8)',
              backdropFilter: 'blur(12px)',
              display: 'flex',
              alignItems: 'center',
              justifyItems: 'center',
              justifyContent: 'center',
            }}
            onClick={() => setShowQRModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
              className="bg-white p-8 rounded-[32px] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.1)] border border-slate-100 flex flex-col items-center relative max-w-sm w-[90%]"
            >
              <button
                onClick={() => setShowQRModal(false)}
                className="absolute top-4 left-4 p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-full transition-all"
              >
                <X size={20} />
              </button>

              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-indigo-500 to-purple-500 flex items-center justify-center text-white mb-4 shadow-lg shadow-indigo-500/20">
                <Smartphone size={28} />
              </div>

              <h2 className="text-xl font-black text-slate-800 mb-2">
                بوابة الهاتف (المدير والموظف)
              </h2>
              <p className="text-sm text-slate-500 mb-6 leading-relaxed text-center font-semibold">
                قم بمسح كود QR باستخدام كاميرا هاتفك للدخول المباشر إلى التطبيق الميداني.
              </p>

              <div className="bg-white p-4 rounded-2xl border-2 border-slate-100 shadow-sm">
                <QRCodeSVG value={mobileAppUrl} size={200} level="H" includeMargin={false} />
              </div>

              <div className="mt-6 p-3 bg-slate-50 rounded-xl w-full border border-slate-100 text-center">
                <p className="text-xs font-bold text-slate-600 font-mono tracking-wider">
                  {mobileAppUrl}
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ChatWidget
        context={{
          todaySales,
          todayTransactions,
          lowStockCount,
          totalDebt,
        }}
      />
    </div>
  );
}
