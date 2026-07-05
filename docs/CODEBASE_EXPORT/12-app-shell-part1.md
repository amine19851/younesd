

===== FILE: capacitor.config.ts (21 lines) =====
```typescript
import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.younespos.ai',
  appName: 'YounesPOS AI',
  webDir: 'dist',
  bundledWebRuntime: false,
  // 🔒 في الإنتاج يُحمَّل التطبيق من dist (webDir). لا تثبّت IP هنا حتى لا ينكسر على شبكات أخرى.
  // عنوان خادم الكاشير يُضبط ديناميكيًا من إعدادات التطبيق (younes_server_ip في localStorage).
  server: {
    cleartext: true, // للسماح بالاتصال بخادم Node.js المحلي عبر HTTP داخل الشبكة الداخلية
  },
  plugins: {
    BarcodeScanner: {
      // إعدادات اختيارية لتسريع محرك ML Kit
    },
  },
};

export default config;

```


===== FILE: electron-main.cjs (104 lines) =====
```javascript
const { app, BrowserWindow } = require('electron');
const path = require('path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1024,
    minHeight: 768,
    show: false, // Hide until ready-to-show
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: true, // 🔒 حماية الويب مفعّلة (الأصول المحلية تُحمّل من dist)
    },
    icon: path.join(__dirname, 'public/favicon.ico'),
  });

  // Load the Vite dev server URL in development, or the local index.html in production
  const isDev = !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist/index.html'));
  }

  // Graceful show to prevent flickering
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.maximize();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const { fork } = require('child_process');
const fs = require('fs');

let backendProcess = null;

function startBackend() {
  const userDataPath = app.getPath('userData');
  // Copy initial DB if it doesn't exist in userDataPath
  const sourceDb = path.join(__dirname, 'server', 'database.sqlite');
  const destDb = path.join(userDataPath, 'database.sqlite');
  if (!fs.existsSync(destDb) && fs.existsSync(sourceDb)) {
    fs.copyFileSync(sourceDb, destDb);
  }

  const serverPath = path.join(__dirname, 'server', 'index.js');
  backendProcess = fork(serverPath, [], {
    env: { ...process.env, DATABASE_DIR: userDataPath },
  });

  backendProcess.on('error', err => {
    console.error('Failed to start backend process.', err);
  });
}

// App lifecycle
app.whenReady().then(() => {
  startBackend();
  createWindow();

  // Initialize Auto Updater
  try {
    const { autoUpdater } = require('electron-updater');
    // Notify the user natively when an update is downloading/ready
    autoUpdater.checkForUpdatesAndNotify();

    autoUpdater.on('update-downloaded', () => {
      // Could show a dialog here, or just let it silently install on next restart
      // autoUpdater.quitAndInstall();
    });
  } catch (error) {
    console.error('Auto updater not configured or missing', error);
  }
});

app.on('will-quit', () => {
  if (backendProcess) {
    backendProcess.kill();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

```


