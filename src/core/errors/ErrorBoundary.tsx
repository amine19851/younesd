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
    // You can also log the error to an error reporting service
    logger.error('Uncaught error:', error, errorInfo);
  }

  private handleRetry = () => {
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

      return (
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center border border-slate-100">
            <div className="w-20 h-20 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <AlertTriangle className="w-10 h-10 text-rose-600" />
            </div>

            <h1 className="text-2xl font-bold text-slate-800 mb-2">حدث خطأ غير متوقع</h1>

            <p className="text-slate-600 mb-8 leading-relaxed">
              {self.state.error?.message ||
                'عذراً، حدث خطأ ما أثناء معالجة طلبك. يرجى المحاولة مرة أخرى.'}
            </p>

            <button
              onClick={this.handleRetry}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 px-6 rounded-xl transition-colors active:scale-95 shadow-lg shadow-indigo-200"
            >
              <RefreshCw className="w-5 h-5" />
              إعادة المحاولة
            </button>
          </div>
        </div>
      );
    }

    return self.props.children;
  }
}
