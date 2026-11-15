import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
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
      window.location.reload();
    }
  });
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
