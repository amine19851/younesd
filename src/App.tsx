import { logger } from './shared/utils/logger';
import type { LedgerEntry, ErpDocument } from './shared/types';
import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { parseProduct, parseCustomer } from './shared/utils/parseProduct';
import { parseSettings } from './modules/Settings/parseSettings';
import { reconcileProducts, reconcileCustomers } from './db/reconcile';
import { Wifi, RefreshCw, Lock, ShoppingCart } from 'lucide-react';
import { ErrorBoundary } from './core/errors/ErrorBoundary';
import { ModuleErrorBoundary } from './core/errors/ModuleErrorBoundary';
import { POSErrorBoundary } from './modules/Sales/POS/components/POSErrorBoundary';
import toast from 'react-hot-toast';
import { CustomersAPI, ProductsAPI, SystemAPI, getApiBase, apiFetch } from './api/client';

// استيراد المكونات الأساسية (التي يجب تحميلها فوراً)
import PinLogin from './components/PinLogin';
import Layout from './components/Layout';
import SystemDiagnostic from './components/SystemDiagnostic';
import ChangePinScreen from './components/ChangePinScreen';
import { CommandPalette } from './components/CommandPalette';
import { lazyWithRetry } from './shared/utils/lazyWithRetry';

// تطبيق التحميل الكسول (Lazy Loading) للمكونات الثقيلة مع معالجة التحديث التلقائي الفوري
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'), 'Dashboard');
const POSModule = lazyWithRetry(() => import('./modules/Sales/POS'), 'POSModule');
const Treasury = lazyWithRetry(() => import('./modules/Treasury/index'), 'Treasury');
const Expenses = lazyWithRetry(() => import('./modules/Expenses/index'), 'Expenses');
const Assets = lazyWithRetry(() => import('./modules/Assets/index'), 'Assets');
const Loans = lazyWithRetry(() => import('./modules/Loans/index'), 'Loans');
const Inventory = lazyWithRetry(() => import('./modules/Inventory/index'), 'Inventory');
const CustomersModule = lazyWithRetry(() => import('./modules/Sales/Customers'), 'CustomersModule');
const Suppliers = lazyWithRetry(() => import('./modules/Purchases/Suppliers/index'), 'Suppliers');
const Reports = lazyWithRetry(() => import('./modules/Reports/index'), 'Reports');
const Settings = lazyWithRetry(() => import('./modules/Settings/index'), 'Settings');
const CustomerDisplay = lazyWithRetry(
  () => import('./components/CustomerDisplay'),
  'CustomerDisplay'
);

// إدارة الحالة والمخزن
import { usePersistedState } from './hooks/usePersistedState';
import { useStore, type AppState } from './store/useStore';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useDisplaySettings } from './shared/utils/displaySettings';
import { migrateFromLocalStorage } from './db/migration';
import { migrateTreasuryFromLocalStorage } from './core/sync/treasuryMigration';

import { db } from './db/database';
import { syncEngine } from './core/sync/syncEngine';
import { migrateLegacyQueue, resumeBlockedItems } from './db/outbox';
import { reconcileServerDbEpoch } from './db/wipeClientState';

// Suppress Recharts ResizeObserver / dimension warnings that spam the console
const originalWarn = console.warn;
console.warn = (...args) => {
  if (
    typeof args[0] === 'string' &&
    args[0].includes('The width(-1) and height(-1) of chart should be greater than 0')
  )
    return;
  originalWarn(...args);
};

