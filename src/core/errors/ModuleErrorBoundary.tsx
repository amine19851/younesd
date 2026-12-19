import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, ShoppingCart } from 'lucide-react';
import { logger } from '../../shared/utils/logger';

interface ModuleErrorBoundaryProps {
  moduleName: string;
  onBackToPos?: () => void;
  children: ReactNode;
}

interface ModuleErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Isolates runtime crashes inside a single lazy-loaded ERP module so the
 * navigation shell (<Layout>) and POS terminal stay alive and recoverable.
 */
export class ModuleErrorBoundary extends Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  public state: ModuleErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ModuleErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع في عرض هذا القسم',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error(`[ModuleErrorBoundary:${this.props.moduleName}]`, error, errorInfo);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div dir="rtl" role="alert" className="min-h-[60vh] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-2xl shadow-lg border border-rose-200 dark:border-rose-900/60 p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                تعذّر عرض قسم {this.props.moduleName}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                تم عزل الخطأ داخل هذا القسم فقط دون التأثير على باقي النظام أو نقطة البيع.
              </p>
            </div>
            {this.state.errorMessage && (
              <div
                dir="ltr"
                className="text-left text-[11px] font-mono bg-slate-50 dark:bg-slate-800/80 text-rose-700 dark:text-rose-300 border border-slate-200 dark:border-slate-700 rounded-xl p-3 break-words"
              >
                {this.state.errorMessage}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors"
              >
                <RotateCcw size={14} />
                إعادة المحاولة
              </button>
              {this.props.onBackToPos && (
                <button
                  type="button"
                  onClick={() => {
                    this.handleRetry();
                    this.props.onBackToPos?.();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors"
                >
                  <ShoppingCart size={14} />
                  العودة إلى نقطة البيع
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ModuleErrorBoundary;
