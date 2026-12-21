import { AppState } from 'react-native';
import { showMobileToast } from '../store/outboxUiStore';
import {
  checkAndArmBootSentinel,
  disarmBootSentinel,
  loadDiagnosticEntries,
  recordDiagnosticEvent,
} from './diagnosticLogger';

interface ReactNativeErrorUtilsLike {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

let installed = false;

/**
 * Installs a process-wide crash shield for React Native 0.86 / Hermes Release APKs:
 * 1) Wraps `ErrorUtils.setGlobalHandler` so uncaught async/event exceptions are logged into
 *    the local diagnostic blackbox and surfaced as a recoverable Arabic toast instead of
 *    terminating the Android process to the home screen.
 * 2) Captures `onunhandledrejection` events when supported by the runtime.
 * 3) Listens to `AppState` (`memoryWarning` / `background`) to log OS memory pressure and
 *    disarm/arm the Boot Crash Sentinel cleanly.
 */
export function installGlobalCrashShield(meta?: {
  version?: string;
  buildCode?: number;
}): () => void {
  if (installed) {
    return () => {};
  }
  installed = true;

  void loadDiagnosticEntries().then(() => checkAndArmBootSentinel(meta));

  const g = globalThis as unknown as {
    ErrorUtils?: ReactNativeErrorUtilsLike;
    onunhandledrejection?: ((event: { reason?: unknown }) => void) | null;
  };

  let previousGlobalHandler: ((error: unknown, isFatal?: boolean) => void) | undefined;
  if (g.ErrorUtils && typeof g.ErrorUtils.setGlobalHandler === 'function') {
    previousGlobalHandler = g.ErrorUtils.getGlobalHandler?.();
    g.ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      const errObj = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'));
      recordDiagnosticEvent({
        level: isFatal ? 'fatal' : 'error',
        source: 'global-error-utils',
        message: errObj.message,
        stack: errObj.stack,
      });

      try {
        showMobileToast({
          message: 'تم احتواء خطأ غير متوقع وحفظه في سجل التشخيص — بياناتك بأمان.',
          tone: 'warning',
          durationMs: 3600,
        });
      } catch {
        // ignore toast errors during fatal handling
      }

      // In dev mode preserve RedBox visibility; in release builds keep non-native JS errors recoverable
      const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
      if (isDev && typeof previousGlobalHandler === 'function') {
        previousGlobalHandler(error, isFatal);
      }
    });
  }

  const previousRejectionHandler = g.onunhandledrejection;
  try {
    g.onunhandledrejection = (event: { reason?: unknown }) => {
      const reason = event?.reason;
      const errObj = reason instanceof Error ? reason : new Error(String(reason ?? 'Unhandled rejection'));
      recordDiagnosticEvent({
        level: 'error',
        source: 'unhandled-rejection',
        message: errObj.message,
        stack: errObj.stack,
      });
      if (typeof previousRejectionHandler === 'function') {
        previousRejectionHandler(event);
      }
    };
  } catch {
    // ignore read-only global in restricted environments
  }

  let memSub: { remove: () => void } | null = null;
  let stateSub: { remove: () => void } | null = null;
  try {
    if (AppState && typeof AppState.addEventListener === 'function') {
      memSub = AppState.addEventListener('memoryWarning', () => {
        recordDiagnosticEvent({
          level: 'warn',
          source: 'android-memory-warning',
          message: 'تلقى التطبيق تحذيراً بانخفاض ذاكرة الهاتف (memoryWarning)',
        });
      });
      stateSub = AppState.addEventListener('change', nextState => {
        if (nextState === 'background' || nextState === 'inactive') {
          void disarmBootSentinel();
        } else if (nextState === 'active') {
          void checkAndArmBootSentinel(meta);
        }
      });
    }
  } catch {
    // ignore in headless test environments
  }

  return () => {
    installed = false;
    memSub?.remove();
    stateSub?.remove();
    if (g.ErrorUtils && typeof g.ErrorUtils.setGlobalHandler === 'function' && previousGlobalHandler) {
      g.ErrorUtils.setGlobalHandler(previousGlobalHandler);
    }
  };
}

export function resetGlobalCrashShieldForTests(): void {
  installed = false;
}
