const { IS_PROD } = require('../config/env');

// Cleanse secrets/passwords before logging
function sanitizePayload(body) {
  if (!body) return body;
  const sanitized = { ...body };
  const hiddenFields = ['password', 'token', 'secret', 'pin'];
  for (const key of Object.keys(sanitized)) {
    if (hiddenFields.some(h => key.toLowerCase().includes(h))) {
      sanitized[key] = '***';
    } else if (typeof sanitized[key] === 'object') {
      sanitized[key] = sanitizePayload(sanitized[key]);
    }
  }
  return sanitized;
}

// 4-arg error handler ONLY (safe: runs only when next(err) is called).
function errorHandler(err, req, res, next) {
  const status = err.status || 500;

  const errorLog = {
    timestamp: new Date().toISOString(),
    method: req.method,
    route: req.originalUrl,
    payload: sanitizePayload(req.body),
    error: err.message || 'Internal Server Error',
    stack: err.stack,
  };

  console.error('\n=== [SERVER ERROR] ===');
  console.error(JSON.stringify(errorLog, null, 2));
  console.error('======================\n');

  const isServerError = status >= 500;
  const clientErrorMessage = isServerError ? 'Internal Server Error' : err.message || 'Error';

  const payload = { success: false, error: clientErrorMessage };
  if (!IS_PROD) payload.stack = err.stack;
  else if (isServerError) payload.errorId = Date.now().toString(36);

  res.status(status).json(payload);
}

module.exports = { errorHandler };
