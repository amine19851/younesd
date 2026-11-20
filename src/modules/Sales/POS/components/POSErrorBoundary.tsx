import React, { Component, type ReactNode, type ErrorInfo } from 'react';
import { logger } from '../../../../shared/utils/logger';
import { AlertTriangle, RefreshCw, ShoppingCart, RotateCcw } from 'lucide-react';
import { PRIMARY_STORAGE_KEY } from '../hooks/useCartLogic';

interface Props {
  children: ReactNode;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  hasSavedCart: boolean;
}

export class POSErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    hasSavedCart: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    let hasSavedCart = false;
    try {
      if (typeof window !== 'undefined') {
        const raw = localStorage.getItem(PRIMARY_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.cart) && parsed.cart.length > 0) {
            hasSavedCart = true;
          }
        }
      }
    } catch {
      hasSavedCart = false;
    }

    return {
      hasError: true,
      error,
      hasSavedCart,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    logger.error('❌ POSErrorBoundary caught unhandled error in POS Module:', error, errorInfo);
  }

  private handleRecover = (): void => {
    if (this.props.onReset) {
      this.props.onReset();
    }
    this.setState({
      hasError: false,
      error: null,
    });
  };

  private handleHardReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          aria-live="assertive"
          className="flex-1 min-h-[500px] h-full w-full bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center select-none"
          dir="rtl"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/40 rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col items-center">
            <div className="w-16 h-16 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mb-4 border border-rose-200 dark:border-rose-800">
              <AlertTriangle className="w-8 h-8" />
            </div>

            <h2 className="text-xl font-black text-slate-900 dark:text-slate-100 mb-2">
              توقفت واجهة نقطة البيع مؤقتاً
            </h2>

            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
              حدث خطأ غير متوقع في معالجة عناصر البيع. تم عزل المشكلة تلقائياً لمنع إغلاق التطبيق.
            </p>

            {this.state.hasSavedCart && (
              <div className="w-full mb-5 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center gap-2.5 text-right">
                <ShoppingCart className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  سلة المشتريات الحالية محفوظة بأمان في الذاكرة المحلية ولن تُفقد.
                </p>
              </div>
            )}

            {this.state.error?.message && (
              <div className="w-full mb-5 p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-left font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto max-h-24 custom-scrollbar">
                {this.state.error.message}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 w-full">
              <button
                type="button"
                onClick={this.handleRecover}
                className="flex-1 h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 transition-all active:scale-95"
              >
                <RotateCcw className="w-4 h-4" />
                <span>استئناف واجهة البيع</span>
              </button>

              <button
                type="button"
                onClick={this.handleHardReload}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-2 transition-all active:scale-95"
              >
                <RefreshCw className="w-4 h-4" />
                <span>إعادة تحميل</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
