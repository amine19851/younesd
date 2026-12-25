import { assertSafeMobileTransportUrl } from './transportSecurity';

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

export interface FetchJsonResult<T = unknown> {
  response: Response;
  ok: boolean;
  status: number;
  data: T | null;
}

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

/**
 * Like `fetchWithTimeout`, but keeps the AbortController timeout active until the full
 * JSON response body finishes downloading & parsing — preventing indefinite hangs in
 * React Native OkHttp when Wi-Fi drops AFTER response headers arrive (MOB-W1).
 */
export async function fetchJsonWithTimeout<T = unknown>(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<FetchJsonResult<T>> {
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

  let rejectOnTimeout: ((err: Error) => void) | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    rejectOnTimeout = reject;
  });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    rejectOnTimeout?.(new Error('انتهت مهلة الاتصال بالخادم (Timeout)'));
  }, timeoutMs);

  try {
    const response = await Promise.race([
      fetch(safeUrl, {
        ...init,
        signal: controller.signal,
      }),
      timeoutPromise,
    ]);

    let data: T | null = null;
    try {
      if (typeof response.json === 'function') {
        data = (await Promise.race([response.json(), timeoutPromise])) as T;
      } else if (typeof response.text === 'function') {
        const raw = await Promise.race([response.text(), timeoutPromise]);
        data = raw ? (JSON.parse(raw) as T) : null;
      }
    } catch (bodyErr) {
      if (timedOut) {
        throw new Error('انتهت مهلة الاتصال بالخادم (Timeout)');
      }
      if (bodyErr instanceof Error && bodyErr.name === 'AbortError') {
        throw bodyErr;
      }
      data = null;
    }

    return {
      response,
      ok: Boolean(response.ok),
      status: Number(response.status) || 0,
      data,
    };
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
