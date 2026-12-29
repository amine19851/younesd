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
  const conflict = useNewSessionStore((state: NewSessionState) => state.submitConflict);
  const submitSession = useNewSessionStore((state: NewSessionState) => state.submitSession);
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);

  if (!progress && errors.length === 0 && !conflict) return null;

  const percent = progress?.total ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="mb-6 bg-white dark:bg-slate-900 rounded-2xl border border-indigo-100 dark:border-indigo-900/50 shadow-sm overflow-hidden">
      {draft?.status === 'submitting' && progress && (
        <div className="p-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-2">
              <div className="w-5 h-5 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
              جاري حفظ الجلسة وتحديث المخزون...
            </h3>
            <span className="font-bold text-indigo-600 dark:text-indigo-400">
              {progress.completed} / {progress.total}
            </span>
          </div>
          <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-3 overflow-hidden">
            <div
              className="bg-indigo-600 h-full rounded-full transition-all duration-300 ease-out"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {conflict && draft?.status === 'draft' && (
        <div className="p-5 bg-amber-50 dark:bg-amber-950/40 border-t border-amber-200 dark:border-amber-800">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 rounded-lg shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="flex-1 space-y-3">
              <div>
                <h3 className="font-black text-amber-900 dark:text-amber-200">
                  تعارض حركات متزامنة أثناء الجرد (مبيعات أو مشتريات جديدة)
                </h3>
                <p className="text-sm text-amber-800 dark:text-amber-300 mt-1">
                  {conflict.message ||
                    'تغيّر رصيد صنف واحد أو أكثر بعد بدء جلسة الجرد. اختر طريقة الاعتماد المناسبة:'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void submitSession({ resolutionMode: 'variance' })}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-sm text-sm transition-colors"
                >
                  تطبيق صافي الفارق على الرصيد الحالي (موصى به)
                </button>
                <button
                  type="button"
                  onClick={() => void submitSession({ resolutionMode: 'overwrite', force: true })}
                  className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-lg shadow-sm text-sm transition-colors"
                >
                  فرض الكمية المعدودة حرفياً
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {!conflict && errors.length > 0 && draft?.status === 'draft' && (
        <div className="p-5 bg-rose-50 dark:bg-rose-950/40 border-t border-rose-100 dark:border-rose-900/50">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-lg shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="flex-1">
              <h3 className="font-black text-rose-900 dark:text-rose-200">
                فشل في إرسال بعض المنتجات ({errors.length})
              </h3>
              <p className="text-sm text-rose-700 dark:text-rose-300 mt-1 mb-3">
                حدث خطأ في الاتصال أو الخادم لبعض العناصر. التعديلات محفوظة محلياً. يرجى التحقق من
                الشبكة والمحاولة مجدداً.
              </p>

              <div className="bg-white dark:bg-slate-800 rounded-lg border border-rose-100 dark:border-rose-900/40 overflow-hidden text-sm max-h-40 overflow-y-auto mb-4">
                {errors.slice(0, 5).map((err: SubmitSessionError, i: number) => (
                  <div
                    key={i}
                    className="p-3 border-b border-rose-50 dark:border-rose-900/30 flex justify-between"
                  >
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      {err.row.productName}
                    </span>
                    <span className="text-rose-500 dark:text-rose-400 text-xs" dir="ltr">
                      {getErrorMessage(err.error)}
                    </span>
                  </div>
                ))}
                {errors.length > 5 && (
                  <div className="p-3 text-center text-slate-500 dark:text-slate-400 font-bold bg-slate-50 dark:bg-slate-800/80">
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
