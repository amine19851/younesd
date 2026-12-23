import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './shared/utils/diagnostics';
import App from './App.tsx';
import { Toaster } from 'react-hot-toast';

import { ErrorBoundary } from './core/errors/ErrorBoundary';
import { ConfirmDialogProvider } from './shared/components/modals/ConfirmDialogProvider';

// Automatically reload on stale dynamic import chunks after new builds
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', event => {
    event.preventDefault();
    const reloadKey = 'superpos_chunk_reload_time';
    const lastReload = sessionStorage.getItem(reloadKey);
    const now = Date.now();
    if (!lastReload || now - parseInt(lastReload, 10) > 8000) {
      sessionStorage.setItem(reloadKey, String(now));
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(regs => {
          for (const reg of regs) reg.unregister();
        });
      }
      if (typeof caches !== 'undefined') {
        caches.keys().then(keys => {
          for (const key of keys) caches.delete(key);
        });
      }
      window.location.reload();
    }
  });

  // Ensure Electron desktop sessions unregister any legacy service workers and clear stale cache storage
  if ('serviceWorker' in navigator) {
    const isElectron =
      Boolean((window as unknown as { electron?: unknown }).electron) ||
      navigator.userAgent.toLowerCase().includes('electron');
    if (isElectron) {
      navigator.serviceWorker.getRegistrations().then(regs => {
        for (const reg of regs) reg.unregister();
      });
      if (typeof caches !== 'undefined') {
        caches.keys().then(keys => {
          for (const key of keys) caches.delete(key);
        });
      }
    }
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <ConfirmDialogProvider>
        <App />
        <Toaster position="top-center" />
      </ConfirmDialogProvider>
    </ErrorBoundary>
  </StrictMode>
);
