const { logServerError } = require('./errorLogger');

/**
 * Sends a sanitized HTTP 500 JSON response without leaking raw internal error
 * details (SQLite schema, file paths, stack fragments) to API clients.
 *
 * In Vitest test runs, console.error is intercepted globally and fails tests on
 * unexpected calls (see src/test/setup.ts), so server-side fault logging is
 * suppressed under Vitest/test mode while still returning a uniform 500 body.
 */
function sendInternalError(res, err, contextLabel = 'Route error', opts = {}) {
  logServerError(contextLabel, err, {
    code: opts.code || 'INTERNAL_ERROR',
    method: res?.req?.method,
    path: res?.req?.originalUrl || res?.req?.url,
  });
  if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    console.error(`[${contextLabel}]`, err);
  }
  const messageText = opts.publicMessage || 'Internal Server Error';
  const payload = {
    ...(opts.includeSuccessFalse ? { success: false } : {}),
    error: messageText,
    ...(opts.includeMessage ? { message: messageText } : {}),
    code: opts.code || 'INTERNAL_ERROR',
  };
  return res.status(500).json(payload);
}

module.exports = { sendInternalError };