===== FILE: package.json (98 lines) =====
```json
{
  "name": "pos_system",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite --host --port 5173 --strictPort",
    "build": "tsc && vite build",
    "test": "vitest run",
    "e2e": "playwright test",
    "verify": "npm run typecheck && npm run lint && npm run test",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "format:check": "prettier --check .",
    "test:cov": "vitest run --coverage",
    "build:check": "vite build",
    "deadcode": "knip",
    "deps:check": "depcheck",
    "audit:deps": "npm audit --audit-level=high",
    "check:all": "npm run typecheck && npm run lint && npm run format:check && npm run test:cov && npm run build:check && npm run deadcode && npm run deps:check && npm run audit:deps",
    "check:security": "(gitleaks detect --no-banner || echo 'gitleaks skipped') && (semgrep --config auto --error || echo 'semgrep skipped')",
    "prepare": "husky",
    "preview": "vite preview",
    "build:mobile": "vite build && npx cap sync",
    "open:android": "npx cap open android"
  },
  "dependencies": {
    "@capacitor/android": "^8.4.1",
    "@capacitor/camera": "^8.2.0",
    "@capacitor/cli": "^8.4.1",
    "@capacitor/core": "^8.4.1",
    "@capacitor/filesystem": "^8.1.2",
    "@capacitor/network": "^8.0.1",
    "@capacitor/preferences": "^8.0.1",
    "@google/generative-ai": "^0.24.1",
    "dexie": "^4.4.3",
    "dexie-react-hooks": "^4.4.0",
    "dotenv": "^17.4.2",
    "framer-motion": "^12.40.0",
    "html5-qrcode": "^2.3.8",
    "lucide-react": "^1.17.0",
    "pdfjs-dist": "^6.0.227",
    "qrcode.react": "^4.2.0",
    "react": "^19.2.6",
    "react-dom": "^19.2.6",
    "react-hot-toast": "^2.6.0",
    "react-is": "^19.2.7",
    "react-window": "^2.2.7",
    "recharts": "^3.8.1",
    "socket.io-client": "^4.8.3",
    "tesseract.js": "^7.0.0",
    "zod": "^4.4.3",
    "zustand": "^5.0.14"
  },
  "devDependencies": {
    "@eslint/js": "9.21.0",
    "@playwright/test": "^1.61.1",
    "@tailwindcss/postcss": "^4.3.0",
    "@testing-library/dom": "^10.4.1",
    "@testing-library/jest-dom": "^6.9.1",
    "@testing-library/react": "^16.3.2",
    "@types/bcryptjs": "^2.4.6",
    "@types/node": "^24.12.3",
    "@types/react": "^19.2.14",
    "@types/react-dom": "^19.2.3",
    "@vitejs/plugin-basic-ssl": "^2.3.0",
    "@vitejs/plugin-react": "^6.0.1",
    "@vitest/coverage-v8": "^4.1.9",
    "autoprefixer": "^10.5.0",
    "bcryptjs": "^3.0.3",
    "depcheck": "^1.4.7",
    "eslint": "9.21.0",
    "eslint-plugin-jsx-a11y": "6.10.2",
    "eslint-plugin-react-hooks": "7.1.1",
    "eslint-plugin-react-refresh": "0.5.2",
    "eslint-plugin-unused-imports": "4.4.1",
    "fake-indexeddb": "^6.2.5",
    "globals": "^17.6.0",
    "husky": "^9.1.7",
    "jsdom": "^29.1.1",
    "knip": "^6.24.0",
    "lint-staged": "^17.0.8",
    "postcss": "^8.5.15",
    "prettier": "^3.9.4",
    "tailwindcss": "^4.3.0",
    "typescript": "~6.0.2",
    "typescript-eslint": "8.59.2",
    "vite": "^8.0.12",
    "vite-plugin-pwa": "^1.3.0",
    "vitest": "^4.1.9"
  },
  "lint-staged": {
    "*.{ts,tsx}": [
      "eslint --fix"
    ]
  }
}

```


===== FILE: preload.js (29 lines) =====
```javascript
const { contextBridge, ipcRenderer } = require('electron');

// Expose safe APIs to the renderer process
contextBridge.exposeInMainWorld('electron', {
  // We can expose specific IPC channels here
  // For example, to send messages to main process:
  send: (channel, data) => {
    // whitelist channels
    let validChannels = ['toMain'];
    if (validChannels.includes(channel)) {
      ipcRenderer.send(channel, data);
    }
  },
  receive: (channel, func) => {
    let validChannels = ['fromMain'];
    if (validChannels.includes(channel)) {
      // Deliberately strip event as it includes `sender`
      ipcRenderer.on(channel, (event, ...args) => func(...args));
    }
  },
  // Basic environment info
  versions: {
    node: () => process.versions.node,
    chrome: () => process.versions.chrome,
    electron: () => process.versions.electron,
  },
  platform: process.platform,
});

```


