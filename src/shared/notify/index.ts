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
};

// Safe error extractor: never throws, no `any`.
export function notifyError(
  err: unknown,
  fallback = 'حدث خطأ غير متوقع'
): string {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : fallback;
  notify.error(message);
  return message;
}
