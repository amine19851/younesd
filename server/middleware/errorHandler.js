const crypto = require('crypto');

const sanitizeForLog = v => (typeof v === 'string' ? v.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ') : v);

const HIDDEN_FIELDS = [
  'password',
  'token',
  'secret',
  'pin',
  'authorization',
  'cookie',
  'apikey',
  'api_key',
  'jwt',
  'refresh',
  'otp',
  'card',
  'cvv',
  'iban',
  'ssn',
];

// Cleanse secrets/passwords before logging
function sanitizePayload(body, _seen, _depth) {
  const depth = _depth || 0;
  if (depth > 6) return '[Truncated]';
  if (body === null || body === undefined) return body;
  if (typeof body !== 'object') return body;

  const seen = _seen || new WeakSet();
  if (seen.has(body)) return '[Circular]';
  seen.add(body);

  try {
    if (Array.isArray(body)) {
      return body.map(item => sanitizePayload(item, seen, depth + 1));
    }

    const sanitized = {};
    for (const key of Object.keys(body)) {
      if (HIDDEN_FIELDS.some(h => key.toLowerCase().includes(h))) {
        sanitized[key] = '***';
      } else if (typeof body[key] === 'object' && body[key] !== null) {
        sanitized[key] = sanitizePayload(body[key], seen, depth + 1);
      } else {
        sanitized[key] = body[key];
      }
    }
    return sanitized;
  } catch {
    return '[SanitizeError]';
  }
}

// 4-arg error handler ONLY (safe: runs only when next(err) is called).
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  // Coerce/clamp status to integer in 400–599
  let status = parseInt(err.status, 10);
  if (Number.isNaN(status) || status < 400 || status > 599) status = 500;

  const isServerError = status >= 500;
  const errorId = crypto.randomUUID();

  const errorLog = {
    timestamp: new Date().toISOString(),
    errorId,
    method: sanitizeForLog(req.method),
    route: sanitizeForLog(req.originalUrl),
    payload: sanitizePayload(req.body),
    error: sanitizeForLog(err.message) || 'Internal Server Error',
    ...(isServerError ? { stack: sanitizeForLog(err.stack) } : {}),
  };

  let logOutput;
  try {
    logOutput = JSON.stringify(errorLog, null, 2);
  } catch {
    logOutput = `errorId=${errorId} error=${sanitizeForLog(err.message)}`;
  }

  console.error('\n=== [SERVER ERROR] ===');
  console.error(logOutput);
  console.error('======================\n');

  // For 4xx: only expose err.message when err.expose === true (http-errors pattern)
  // For 5xx: always generic message to client
  const clientErrorMessage = isServerError
    ? 'Internal Server Error'
    : err.expose
      ? err.message || 'Error'
      : 'Error';

  const payload = { success: false, error: clientErrorMessage, errorId };

  res.status(status).json(payload);
}

module.exports = { errorHandler, sanitizePayload };