===== FILE: src/App.css (183 lines) =====
```css
.counter {
  font-size: 16px;
  padding: 5px 10px;
  border-radius: 5px;
  color: var(--accent);
  background: var(--accent-bg);
  border: 2px solid transparent;
  transition: border-color 0.3s;
  margin-bottom: 24px;

  &:hover {
    border-color: var(--accent-border);
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
}

.hero {
  position: relative;

  .base,
  .framework,
  .vite {
    inset-inline: 0;
    margin: 0 auto;
  }

  .base {
    width: 170px;
    position: relative;
    z-index: 0;
  }

  .framework,
  .vite {
    position: absolute;
  }

  .framework {
    z-index: 1;
    top: 34px;
    height: 28px;
    transform: perspective(2000px) rotateZ(300deg) rotateX(44deg) rotateY(39deg) scale(1.4);
  }

  .vite {
    z-index: 0;
    top: 107px;
    height: 26px;
    width: auto;
    transform: perspective(2000px) rotateZ(300deg) rotateX(40deg) rotateY(39deg) scale(0.8);
  }
}

#center {
  display: flex;
  flex-direction: column;
  gap: 25px;
  place-content: center;
  place-items: center;
  flex-grow: 1;

  @media (max-width: 1024px) {
    padding: 32px 20px 24px;
    gap: 18px;
  }
}

#next-steps {
  display: flex;
  border-top: 1px solid var(--border);
  text-align: left;

  & > div {
    flex: 1 1 0;
    padding: 32px;
    @media (max-width: 1024px) {
      padding: 24px 20px;
    }
  }

  .icon {
    margin-bottom: 16px;
    width: 22px;
    height: 22px;
  }

  @media (max-width: 1024px) {
    flex-direction: column;
    text-align: center;
  }
}

#docs {
  border-right: 1px solid var(--border);

  @media (max-width: 1024px) {
    border-right: none;
    border-bottom: 1px solid var(--border);
  }
}

#next-steps ul {
  list-style: none;
  padding: 0;
  display: flex;
  gap: 8px;
  margin: 32px 0 0;

  .logo {
    height: 18px;
  }

  a {
    color: var(--text-h);
    font-size: 16px;
    border-radius: 6px;
    background: var(--social-bg);
    display: flex;
    padding: 6px 12px;
    align-items: center;
    gap: 8px;
    text-decoration: none;
    transition: box-shadow 0.3s;

    &:hover {
      box-shadow: var(--shadow);
    }
    .button-icon {
      height: 18px;
      width: 18px;
    }
  }

  @media (max-width: 1024px) {
    margin-top: 20px;
    flex-wrap: wrap;
    justify-content: center;

    li {
      flex: 1 1 calc(50% - 8px);
    }

    a {
      width: 100%;
      justify-content: center;
      box-sizing: border-box;
    }
  }
}

#spacer {
  height: 88px;
  border-top: 1px solid var(--border);
  @media (max-width: 1024px) {
    height: 48px;
  }
}

.ticks {
  position: relative;
  width: 100%;

  &::before,
  &::after {
    content: '';
    position: absolute;
    top: -4.5px;
    border: 5px solid transparent;
  }

  &::before {
    left: 0;
    border-left-color: var(--border);
  }
  &::after {
    right: 0;
    border-right-color: var(--border);
  }
}

```