function DataDoctor() {
  useEffect(() => {
    if (localStorage.getItem('orphan_doctor_run_v1')) return;
    (async () => {
      try {
        const p_orders = await db.purchase_orders.toArray();
        const s_invs = await db.supplier_invoices.toArray();
        // @ts-expect-error - legacy table
        const d_invs = db.draft_invoices ? await db.draft_invoices.toArray() : [];

        type SupplierLike = { id: string | number; name?: string };
        const suppliers = (await db.suppliers.toArray()) as SupplierLike[];

        type OrphanSourceDoc = {
          id: string;
          supplierId?: string | number;
          type?: string;
          amount?: number;
          totalAmount?: number;
          total?: number;
          date: string;
          supplierName?: string;
          supplier_name?: string;
          supplier?: { name?: string };
          items?: unknown[];
          products?: unknown[];
          status?: string;
          auditNote?: string;
        };
        type OrphanTableKey = 'purchase_orders' | 'supplier_invoices' | 'draft_invoices';
        type OrphanDoc = {
          id: string;
          table: OrphanTableKey;
          type: string;
          amount: number;
          date: string;
          supplierId?: string | number;
          supplierName?: string;
          itemsCount: number;
          raw: OrphanSourceDoc;
        };

        const isOrphan = (doc: unknown) => {
          const d = doc as OrphanSourceDoc;
          return (
            !d.supplierId ||
            d.supplierId === '' ||
            !suppliers.some((s: SupplierLike) => s.id === d.supplierId)
          );
        };

        const mapDoc = (doc: unknown, table: OrphanTableKey): OrphanDoc => {
          const d = doc as OrphanSourceDoc;
          return {
            id: d.id,
            table,
            type: d.type || 'unknown',
            amount: d.amount || d.totalAmount || d.total || 0,
            date: d.date,
            supplierId: d.supplierId,
            supplierName: d.supplierName || d.supplier_name || d.supplier?.name,
            itemsCount: d.items?.length || d.products?.length || 0,
            raw: d,
          };
        };

        const orphans: OrphanDoc[] = [
          ...p_orders.filter(isOrphan).map((d: unknown) => mapDoc(d, 'purchase_orders')),
          ...s_invs.filter(isOrphan).map((d: unknown) => mapDoc(d, 'supplier_invoices')),
          ...d_invs.filter(isOrphan).map((d: unknown) => mapDoc(d, 'draft_invoices')),
        ];

        const logPayload: Array<Record<string, unknown>> = [];
        const tableMap = db as unknown as Record<
          OrphanTableKey,
          { delete?: (id: string) => Promise<void>; put?: (obj: unknown) => Promise<void> }
        >;

        for (const orphan of orphans) {
          let action = '';
          let reason = '';

          if (orphan.amount === 0 && orphan.itemsCount === 0) {
            action = 'delete';
            reason = 'zero-impact (amount 0, no items)';
          } else if (orphan.supplierName) {
            const match = suppliers.find((s: SupplierLike) => s.name === orphan.supplierName);
            if (match) {
              action = 're-link';
              reason = 'found exact name match';
              (orphan.raw as { supplierId: string | number }).supplierId = match.id;
            } else {
              action = 'quarantine';
              reason = 'has amount/items but supplier name not found in db';
            }
          } else {
            action = 'quarantine';
            reason = 'has amount/items but no supplier info to link';
          }

          logPayload.push({ ...orphan, action, reason, raw: undefined });

          if (action === 'delete') {
            const table = tableMap[orphan.table];
            if (table?.delete) {
              await table.delete(orphan.id);
            }
          } else if (action === 're-link') {
            const table = tableMap[orphan.table];
            if (table?.put) {
              await table.put(orphan.raw);
            }
          } else if (action === 'quarantine') {
            (orphan.raw as { status: string }).status = 'QUARANTINED_ORPHAN';
            (orphan.raw as { auditNote: string }).auditNote =
              'Quarantined due to missing supplierId';
            const table = tableMap[orphan.table];
            if (table?.put) {
              await table.put(orphan.raw);
            }
          }
        }

        if (logPayload.length > 0) {
          await apiFetch('/api/system/data-doctor/log', {
            method: 'POST',
            body: JSON.stringify(logPayload),
          });
        }
        localStorage.setItem('orphan_doctor_run_v1', 'true');
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);
  return null;
}

function App() {
  useDisplaySettings();
  const user = useStore(state => state.currentUser);
  const logout = useStore(state => state.logout);
  const fetchSession = useStore(state => state.fetchSession);

  const [sessionInitialized, setSessionInitialized] = useState(false);
  const [lastEnteredPin, setLastEnteredPin] = useState<string>('');

  useEffect(() => {
    fetchSession().then(() => setSessionInitialized(true));
  }, [fetchSession]);

  const [forceCrash, setForceCrash] = useState(window.location.hash === '#/__crashtest');

  // Tab Routing Logic (Wave 10)
  const isCashier = user?.role?.name === 'cashier';

  const [activeTab, setActiveTabState] = useState<string>(() => {
    const hash = window.location.hash.replace('#/', '');
    let candidate = 'pos';
    if (hash && hash !== '__crashtest') {
      candidate = hash;
    } else {
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get('tab');
      if (tabParam) {
        candidate = tabParam;
      } else {
        try {
          const stored = localStorage.getItem('younes_activeTab');
          if (stored) candidate = JSON.parse(stored);
        } catch {
          // ignore parse errors
        }
      }
    }
    return isCashier && !['pos', 'dashboard'].includes(candidate) ? 'pos' : candidate;
  });

  const setActiveTab = useCallback(
    (tab: string) => {
      const targetTab = isCashier && !['pos', 'dashboard'].includes(tab) ? 'pos' : tab;
      setActiveTabState(targetTab);
      window.location.hash = `/${targetTab}`;
      localStorage.setItem('younes_activeTab', JSON.stringify(targetTab));
    },
    [isCashier]
  );

  useEffect(() => {
    // 1. Clean up query param if present
    const currentUrlParams = new URLSearchParams(window.location.search);
    if (currentUrlParams.get('tab')) {
      window.history.replaceState({}, '', window.location.pathname + window.location.hash);
    }
    // 2. Set initial hash if missing
    if (!window.location.hash || window.location.hash === '#/') {
      window.history.replaceState({}, '', `${window.location.pathname}#/${activeTab}`);
    }
  }, [activeTab]);

  useEffect(() => {
    const handleHash = () => {
      const currentHash = window.location.hash;
      if (currentHash === '#/__crashtest') {
        setForceCrash(true);
        return;
      }

      const newTab = currentHash.replace('#/', '');
      if (newTab && newTab !== activeTab) {
        if (isCashier && !['pos', 'dashboard'].includes(newTab)) {
          setActiveTab('pos');
          return;
        }
        setActiveTabState(newTab);
        localStorage.setItem('younes_activeTab', JSON.stringify(newTab));
      }
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [activeTab, isCashier, setActiveTab, setForceCrash]);

  if (import.meta.env.DEV && forceCrash) {
    throw new Error('Test Crash');
  }

  useEffect(() => {
    const handleForceLogout = (e: Event) => {
      const reason = (e as CustomEvent<{ reason: string }>).detail?.reason;
      useStore.getState().logout();
      if (reason === 'idle') {
        // نحفظ السبب في sessionStorage ليُعرض في شاشة الدخول
        sessionStorage.setItem('logout_reason', 'idle');
      }
      window.location.reload();
    };
    window.addEventListener('force-logout', handleForceLogout);
    return () => window.removeEventListener('force-logout', handleForceLogout);
  }, []);

  const [lang, setLang] = usePersistedState<'ar' | 'fr'>('younes_lang', 'ar');

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // إعدادات الخادم والاتصال
  const defaultIp =
    window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
  const [serverIp, setServerIp] = usePersistedState<string>('younes_server_ip', defaultIp);
  const effectiveIp = !serverIp || serverIp === 'localhost' ? defaultIp : serverIp;

  const [isLoading, setIsLoading] = useState(true);
  const [connectionError, setConnectionError] = useState(false);
  const [hasSystemError] = useState(false);
  const [isLocked, setIsLocked] = useState(false);

  const setProducts = useStore((state: AppState) => state.setProducts);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const updateSettings = useStore((state: AppState) => state.updateSettings);
  const loadData = useStore((state: AppState) => state.loadData);

  // تشغيل المزامنة اللحظية
  useRealtimeSync(effectiveIp, !!user && !user.mustChangeCredentials);

  // تشغيل محرك المزامنة الخلفي بعد التحقق من تطابق جيل قاعدة البيانات (dbEpoch)
  useEffect(() => {
    if (!user || user.mustChangeCredentials) return;

    let cancelled = false;
    const bootSync = async () => {
      try {
        const health = await SystemAPI.health({ retries: 0, timeoutMs: 2500 }).catch(() => null);
        if (cancelled) return;
        const epochOutcome = await reconcileServerDbEpoch(health?.dbEpoch, {
          onBeforeWipe: () => syncEngine.stop(),
        });
        if (cancelled || epochOutcome === 'reset') return;
      } catch {
        /* offline boot proceeds normally */
      }
      if (cancelled) return;
      void resumeBlockedItems();
      syncEngine.start(10000); // كل 10 ثواني
    };

    void bootSync();
    return () => {
      cancelled = true;
      syncEngine.stop();
    };
  }, [user]);

  // تشغيل ترحيل البيانات مرة واحدة، ثم تحميل البيانات من القاعدة
  useEffect(() => {
    const initDB = async () => {
      await migrateFromLocalStorage(); // تأمين البيانات القديمة
      migrateTreasuryFromLocalStorage(); // ترحيل بيانات الخزينة
      await migrateLegacyQueue();

      // ONE-TIME FACTORY RESET & SANITIZATION (Requires Admin Approval)
      if (
        localStorage.getItem('admin_reset_approved') === 'true' &&
        !localStorage.getItem('system_sanitized_v1')
      ) {
        logger.debug('🧹 Running One-Time Factory Reset & Sanitization...');
        try {
          await db.transactions.clear();
          await db.ledger.clear();
          await db.documents.clear();
          await db.supplier_invoices.clear();
          await db.purchase_orders.clear();
          // @ts-expect-error - draft_invoices is a legacy table that may not exist on all clients
          if (db.draft_invoices) await db.draft_invoices.clear();
          await db.suppliers.clear();

          localStorage.setItem('system_sanitized_v1', 'true');
          localStorage.removeItem('admin_reset_approved'); // بعد نجاح العملية
        } catch (e) {
          logger.error('فشل في مسح قاعدة البيانات:', e);
          toast.error('فشل إعادة التهيئة — راجع السجلات');
        }
      }

      await loadData(); // ضخ البيانات في واجهة النظام
    };
    initDB();
  }, [loadData]);

  // طلب ترخيص التخزين الدائم (Storage Persistence) لحماية بيانات IndexedDB والصندوق الصادر (ARCH-1 PR1)
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage
        .persist()
        .then(persisted => {
          logger.info(`[Storage] Persistent storage granted: ${persisted}`);
        })
        .catch(err => {
          logger.warn('[Storage] navigator.storage.persist() failed:', err);
        });
    }
  }, []);

  // تحميل البيانات الأولية من الخادم
  useEffect(() => {
    const initAndLoadData = async () => {
      if (!user || user.mustChangeCredentials) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setConnectionError(false);

      const roleName = user.role?.name || '';
      const canReadDocuments = roleName === 'admin' || roleName === 'manager';
      const canReadLedger = roleName === 'admin' || roleName === 'manager';

      try {
        // Stage 1: POS critical catalog, customers, and settings
        const [settingsRes, prodRes, custRes] = await Promise.all([
          apiFetch<{ success: boolean; settings: Partial<AppState['settings']> }>('/api/settings', {
            timeoutMs: 20000,
            retries: 0,
          }).catch(() => null),
          ProductsAPI.getAll().catch(() => null),
          CustomersAPI.getAll().catch(() => null),
        ]);

        // Stage 2: Accounting history (documents & ledger) sequenced to avoid 5-way SQLite stampede
        const [docData, ledgerData] = await Promise.all([
          canReadDocuments
            ? apiFetch<ErpDocument[]>('/api/documents?excludeCarts=1', {
                timeoutMs: 35000,
                retries: 0,
              }).catch(() => null)
            : Promise.resolve(null),
          canReadLedger
            ? apiFetch<LedgerEntry[]>('/api/ledger', {
                timeoutMs: 35000,
                retries: 0,
              }).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (prodRes) {
          const prodReconcile = await reconcileProducts(prodRes);
          if (prodReconcile.success && Array.isArray(prodRes)) {
            await setProducts(prodReconcile.items ?? prodRes.map(parseProduct), { persist: false });
          }
        } else {
          await reconcileProducts(null);
        }

        if (custRes) {
          const custReconcile = await reconcileCustomers(custRes);
          if (custReconcile.success && Array.isArray(custRes)) {
            await setCustomers(custReconcile.items ?? custRes.map(parseCustomer), {
              persist: false,
            });
          }
        } else {
          await reconcileCustomers(null);
        }
        if (Array.isArray(ledgerData)) {
          const { mergeWithPendingLedger } = await import('./core/sync/pendingOverlay');
          await setLedger(await mergeWithPendingLedger(ledgerData));
        }
        if (Array.isArray(docData)) {
          const { mergeWithPendingDocuments } = await import('./core/sync/pendingOverlay');
          await setDocuments(await mergeWithPendingDocuments(docData));
        }

        if (settingsRes?.success && settingsRes?.settings) {
          const parsed = parseSettings(settingsRes.settings);
          updateSettings(parsed);
        }

        setIsLoading(false);
      } catch (err: unknown) {
        logger.error('❌ Error connecting to POS local server:', err);
        setConnectionError(true);
        setIsLoading(false);
      }
    };
    initAndLoadData();
  }, [setProducts, setCustomers, setLedger, setDocuments, effectiveIp, updateSettings, user]);

  const [reportsSubTab, setReportsSubTab] = useState<string | undefined>(undefined);

  // دالة التنقل بين الصفحات
  const handleNavigate = (tab: string, subTab?: string) => {
    setActiveTab(tab);
    if (tab === 'reports' && subTab) {
      setReportsSubTab(subTab);
    }
  };

  // مراقبة حالة قفل الشاشة عن بعد
  useEffect(() => {
    const handleRemoteLock = (e: Event) => {
      const detail = (e as CustomEvent<{ locked: boolean }>).detail;
      setIsLocked(Boolean(detail?.locked));
    };
    window.addEventListener('remote_lock', handleRemoteLock);

    const fetchLockStatus = async () => {
      if (!user || user.mustChangeCredentials) return;
      try {
        const data = await apiFetch<unknown>('/api/phone/remote-status').catch(() => null);
        if (data) setIsLocked((data as { locked: boolean }).locked);
      } catch {
        logger.error('لم يتم العثور على خادم القفل');
      }
    };
    fetchLockStatus();

    return () => window.removeEventListener('remote_lock', handleRemoteLock);
  }, [user]);

  // إظهار تنبيه مرئي عند الطباعة الحرارية العربية بدون وضع النقطية (arabicRasterMode)
  useEffect(() => {
    const handlePrinterWarning = (e: Event) => {
      const detail = (e as CustomEvent<{ code?: string; message?: string }>).detail;
      if (detail?.message) {
        toast(detail.message, { icon: '⚠️', duration: 6000, id: detail.code || 'printer-warning' });
      }
    };
    window.addEventListener('superpos:printer-warning', handlePrinterWarning);
    return () => window.removeEventListener('superpos:printer-warning', handlePrinterWarning);
  }, []);

  // ─── واجهات النظام الأساسية والمنبثقة ───

  if (window.location.pathname === '/customer-display') {
    return (
      <Suspense
        fallback={
          <div className="h-screen bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 flex items-center justify-center">
            جاري التحميل...
          </div>
        }
      >
        <CustomerDisplay />
      </Suspense>
    );
  }

  if (hasSystemError) {
    return <SystemDiagnostic />;
  }

  if (connectionError) {
    return (
      <div className="h-[100dvh] bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center relative overflow-hidden">
        {/* Liquid orbs background */}
        <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] rounded-full bg-red-500/10 blur-[120px] pointer-events-none transform-gpu" />

        <div className="relative z-10 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-red-100 dark:border-red-900/30 p-10 rounded-[2rem] shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] flex flex-col items-center max-w-md w-full">
          <div className="w-20 h-20 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-500 dark:text-red-400 rounded-3xl flex items-center justify-center mb-6">
            <Wifi className="w-10 h-10" />
          </div>
          <h2 className="font-black text-2xl mb-3 text-slate-800 dark:text-slate-100">
            فشل الاتصال بالخادم
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-8 leading-relaxed">
            النظام لا يمكنه الاتصال بالخادم المحلي. يرجى التحقق من اتصال الشبكة (Wi-Fi) والتأكد من
            تطابق الـ IP.
          </p>
          <div className="w-full text-right mb-6 space-y-2">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300 px-1">
              عنوان IP الخاص بالخادم
            </label>
            <input
              type="text"
              value={serverIp}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setServerIp(e.target.value)}
              className="w-full px-4 py-3.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-center font-mono font-black text-lg focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm text-slate-800 dark:text-slate-100 transition-all"
              placeholder="192.168.1.x"
            />
          </div>
          <button
            onClick={() => window.location.reload()}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-lg shadow-indigo-500/30 flex items-center justify-center gap-3 transition-all active:scale-95"
          >
            <RefreshCw className="w-5 h-5" /> إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="h-[100dvh] bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center relative overflow-hidden">
        {/* Liquid orbs background */}
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full bg-indigo-500/20 dark:bg-indigo-500/10 blur-[100px] pointer-events-none transform-gpu animate-pulse" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-emerald-500/20 dark:bg-emerald-500/10 blur-[100px] pointer-events-none transform-gpu animate-pulse" />

        <div className="relative flex flex-col items-center z-10">
          <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-400 p-0.5 shadow-xl shadow-indigo-500/20 mb-8 animate-pulse">
            <div className="w-full h-full bg-white dark:bg-slate-900 rounded-[14px] flex items-center justify-center">
              <ShoppingCart className="w-10 h-10 text-indigo-600 dark:text-indigo-400" />
            </div>
          </div>
          <h2 className="font-black text-xl mb-2 text-slate-800 dark:text-slate-100 animate-pulse tracking-tight">
            جاري تهيئة النظام...
          </h2>
          <div className="h-1 w-32 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mt-2">
            <div className="h-full bg-indigo-500 w-1/2 animate-[ping_1.5s_cubic-bezier(0,0,0.2,1)_infinite]" />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-6 animate-pulse opacity-70">
            {getApiBase()}
          </p>
        </div>
      </div>
    );
  }

  if (isLocked) {
    return (
      <div
        className="h-[100dvh] bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center relative overflow-hidden"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] rounded-full bg-rose-500/20 dark:bg-rose-500/10 blur-[120px] pointer-events-none transform-gpu" />
        <div className="relative z-10 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-rose-100 dark:border-rose-900/30 p-10 rounded-[2rem] shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] flex flex-col items-center max-w-sm w-full">
          <div className="w-20 h-20 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-500 dark:text-rose-400 rounded-3xl flex items-center justify-center mb-6 animate-[pulse_2s_cubic-bezier(0.4,0,0.6,1)_infinite]">
            <Lock className="w-10 h-10" />
          </div>
          <h2 className="font-black text-2xl mb-3 text-slate-800 dark:text-slate-100">
            تم قفل شاشة الكاشير عن بُعد
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            لقد تم قفل هذه المحطة من طرف المالك لأسباب تنظيمية. يرجى مراجعة المسؤول لإعادة تفعيل
            الجهاز.
          </p>
        </div>
      </div>
    );
  }

  if (!sessionInitialized) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
        <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-4"></div>
      </div>
    );
  }

  if (!user) {
    return <PinLogin onLogin={pin => setLastEnteredPin(pin || '')} />;
  }

  if (user?.mustChangeCredentials) {
    const effectivePin = lastEnteredPin || '';
    return (
      <ChangePinScreen
        key={effectivePin ? 'has-pin' : 'no-pin'}
        initialCurrentPin={effectivePin}
        onSuccess={() => {
          setLastEnteredPin('');
          void resumeBlockedItems();
        }}
      />
    );
  }

  return (
    <ErrorBoundary>
      {(user.role?.name === 'admin' || user.role?.name === 'manager') && <DataDoctor />}
      <CommandPalette />
      <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100">
        <Layout
          onLogout={() => {
            setLastEnteredPin('');
            return logout();
          }}
          activeTab={activeTab}
          setActiveTab={handleNavigate}
          lang={lang}
          setLang={setLang}
        >
          <Suspense
            fallback={
              <div className="h-[100dvh] flex flex-col items-center justify-center bg-white/60 dark:bg-slate-950/80 backdrop-blur-md text-slate-500 dark:text-slate-400">
                <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                <p className="font-bold text-sm">جاري تحميل الواجهة...</p>
              </div>
            }
          >
            {(() => {
              const effectiveTab =
                isCashier && !['pos', 'dashboard'].includes(activeTab) ? 'pos' : activeTab;
              switch (effectiveTab) {
                case 'dashboard':
                  return (
                    <ModuleErrorBoundary
                      key="dashboard"
                      moduleName="لوحة التحكم"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Dashboard lang={lang} setActiveTab={handleNavigate} />
                    </ModuleErrorBoundary>
                  );
                case 'pos':
                  return (
                    <POSErrorBoundary>
                      <POSModule lang={lang} />
                    </POSErrorBoundary>
                  );
                case 'treasury':
                  return (
                    <ModuleErrorBoundary
                      key="treasury"
                      moduleName="الخزينة"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Treasury lang={lang} />
                    </ModuleErrorBoundary>
                  );
                case 'expenses':
                  return (
                    <ModuleErrorBoundary
                      key="expenses"
                      moduleName="المصاريف"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Expenses />
                    </ModuleErrorBoundary>
                  );
                case 'assets':
                  return (
                    <ModuleErrorBoundary
                      key="assets"
                      moduleName="الأصول الثابتة"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Assets />
                    </ModuleErrorBoundary>
                  );
                case 'loans':
                  return (
                    <ModuleErrorBoundary
                      key="loans"
                      moduleName="السلف"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Loans />
                    </ModuleErrorBoundary>
                  );
                case 'inventory':
                  return (
                    <ModuleErrorBoundary
                      key="inventory"
                      moduleName="المخزون"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Inventory lang={lang} />
                    </ModuleErrorBoundary>
                  );
                case 'suppliers':
                  return (
                    <ModuleErrorBoundary
                      key="suppliers"
                      moduleName="الموردين"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Suppliers lang={lang} />
                    </ModuleErrorBoundary>
                  );
                case 'customers':
                  return (
                    <ModuleErrorBoundary
                      key="customers"
                      moduleName="الزبائن"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <CustomersModule lang={lang} setActiveTab={handleNavigate} />
                    </ModuleErrorBoundary>
                  );
                case 'reports':
                  return (
                    <ModuleErrorBoundary
                      key="reports"
                      moduleName="التقارير"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Reports lang={lang} initialSubTab={reportsSubTab} />
                    </ModuleErrorBoundary>
                  );
                case 'settings':
                  return (
                    <ModuleErrorBoundary
                      key="settings"
                      moduleName="الإعدادات"
                      onBackToPos={() => handleNavigate('pos')}
                    >
                      <Settings />
                    </ModuleErrorBoundary>
                  );
                default:
                  return (
                    <POSErrorBoundary>
                      <POSModule lang={lang} />
                    </POSErrorBoundary>
                  );
              }
            })()}
          </Suspense>
        </Layout>
      </div>
    </ErrorBoundary>
  );
}

// دالة للوصول من الـ Console أو من صفحة الإعدادات لتنفيذ فورمات آمن

export default App;
