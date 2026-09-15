import React from 'react';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { SubmitSessionError } from '../types';

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown Error';
};

export const SubmitProgress: React.FC = () => {
  const progress = useNewSessionStore((state: NewSessionState) => state.submitProgress);
  const errors = useNewSessionStore((state: NewSessionState) => state.submitErrors);
  const submitSession = useNewSessionStore((state: NewSessionState) => state.submitSession);
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);

  if (!progress && errors.length === 0) return null;

  const percent = progress?.total ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="mb-6 bg-white rounded-2xl border border-indigo-100 shadow-sm overflow-hidden">
      {draft?.status === 'submitting' && progress && (
        <div className="p-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-bold text-indigo-900 flex items-center gap-2">
              <div className="w-5 h-5 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
              جاري حفظ الجلسة وتحديث المخزون...
            </h3>
            <span className="font-bold text-indigo-600">
              {progress.completed} / {progress.total}
            </span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
            <div
              className="bg-indigo-600 h-full rounded-full transition-all duration-300 ease-out"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {errors.length > 0 && draft?.status === 'draft' && (
        <div className="p-5 bg-rose-50 border-t border-rose-100">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-rose-100 text-rose-600 rounded-lg shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="flex-1">
              <h3 className="font-black text-rose-900">
                فشل في إرسال بعض المنتجات ({errors.length})
              </h3>
              <p className="text-sm text-rose-700 mt-1 mb-3">
                حدث خطأ في الاتصال أو الخادم لبعض العناصر. التعديلات محفوظة محلياً. يرجى التحقق من
                الشبكة والمحاولة مجدداً.
              </p>

              <div className="bg-white rounded-lg border border-rose-100 overflow-hidden text-sm max-h-40 overflow-y-auto mb-4">
                {errors.slice(0, 5).map((err: SubmitSessionError, i: number) => (
                  <div key={i} className="p-3 border-b border-rose-50 flex justify-between">
                    <span className="font-bold text-slate-700">{err.row.productName}</span>
                    <span className="text-rose-500 text-xs" dir="ltr">
                      {getErrorMessage(err.error)}
                    </span>
                  </div>
                ))}
                {errors.length > 5 && (
                  <div className="p-3 text-center text-slate-500 font-bold bg-slate-50">
                    + {errors.length - 5} أخطاء أخرى
                  </div>
                )}
              </div>

              <button
                onClick={() => submitSession()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shadow-sm flex items-center gap-2 transition-colors"
              >
                <RefreshCw size={16} />
                <span>إعادة محاولة إرسال الفاشل</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
