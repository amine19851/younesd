/**
 * Helpers for safe offline/transient-network detection across POS & CRM mutations
 * without coupling callers to `instanceof AppError` (which breaks under partial `api/client` mocks).
 */

export function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as { status?: unknown; response?: { status?: unknown } };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.response?.status === 'number') return candidate.response.status;
  return undefined;
}

export function isTransientNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }

  const status = getErrorStatus(err);
  if (typeof status === 'number' && status > 0) {
    // 502/503/504/408/429 or server unreachable proxies are transient; 4xx (except 408/429) & 500 domain errors are not.
    return status === 408 || status === 502 || status === 503 || status === 504;
  }

  if (err instanceof TypeError) {
    return true;
  }

  if (err && typeof err === 'object') {
    const { name, message, code } = err as { name?: unknown; message?: unknown; code?: unknown };
    if (code === 'REQUEST_TIMEOUT') return true;
    if (name === 'AbortError' || name === 'TimeoutError') return true;
    if (name === 'AppError' && status === 0) return true;
    if (typeof message === 'string') {
      return /failed to fetch|networkerror|network error|load failed|err_connection|timeout|timed out|aborted|offline|انتهت مهلة/i.test(
        message
      );
    }
  }

  return false;
}
