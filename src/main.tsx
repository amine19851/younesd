import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { Toaster } from 'react-hot-toast';

import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmDialogProvider } from './shared/components/modals/ConfirmDialogProvider';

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
