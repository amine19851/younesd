import { assertSafeMobileTransportUrl } from './transportSecurity';

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * Wraps `fetch` with an explicit AbortController timeout AND optional caller AbortSignal
 * plus transport-layer LAN/HTTPS enforcement so slow hosts fail promptly, user cancellation
 * aborts immediately, and tokens never leave the local LAN over cleartext HTTP.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const safeUrl = assertSafeMobileTransportUrl(url);
  const externalSignal = init.signal;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(safeUrl, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (externalSignal?.aborted && !timedOut) {
        const cancelErr = new Error('تم إيقاف المزامنة مؤقتاً');
        cancelErr.name = 'AbortError';
        throw cancelErr;
      }
      throw new Error('انتهت مهلة الاتصال بالخادم (Timeout)');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
