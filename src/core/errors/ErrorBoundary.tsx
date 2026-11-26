import { logger } from '../../shared/utils/logger';
import { Component } from 'react';
import type { ReactNode, ErrorInfo } from 'react';

import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  declare props: Props;
  declare setState: (state: State) => void;

  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    // Update state so the next render will show the fallback UI.
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Log error to logger
    logger.error('Uncaught error:', error, errorInfo);

    const errorMsg = error?.message || '';
    const isChunkError =
      errorMsg.includes('Failed to fetch dynamically imported module') ||
      errorMsg.includes('Importing a module script failed') ||
      errorMsg.includes('error loading dynamically imported module');

    if (isChunkError && typeof window !== 'undefined') {
      const key = 'superpos_chunk_err_boundary_reload';
      const last = sessionStorage.getItem(key);
      const now = Date.now();
      if (!last || now - parseInt(last, 10) > 10000) {
        sessionStorage.setItem(key, String(now));
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.getRegistrations().then(regs => {
            for (const r of regs) r.unregister();
          });
        }
        if (typeof caches !== 'undefined') {
          caches.keys().then(keys => {
            for (const k of keys) caches.delete(k);
          });
        }
        window.location.reload();
      }
    }
  }

  private handleRetry = () => {
    const errorMsg = this.state.error?.message || '';
    const isChunkError =
      errorMsg.includes('Failed to fetch dynamically imported module') ||
      errorMsg.includes('Importing a module script failed') ||
      errorMsg.includes('error loading dynamically imported module');

    if (isChunkError && typeof window !== 'undefined') {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(regs => {
          for (const r of regs) r.unregister();
        });
      }
      if (typeof caches !== 'undefined') {
        caches.keys().then(keys => {
          for (const k of keys) caches.delete(k);
        });
      }
      window.location.reload();
      return;
    }

    (this as unknown as { setState: (state: State) => void }).setState({
      hasError: false,
      error: null,
    });
  };

  public render() {
    const self = this as unknown as { state: State; props: Props };

    if (self.state.hasError) {
      if (self.props.fallback) {
        return self.props.fallback;
      }

      const isChunkError =
        self.state.error?.message?.includes('Failed to fetch dynamically imported module') ||
        self.state.error?.message?.includes('Importing a module script failed') ||
        self.state.error?.message?.includes('error loading dynamically imported module');

      return (
        <div
          className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl p-8 max-w-md w-full text-center border border-slate-100 dark:border-slate-800">
            <div
              className={`w-20 h-20 ${isChunkError ? 'bg-indigo-100 dark:bg-indigo-950/60' : 'bg-rose-100 dark:bg-rose-950/60'} rounded-full flex items-center justify-center mx-auto mb-6`}
            >
              {isChunkError ? (
                <RefreshCw className="w-10 h-10 text-indigo-600 dark:text-indigo-400 animate-spin" />
              ) : (
                <AlertTriangle className="w-10 h-10 text-rose-600 dark:text-rose-400" />
              )}
            </div>

            <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-2">
              {isChunkError ? 'تم تحديث ملفات النظام' : 'حدث خطأ غير متوقع'}
            </h1>

            <p className="text-slate-600 dark:text-slate-400 mb-8 leading-relaxed text-sm">
              {isChunkError
                ? 'تم بناء أو تثبيت تحديث جديد للنظام في الخلفية. يرجى الضغط على الزر أدناه لإعادة تحميل التطبيق ومتابعة العمل فوراً.'
                : self.state.error?.message ||
                  'عذراً، حدث خطأ ما أثناء معالجة طلبك. يرجى المحاولة مرة أخرى.'}
            </p>

            <button
              onClick={this.handleRetry}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 px-6 rounded-xl transition-colors active:scale-95 shadow-lg shadow-indigo-200 dark:shadow-none"
            >
              <RefreshCw className="w-5 h-5" />
              {isChunkError ? 'تحديث وإعادة تحميل التطبيق' : 'إعادة المحاولة'}
            </button>
          </div>
        </div>
      );
    }

    return self.props.children;
  }
}
