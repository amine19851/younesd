import React, { useState, useEffect, useRef, useMemo } from 'react';
import { MobileAPI } from '../api/client';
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
  Smartphone,
  X,
  Menu,
  Landmark,
  Receipt,
  Building2,
  HandCoins,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { BrandMark } from './BrandMark';
import { MobileQuickPairModal } from './MobileQuickPairModal';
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
import { notify } from '../shared/notify';
import type { AppNotification } from '../shared/types/notifications';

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

const HeaderClock = React.memo(function HeaderClock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div
      className="hidden xl:flex items-center px-2.5 py-1.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200/60 dark:border-slate-700 shadow-sm font-mono tabular-nums text-[11px] font-bold text-slate-500 dark:text-slate-300"
      dir="ltr"
    >
      {time.toLocaleTimeString('fr-DZ')}
    </div>
  );
});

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

  const [showQRModal, setShowQRModal] = useState(false);
  const [pendingOcrCount, setPendingOcrCount] = useState(0);
  const [pendingMobileReceiptsCount, setPendingMobileReceiptsCount] = useState(0);
  const [pendingMobileReviewCount, setPendingMobileReviewCount] = useState(0);
  const [pendingMobileCountsCount, setPendingMobileCountsCount] = useState(0);
  const [pendingMobileGhostCount, setPendingMobileGhostCount] = useState(0);

  useEffect(() => {
    const canSeeOcr = currentUser?.role?.name === 'admin' || currentUser?.role?.name === 'manager';
    if (!canSeeOcr) return;
    let isMounted = true;
    const isAdmin = currentUser?.role?.name === 'admin';
    const refreshMobileBadges = () => {
      if (typeof MobileAPI.getPendingOcrDrafts === 'function') {
        MobileAPI.getPendingOcrDrafts('pending')
          .then(res => {
            if (isMounted && res?.success && Array.isArray(res.drafts)) {
              setPendingOcrCount(res.drafts.length);
            }
          })
          .catch(() => {});
      }
      if (typeof MobileAPI.getPendingReceipts === 'function') {
        MobileAPI.getPendingReceipts()
          .then(res => {
            if (isMounted && res?.success && Array.isArray(res.receipts)) {
              setPendingMobileReceiptsCount(res.receipts.length);
            }
          })
          .catch(() => {});
      }
      const transfersPromise =
        typeof MobileAPI.getPendingTransfers === 'function'
          ? MobileAPI.getPendingTransfers().catch(() => null)
          : Promise.resolve(null);
      const editsPromise =
        isAdmin && typeof MobileAPI.getPendingProductEdits === 'function'
          ? MobileAPI.getPendingProductEdits().catch(() => null)
          : Promise.resolve(null);
      void Promise.all([transfersPromise, editsPromise]).then(([tRes, eRes]) => {
        if (!isMounted) return;
        const tCount = tRes?.success && Array.isArray(tRes.transfers) ? tRes.transfers.length : 0;
        const eCount = eRes?.success && Array.isArray(eRes.edits) ? eRes.edits.length : 0;
        setPendingMobileReviewCount(tCount + eCount);
      });
      if (typeof MobileAPI.getPendingCounts === 'function') {
        MobileAPI.getPendingCounts()
          .then(res => {
            if (isMounted && res?.success && Array.isArray(res.counts)) {
              setPendingMobileCountsCount(res.counts.length);
            }
          })
          .catch(() => {});
      }
      if (typeof MobileAPI.getGhostItems === 'function') {
        MobileAPI.getGhostItems('pending')
          .then(rows => {
            if (isMounted && Array.isArray(rows)) {
              setPendingMobileGhostCount(rows.length);
            }
          })
          .catch(() => {});
      }
    };
    refreshMobileBadges();
    const handlePhoneOcrArrived = (event: Event) => {
      refreshMobileBadges();
      const detail = (
        event as CustomEvent<{ meta?: { supplierName?: string }; products?: unknown[] } | undefined>
      ).detail;
      const supName =
        typeof detail?.meta?.supplierName === 'string' ? detail.meta.supplierName.trim() : '';
      const count = Array.isArray(detail?.products) ? detail.products.length : 0;
      const msg = supName
        ? `وصلت فاتورة OCR جديدة من الهاتف (${supName}${count > 0 ? ` — ${count} صنف` : ''})، جاهزة للمراجعة في أوامر الشراء.`
        : `وصلت فاتورة OCR جديدة من الهاتف${count > 0 ? ` (${count} صنف)` : ''}، جاهزة للمراجعة في أوامر الشراء.`;
      notify.info(msg);
    };
    window.addEventListener('phone_scan_ocr_invoice', handlePhoneOcrArrived);
    window.addEventListener('mobile-ocr-drafts-updated', refreshMobileBadges);
    window.addEventListener('mobile-po-receipts-updated', refreshMobileBadges);
    window.addEventListener('mobile-transfers-updated', refreshMobileBadges);
    window.addEventListener('mobile-product-edits-updated', refreshMobileBadges);
    window.addEventListener('mobile-counts-updated', refreshMobileBadges);
    return () => {
      isMounted = false;
      window.removeEventListener('phone_scan_ocr_invoice', handlePhoneOcrArrived);
      window.removeEventListener('mobile-ocr-drafts-updated', refreshMobileBadges);
      window.removeEventListener('mobile-po-receipts-updated', refreshMobileBadges);
      window.removeEventListener('mobile-transfers-updated', refreshMobileBadges);
      window.removeEventListener('mobile-product-edits-updated', refreshMobileBadges);
      window.removeEventListener('mobile-counts-updated', refreshMobileBadges);
    };
  }, [currentUser?.role?.name]);

  const products = useStore(state => state.products);
  const [showNotifications, setShowNotifications] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const lowStockCount = useMemo(() => {
    return products.filter(p => {
      const total = Number(p.shopStock || 0) + Number(p.warehouseStock || 0);
      return total <= (p.minStock ?? 5);
    }).length;
  }, [products]);

  const [bootIso] = useState(() => new Date().toISOString());

  const notifications = useMemo<AppNotification[]>(() => {
    const list: AppNotification[] = [];
    if (unsentCount > 0) {
      list.push({
        id: 'notif-outbox',
        severity: 'warning',
        category: 'sync',
        title: 'صندوق الإرسال (Outbox)',
        message: `توجد ${unsentCount} عمليات معلقة تنتظر المزامنة. انقر للمراجعة والإرسال الفوري.`,
        meta: { count: unsentCount },
        status: 'open',
        dedupKey: 'outbox-pending',
        createdAt: bootIso,
      });
    }
    if (lowStockCount > 0) {
      list.push({
        id: 'notif-low-stock',
        severity: 'error',
        category: 'low_stock',
        title: 'تنبيه نواقص المخزون',
        message: `يوجد ${lowStockCount} منتج وصل إلى الحد الأدنى أو نفد. انقر للانتقال للمخزون.`,
        meta: { count: lowStockCount },
        status: 'open',
        dedupKey: 'inventory-low-stock',
        createdAt: bootIso,
      });
    }
    if (pendingOcrCount > 0) {
      list.push({
        id: 'notif-mobile-ocr',
        severity: 'warning',
        category: 'mobile_ocr',
        title: 'فواتير OCR من الهاتف',
        message: `توجد ${pendingOcrCount} فاتورة مورد ممسوحة بالهاتف بانتظار المراجعة والاعتماد.`,
        meta: { count: pendingOcrCount },
        status: 'open',
        dedupKey: 'mobile-ocr-pending',
        createdAt: bootIso,
      });
    }
    if (pendingMobileReceiptsCount > 0) {
      list.push({
        id: 'notif-mobile-receipts',
        severity: 'warning',
        category: 'mobile_receipts',
        title: 'استلامات بضاعة من الهاتف',
        message: `يوجد ${pendingMobileReceiptsCount} طلب استلام من الهاتف بانتظار الاعتماد في أوامر الشراء.`,
        meta: { count: pendingMobileReceiptsCount },
        status: 'open',
        dedupKey: 'mobile-receipts-pending',
        createdAt: bootIso,
      });
    }
    if (pendingMobileReviewCount > 0) {
      list.push({
        id: 'notif-mobile-warehouse',
        severity: 'info',
        category: 'mobile_warehouse',
        title: 'طلبات تحويل وتعديل من الهاتف',
        message: `يوجد ${pendingMobileReviewCount} طلب تحويل أو تعديل سعر/باركود بانتظار المراجعة.`,
        meta: { count: pendingMobileReviewCount },
        status: 'open',
        dedupKey: 'mobile-warehouse-pending',
        createdAt: bootIso,
      });
    }
    if (pendingMobileCountsCount > 0) {
      list.push({
        id: 'notif-mobile-counts',
        severity: 'info',
        category: 'mobile_counts',
        title: 'قراءات جرد معلقة من الهاتف',
        message: `توجد ${pendingMobileCountsCount} قراءة جرد واردة من الهاتف بانتظار المراجعة والاعتماد.`,
        meta: { count: pendingMobileCountsCount },
        status: 'open',
        dedupKey: 'mobile-counts-pending',
        createdAt: bootIso,
      });
    }
    if (pendingMobileGhostCount > 0) {
      list.push({
        id: 'notif-mobile-ghosts',
        severity: 'warning',
        category: 'mobile_ghosts',
        title: 'أصناف غير معرّفة من الهاتف',
        message: `رُصد ${pendingMobileGhostCount} باركود غير مسجل بالكتالوج من الهاتف بانتظار الربط أو الإنشاء.`,
        meta: { count: pendingMobileGhostCount },
        status: 'open',
        dedupKey: 'mobile-ghosts-pending',
        createdAt: bootIso,
      });
    }
    return list;
  }, [
    unsentCount,
    lowStockCount,
    pendingOcrCount,
    pendingMobileReceiptsCount,
    pendingMobileReviewCount,
    pendingMobileCountsCount,
    pendingMobileGhostCount,
    bootIso,
  ]);

  const totalNotifications = notifications.length;

  useEffect(() => {
    if (!showNotifications) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showNotifications]);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  useEffect(() => {
    const handleOpenDrawer = () => setIsDrawerOpen(true);
    window.addEventListener('open-pos-drawer', handleOpenDrawer);
    return () => window.removeEventListener('open-pos-drawer', handleOpenDrawer);
  }, []);

  useEffect(() => {
    if (!isDrawerOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc, { capture: true });
    return () => window.removeEventListener('keydown', handleEsc, { capture: true });
  }, [isDrawerOpen]);

  const allowedMenuItems = menuItems.filter(item => {
    if (currentUser?.role.name === 'admin') return true;
    if (currentUser?.role.name === 'cashier') {
      return ['pos', 'dashboard'].includes(item.id ?? '');
    }
    return true; // fallback
  });

  return (
    <div
      className="flex flex-col h-screen overflow-hidden bg-slate-50 dark:bg-slate-950"
      dir={t.dir}
    >
      {/* ── UNIFIED TOP NAVIGATION BAR ──────────────────────────────────────── */}
      {!isPos && (
        <header className="no-print h-16 flex items-center justify-between px-3 xl:px-4 shrink-0 shadow-sm z-50 bg-white/80 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200/70 dark:border-slate-800">
          {/* Left Side: Logo & Navigation */}
          <div className="flex items-center gap-2 xl:gap-4 h-full min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              aria-label="فتح القائمة"
              className="md:hidden w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-all shadow-sm text-slate-700 dark:text-slate-200"
            >
              <Menu size={20} />
            </button>
            {/* Logo */}
            <div className="flex items-center gap-2.5 shrink-0">
              <BrandMark className="w-9 h-9 xl:w-10 xl:h-10 shrink-0 rounded-xl shadow-md shadow-indigo-500/25" />
              <div className="flex flex-col">
                <span className="text-sm xl:text-[15px] font-black text-slate-800 dark:text-slate-100 leading-none">
                  يونس POS
                </span>
                <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-1 font-mono">
                  ERP v1.1.1
                </span>
              </div>
            </div>

            {/* Divider */}
            <div className="w-px h-7 bg-slate-200/60 dark:bg-slate-800 hidden md:block"></div>

            {/* Navigation Links */}
            <nav className="hidden md:flex items-center gap-0.5 xl:gap-1 h-full overflow-x-auto custom-scrollbar">
              {allowedMenuItems.map(item => {
                const isActive = activeTab === item.id;
                const label = t.menu[item.id as keyof typeof t.menu];
                return (
                  <a
                    key={item.id}
                    href={`#/${item.id}`}
                    onClick={() => setActiveTab(item.id)}
                    className={`relative flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-xl whitespace-nowrap shrink-0 transition-all duration-200 group ${
                      isActive
                        ? 'text-slate-900 dark:text-white font-bold'
                        : 'text-slate-500 dark:text-slate-400 font-semibold hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="active-nav-bg"
                        className="absolute inset-0 rounded-xl"
                        style={{ backgroundColor: `${item.color}18` }}
                        transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
                      />
                    )}
                    <item.icon
                      size={16}
                      className="relative z-10 transition-transform duration-200 group-hover:scale-110 shrink-0"
                      color={isActive ? item.color : 'currentColor'}
                    />
                    <span className="relative z-10 text-xs xl:text-[13px]">{label}</span>
                  </a>
                );
              })}
            </nav>
          </div>

          {/* Right Side: Controls */}
          <div className="flex items-center gap-2 xl:gap-2.5 h-full shrink-0">
            {/* Unsent Sales Badge (ARCH-1 PR1) */}
            <UnsentSalesBadge lang={lang} onClick={() => setShowOutboxModal(true)} />

            {/* Live Clock (isolated memoized component so Layout does not re-render 60x/min) */}
            <HeaderClock />

            {/* QR Code */}
            <button
              onClick={() => setShowQRModal(true)}
              title="توصيل الهاتف"
              className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 flex items-center justify-center transition-all shadow-sm"
            >
              <Smartphone size={16} className="text-indigo-600 dark:text-indigo-400" />
            </button>

            {/* Language Switcher */}
            <button
              onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
              title="تغيير اللغة"
              className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center transition-all shadow-sm font-bold text-[11px] text-slate-500 dark:text-slate-300"
            >
              {lang === 'ar' ? 'FR' : 'ع'}
            </button>

            {/* Notifications */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                aria-label={t.notifications}
                onClick={() => setShowNotifications(prev => !prev)}
                className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center relative transition-all shadow-sm"
              >
                <Bell size={16} className="text-slate-500 dark:text-slate-300" />
                {totalNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-rose-500 text-white rounded-full text-[10px] font-black flex items-center justify-center border-2 border-white shadow-xs">
                    {totalNotifications}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {showNotifications && (
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-80 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-150 dark:border-slate-800 p-4 z-50 text-right"
                  >
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-3">
                      <span className="font-black text-slate-800 dark:text-slate-100 text-sm">
                        التنبيهات والإشعارات
                      </span>
                      <span className="text-[11px] font-bold text-slate-400 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">
                        {totalNotifications} جديد
                      </span>
                    </div>

                    <div className="space-y-2.5 max-h-72 overflow-y-auto">
                      {totalNotifications === 0 ? (
                        <div className="py-6 text-center text-slate-400 dark:text-slate-500 text-xs font-bold">
                          🎉 لا توجد تنبيهات جديدة، كل العمليات مستقرة!
                        </div>
                      ) : (
                        notifications.map(notif => {
                          const isSync = notif.category === 'sync';
                          const isMobileOcr =
                            notif.category === 'mobile_ocr' || notif.category === 'mobile_receipts';
                          const isMobileWarehouse =
                            notif.category === 'mobile_warehouse' ||
                            notif.category === 'mobile_counts' ||
                            notif.category === 'mobile_ghosts';
                          const count = Number(notif.meta?.count ?? 0);
                          return (
                            <div
                              key={notif.id}
                              onClick={() => {
                                if (isSync) {
                                  setShowOutboxModal(true);
                                } else if (isMobileOcr) {
                                  try {
                                    window.sessionStorage.setItem(
                                      'superpos:pending-suppliers-tab',
                                      'purchaseOrders'
                                    );
                                  } catch {
                                    // ignore
                                  }
                                  setActiveTab('suppliers');
                                  window.dispatchEvent(new CustomEvent('open-supplier-po-tab'));
                                } else if (isMobileWarehouse) {
                                  try {
                                    window.sessionStorage.setItem(
                                      'superpos:pending-inventory-tab',
                                      'mobile_audit'
                                    );
                                    const subTab =
                                      notif.category === 'mobile_ghosts'
                                        ? 'ghosts'
                                        : notif.category === 'mobile_warehouse'
                                          ? 'transfers'
                                          : 'counts';
                                    window.sessionStorage.setItem(
                                      'superpos:pending-mobile-audit-subtab',
                                      subTab
                                    );
                                  } catch {
                                    // ignore
                                  }
                                  setActiveTab('inventory');
                                  window.dispatchEvent(new CustomEvent('open-mobile-audit-tab'));
                                } else {
                                  setActiveTab('inventory');
                                }
                                setShowNotifications(false);
                              }}
                              className={
                                isSync
                                  ? 'p-3 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100/80 dark:hover:bg-amber-900/50 border border-amber-200/70 dark:border-amber-800/60 rounded-xl cursor-pointer transition-all'
                                  : isMobileOcr
                                    ? 'p-3 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 border border-indigo-200/70 dark:border-indigo-800/60 rounded-xl cursor-pointer transition-all'
                                    : 'p-3 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100/80 dark:hover:bg-rose-900/50 border border-rose-200/70 dark:border-rose-800/60 rounded-xl cursor-pointer transition-all'
                              }
                            >
                              <div
                                className={`flex items-center justify-between font-bold text-xs mb-1 ${
                                  isSync
                                    ? 'text-amber-900 dark:text-amber-200'
                                    : isMobileOcr
                                      ? 'text-indigo-900 dark:text-indigo-200'
                                      : 'text-rose-900 dark:text-rose-200'
                                }`}
                              >
                                <span>{notif.title}</span>
                                {count > 0 && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${
                                      isSync
                                        ? 'bg-amber-200 dark:bg-amber-900/70 text-amber-800 dark:text-amber-200'
                                        : isMobileOcr
                                          ? 'bg-indigo-200 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200'
                                          : 'bg-rose-200 dark:bg-rose-900/70 text-rose-800 dark:text-rose-200'
                                    }`}
                                  >
                                    {count}
                                  </span>
                                )}
                              </div>
                              <p
                                className={`text-[11px] leading-relaxed ${
                                  isSync
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : isMobileOcr
                                      ? 'text-indigo-700 dark:text-indigo-300'
                                      : 'text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {notif.message}
                              </p>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Divider */}
            <div className="w-px h-6 bg-slate-200/60 dark:bg-slate-800 mx-0.5"></div>

            {/* User Profile & Logout */}
            <div className="flex items-center gap-1.5 ps-1">
              <div className="hidden xl:flex flex-col items-end">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">
                  {currentUser?.fullName || currentUser?.fullName || t.admin}
                </span>
                <span className="text-[10px] font-bold text-slate-400 capitalize">
                  {currentUser?.role?.name || t.adminRole}
                </span>
              </div>
              <div className="w-9 h-9 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200/60 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-black text-sm uppercase shadow-sm">
                {(currentUser?.fullName || currentUser?.fullName || 'A').charAt(0)}
              </div>
              <button
                data-testid="logout-button"
                onClick={handleLogoutClick}
                title={t.logout}
                className="w-9 h-9 ms-1 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-100 dark:border-rose-900/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 flex items-center justify-center transition-all shadow-sm group"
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
        className={`flex-1 min-h-0 custom-scrollbar relative ${isPos ? 'overflow-hidden' : 'overflow-auto'}`}
        style={{ padding: isPos ? '0px' : '20px' }}
      >
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="h-full min-h-0"
        >
          {children}
        </motion.div>
      </main>

      {/* ── UNIFIED QUICK-PAIR & APK DOWNLOAD MODAL ─────────────────────── */}
      <MobileQuickPairModal
        isOpen={showQRModal}
        onClose={() => setShowQRModal(false)}
        userRole={currentUser?.role?.name}
        closeLabel={t.close}
        onOpenSettings={() => setActiveTab('settings')}
        onOpenMobileAudit={() => {
          try {
            window.sessionStorage.setItem('superpos:pending-inventory-tab', 'mobile_audit');
          } catch {
            // ignore
          }
          setActiveTab('inventory');
          window.dispatchEvent(new CustomEvent('open-mobile-audit-tab'));
        }}
      />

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
              role="dialog"
              aria-modal="true"
              aria-label="قائمة التنقل"
              initial={{ x: t.dir === 'rtl' ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: t.dir === 'rtl' ? '100%' : '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className={`no-print fixed top-0 bottom-0 ${t.dir === 'rtl' ? 'right-0' : 'left-0'} w-72 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-2xl z-[9991] flex flex-col`}
            >
              <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <BrandMark className="w-10 h-10 shrink-0 rounded-xl shadow-md shadow-indigo-500/25" />
                  <div className="flex flex-col">
                    <span className="text-[15px] font-black text-slate-800 dark:text-slate-100 leading-none">
                      يونس POS
                    </span>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1 font-mono">
                      ERP v1.1.1
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={t.close}
                  onClick={() => setIsDrawerOpen(false)}
                  className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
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
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-bold'
                            : 'text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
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

              <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-200 font-black text-sm uppercase shadow-sm">
                      {(currentUser?.fullName || 'A').charAt(0)}
                    </div>
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">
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
                    className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-100 dark:border-rose-900/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 flex items-center justify-center transition-all shadow-sm group"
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
                    className="flex-1 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-all font-bold text-xs text-slate-500 dark:text-slate-300"
                  >
                    {lang === 'ar' ? 'Français' : 'العربية'}
                  </button>
                  <button
                    onClick={() => {
                      setShowQRModal(true);
                      setIsDrawerOpen(false);
                    }}
                    className="flex-1 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-900/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-all font-bold text-xs text-indigo-600 dark:text-indigo-400 flex items-center justify-center gap-2"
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