===== FILE: src/App.tsx (415 lines) =====
```typescript
import { logger } from './shared/utils/logger';
import type { LedgerEntry, ErpDocument, Product } from './shared/types';
import React, { useState, useEffect, Suspense, lazy } from 'react';
import { parseProduct } from './shared/utils/parseProduct';
import { Wifi, RefreshCw, Lock } from 'lucide-react';
import { ErrorBoundary } from './core/errors/ErrorBoundary';
import toast from 'react-hot-toast';
import { CustomersAPI, ProductsAPI, getApiBase, apiFetch } from './api/client';

// استيراد المكونات الأساسية (التي يجب تحميلها فوراً)
import Login from './components/Login';
import Layout from './components/Layout';
import SystemDiagnostic from './components/SystemDiagnostic';
import ChangePasswordScreen from './components/ChangePasswordScreen';
import { useAuth } from './store/auth';

// تطبيق التحميل الكسول (Lazy Loading) للمكونات الثقيلة
const Dashboard = lazy(() => import('./components/Dashboard'));
const POSModule = lazy(() => import('./modules/Sales/POS'));
const Treasury = lazy(() => import('./modules/Treasury/index'));
const Expenses = lazy(() => import('./modules/Expenses/index'));
const Assets = lazy(() => import('./modules/Assets/index'));
const Loans = lazy(() => import('./modules/Loans/index'));
const Inventory = lazy(() => import('./modules/Inventory/index'));
const CustomersModule = lazy(() => import('./modules/Sales/Customers'));
const Suppliers = lazy(() => import('./modules/Purchases/Suppliers/index'));
const Reports = lazy(() => import('./modules/Reports/index'));
const Settings = lazy(() => import('./modules/Settings/index'));
const CustomerDisplay = lazy(() => import('./components/CustomerDisplay'));

// إدارة الحالة والمخزن
import { usePersistedState } from './hooks/usePersistedState';
import { useStore, type AppState } from './store/useStore';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { migrateFromLocalStorage } from './db/migration';
import { migratePasswords } from './core/auth/migratePasswords';
import { db } from './db/database';
import { syncEngine } from './core/sync/syncEngine';
import { migrateLegacyQueue, flushOutbox } from './db/outbox';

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

function App() {
  const { user } = useAuth();

  const [forceCrash, setForceCrash] = useState(window.location.hash === '#/__crashtest');
  useEffect(() => {
    const handleHash = () => {
      if (window.location.hash === '#/__crashtest') setForceCrash(true);
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  if (import.meta.env.DEV && forceCrash) {
    throw new Error('Test Crash');
  }

  // الحالات العامة للنظام
  const [isAuthenticated, setIsAuthenticated] = usePersistedState<boolean>('younes_auth', false);
  const [currentUserId] = usePersistedState<string | null>('younes_user_id', null);
  const urlParams = new URLSearchParams(window.location.search);
  const initialTab = urlParams.get('tab') || 'pos';
  const [activeTab, setActiveTab] = usePersistedState<string>('younes_activeTab', initialTab);

  useEffect(() => {
    if (urlParams.get('tab')) {
      setActiveTab(urlParams.get('tab') as string);
      window.history.replaceState({}, '', window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [lang, setLang] = usePersistedState<'ar' | 'fr'>('younes_lang', 'ar');
  const [allowNegativeStock, setAllowNegativeStock] = usePersistedState<boolean>(
    'younes_negstock',
    false
  );

  // إعدادات الخادم والاتصال
  const defaultIp =
    window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
  const [serverIp, setServerIp] = usePersistedState<string>('younes_server_ip', defaultIp);
  const effectiveIp = !serverIp || serverIp === 'localhost' ? defaultIp : serverIp;

  const [isLoading, setIsLoading] = useState(true);
  const [connectionError, setConnectionError] = useState(false);
  const [hasSystemError] = useState(false);
  const [isLocked, setIsLocked] = useState(false);

  const { setProducts, setCustomers, setLedger, setDocuments, setTransactions } = useStore();
  const updateSettings = useStore(state => state.updateSettings);
  const loadData = useStore(state => state.loadData);
  const users = useStore(state => state.users);
  const currentUserState = useStore(state => state.currentUser);
  const setCurrentUser = useStore(state => state.setCurrentUser);

  // Re-hydrate currentUser from persisted ID
  useEffect(() => {
    if (currentUserId && !currentUserState && users.length > 0) {
      const u = users.find(x => x.id === currentUserId);
      if (u) setCurrentUser(u);
    }
  }, [currentUserId, currentUserState, users, setCurrentUser]);

  // تشغيل المزامنة اللحظية
  useRealtimeSync(effectiveIp);

  // تشغيل محرك المزامنة الخلفي
  useEffect(() => {
    syncEngine.start(10000); // كل 10 ثواني
    return () => syncEngine.stop();
  }, []);

  // تشغيل ترحيل البيانات مرة واحدة، ثم تحميل البيانات من القاعدة
  useEffect(() => {
    const initDB = async () => {
      migratePasswords(); // تأمين كلمات السر
      await migrateFromLocalStorage(); // تأمين البيانات القديمة
      await migrateLegacyQueue();
      void flushOutbox();

      // ONE-TIME FACTORY RESET & SANITIZATION (Requires Admin Approval)
      if (
        localStorage.getItem('admin_reset_approved') === 'true' &&
        !localStorage.getItem('system_sanitized_v1')
      ) {
        logger.debug('🧹 Running One-Time Factory Reset & Seeding Suppliers...');
        try {
          await db.transactions.clear();
          await db.ledger.clear();
          await db.documents.clear();
          await db.supplier_invoices.clear();
          await db.purchase_orders.clear();
          // @ts-expect-error - draft_invoices is a legacy table that may not exist on all clients
          if (db.draft_invoices) await db.draft_invoices.clear();
          await db.suppliers.clear();

          const supRes = await fetch('/imported_suppliers.json');
          if (supRes.ok && supRes.headers.get('content-type')?.includes('application/json')) {
            const sups = await supRes.json();
            await db.suppliers.bulkPut(sups);
            logger.debug('✅ Seeded Suppliers from Excel.');
          }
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

  // تحديث الإعدادات عند تغير حالة المخزون السالب
  useEffect(() => {
    updateSettings({ allowNegativeStock });
  }, [allowNegativeStock, updateSettings]);

  // تحميل البيانات الأولية من الخادم
  useEffect(() => {
    const initAndLoadData = async () => {
      if (!isAuthenticated) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setConnectionError(false);

      try {
        const [custRes, ledgerData, docData, settingsRes, prodRes] = await Promise.all([
          CustomersAPI.getAll().catch(() => null),
          apiFetch<LedgerEntry[]>('/api/ledger').catch(() => null),
          apiFetch<ErpDocument[]>('/api/documents').catch(() => null),
          apiFetch<{ success: boolean; settings: Partial<AppState['settings']> }>(
            '/api/settings'
          ).catch(() => null),
          ProductsAPI.getAll().catch(() => null),
        ]);

        if (prodRes) {
          const parsedProducts = prodRes.map((p: Partial<Product>) => parseProduct(p));
          setProducts(parsedProducts);
          db.products.bulkPut(parsedProducts).catch(() => {});
        }

        if (custRes) {
          setCustomers(custRes);
          db.customers.bulkPut(custRes).catch(() => {});
        }
        if (ledgerData) setLedger(ledgerData);
        if (docData) setDocuments(docData);

        const savedTxs = localStorage.getItem('younes_transactions');
        if (savedTxs) setTransactions(JSON.parse(savedTxs));

        if (settingsRes?.success && settingsRes?.settings) {
          updateSettings(settingsRes.settings);
        }

        setIsLoading(false);
      } catch (err: unknown) {
        logger.error('❌ Error connecting to POS local server:', err);
        setConnectionError(true);
        setIsLoading(false);
      }
    };
    initAndLoadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    serverIp,
    setProducts,
    setCustomers,
    setLedger,
    setDocuments,
    setTransactions,
    effectiveIp,
    isAuthenticated,
  ]);

  // دالة التنقل بين الصفحات

  const handleNavigate = (tab: string) => {
    setActiveTab(tab);
    // Note: old reports routing was removed
  };

  // مراقبة حالة قفل الشاشة عن بعد
  useEffect(() => {
    const handleRemoteLock = (e: unknown) => {
      setIsLocked(e.detail.locked);
    };
    window.addEventListener('remote_lock', handleRemoteLock);

    const fetchLockStatus = async () => {
      try {
        const data = await apiFetch<unknown>('/api/phone/remote-status').catch(() => null);
        if (data) setIsLocked(data.locked);
      } catch {
        logger.error('لم يتم العثور على خادم القفل');
      }
    };
    fetchLockStatus();

    return () => window.removeEventListener('remote_lock', handleRemoteLock);
  }, [effectiveIp]);

  // ─── واجهات النظام الأساسية والمنبثقة ───

  if (window.location.pathname === '/customer-display') {
    return (
      <Suspense
        fallback={
          <div className="h-screen bg-slate-50 flex items-center justify-center">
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
      <div
        className="h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-800 text-center"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mb-6 shadow-sm border border-rose-200">
          <Wifi className="w-8 h-8" />
        </div>
        <h2 className="font-black text-2xl mb-2">فشل الاتصال بالخادم</h2>
        <p className="text-sm text-slate-500 mb-8 max-w-xs leading-relaxed">
          تأكد أن الخادم يعمل وأنه يمكن الوصول إليه من هذا المتصفح.
        </p>
        <div className="w-full max-w-xs space-y-4">
          <div className="text-right">
            <label className="text-xs font-bold text-slate-500 mb-1.5 block">
              عنوان IP لحاسوب الكاشير:
            </label>
            <input
              type="text"
              value={serverIp}
              onChange={e => setServerIp(e.target.value)}
              className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-center font-mono font-black text-lg focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm"
              placeholder="192.168.1.x"
            />
          </div>
          <button
            onClick={() => window.location.reload()}
            className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md flex items-center justify-center gap-2 transition-all active:scale-95"
          >
            <RefreshCw className="w-5 h-5" /> إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-800 text-center">
        <div className="w-16 h-16 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-6" />
        <h2 className="font-black text-xl mb-2 text-slate-700">جاري الاتصال بالنظام...</h2>
        <p className="text-xs text-slate-500 font-mono">{getApiBase()}</p>
      </div>
    );
  }

  if (isLocked) {
    return (
      <div
        className="h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-800 text-center"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <div className="w-20 h-20 bg-rose-50 border border-rose-200 text-rose-500 rounded-3xl flex items-center justify-center mb-6 animate-pulse">
          <Lock className="w-10 h-10" />
        </div>
        <h2 className="font-black text-2xl mb-2">تم قفل شاشة الكاشير عن بُعد</h2>
        <p className="text-sm text-slate-500 max-w-sm leading-relaxed">
          لقد تم قفل هذه المحطة من طرف المالك لأسباب تنظيمية. يرجى مراجعة المسؤول لإعادة تفعيل
          الجهاز.
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login onLogin={() => setIsAuthenticated(true)} />;
  }

  if (user?.mustChangePassword) {
    return <ChangePasswordScreen onSuccess={() => {}} />;
  }

  return (
    <ErrorBoundary>
      <div className="relative min-h-screen bg-slate-50 text-slate-800">
        <Layout
          onLogout={() => setIsAuthenticated(false)}
          activeTab={activeTab}
          setActiveTab={handleNavigate}
          lang={lang}
          setLang={setLang}
        >
          <Suspense
            fallback={
              <div className="h-[100dvh] flex flex-col items-center justify-center bg-white/60 backdrop-blur-md text-slate-500">
                <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                <p className="font-bold text-sm">جاري تحميل الواجهة...</p>
              </div>
            }
          >
            {(() => {
              switch (activeTab) {
                case 'dashboard':
                  return <Dashboard lang={lang} setActiveTab={handleNavigate} />;
                case 'pos':
                  return <POSModule lang={lang} allowNegativeStock={allowNegativeStock} />;
                case 'treasury':
                  return <Treasury lang={lang} />;
                case 'expenses':
                  return <Expenses />;
                case 'assets':
                  return <Assets />;
                case 'loans':
                  return <Loans />;
                case 'inventory':
                  return <Inventory lang={lang} />;
                case 'suppliers':
                  return <Suppliers lang={lang} />;
                case 'customers':
                  return <CustomersModule lang={lang} setActiveTab={handleNavigate} />;
                case 'reports':
                  return <Reports lang={lang} />;
                case 'settings':
                  return (
                    <Settings
                      lang={lang}
                      allowNegativeStock={allowNegativeStock}
                      setAllowNegativeStock={setAllowNegativeStock}
                    />
                  );
                default:
                  return <POSModule lang={lang} allowNegativeStock={allowNegativeStock} />;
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

```
