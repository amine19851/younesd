import toast, { type ToastOptions } from 'react-hot-toast';

// Unified base options: RTL, top-center, consistent durations.
const base: ToastOptions = {
  position: 'top-center',
  style: { direction: 'rtl' },
};

export const notify = {
  success: (message: string, opts?: ToastOptions) =>
    toast.success(message, { ...base, duration: 3000, ...opts }),
  error: (message: string, opts?: ToastOptions) =>
    toast.error(message, { ...base, duration: 5000, ...opts }),
  warning: (message: string, opts?: ToastOptions) =>
    toast(message, { ...base, duration: 4000, icon: '⚠️', ...opts }),
  info: (message: string, opts?: ToastOptions) =>
    toast(message, { ...base, duration: 4000, icon: 'ℹ️', ...opts }),
  confirm: (message: string): Promise<boolean> =>
    new Promise(resolve => {
      toast(
        t => (
          <div className="flex flex-col gap-3 rtl">
            <span className="font-semibold text-gray-800 dark:text-white">{message}</span>
            <div className="flex gap-2 justify-end">
              <button
                className="px-3 py-1 bg-red-600 text-white rounded text-sm font-medium hover:bg-red-700 transition-colors"
                onClick={() => {
                  toast.dismiss(t.id);
                  resolve(true);
                }}
              >
                تأكيد
              </button>
              <button
                className="px-3 py-1 bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200 rounded text-sm font-medium hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                onClick={() => {
                  toast.dismiss(t.id);
                  resolve(false);
                }}
              >
                إلغاء
              </button>
            </div>
          </div>
        ),
        { ...base, duration: Infinity }
      );
    }),
};

// Safe error extractor: never throws, no `any`.
export function notifyError(err: unknown, fallback = 'حدث خطأ غير متوقع'): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  notify.error(message);
  return message;
}
