export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * Wraps `fetch` with an explicit AbortController timeout so slow or unreachable
 * LAN hosts fail promptly instead of leaving React Native / sync callers hanging.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  if (init.signal) {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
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
