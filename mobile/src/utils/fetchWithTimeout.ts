import { assertSafeMobileTransportUrl } from './transportSecurity';

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * Wraps `fetch` with an explicit AbortController timeout and transport-layer
 * LAN/HTTPS enforcement so slow hosts fail promptly and tokens never leave
 * the local LAN over cleartext HTTP.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const safeUrl = assertSafeMobileTransportUrl(url);
  if (init.signal) {
    return fetch(safeUrl, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(safeUrl, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('انتهت مهلة الاتصال بالخادم (Timeout)');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
