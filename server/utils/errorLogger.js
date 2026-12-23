const fs = require('fs');
const path = require('path');
const { logsDir } = require('../config/paths');

const DEFAULT_MAX_LOG_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_STACK_LENGTH = 1500;
const MAX_MESSAGE_LENGTH = 800;

const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'passwd',
  'token',
  'secret',
  'pin',
  'apikey',
  'api_key',
  'authorization',
  'cookie',
  'passphrase',
  'recoverykey',
  'accesskey',
  'secretkey',
];

function redactString(value) {
  if (typeof value !== 'string') return String(value ?? '');
  return value
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g, '[REDACTED_JWT]');
}

function redactSensitiveData(input, depth = 0) {
  if (input === null || input === undefined) return input;
  if (depth > 6) return '[TRUNCATED]';
  if (typeof input === 'string') return redactString(input);
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 50).map(item => redactSensitiveData(item, depth + 1));
  }
  const out = {};
  for (const key of Object.keys(input)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEY_FRAGMENTS.some(frag => lower.includes(frag))) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactSensitiveData(input[key], depth + 1);
    }
  }
  return out;
}

function getErrorLogFilePath(logDirOverride) {
  return path.join(logDirOverride || logsDir, 'server-errors.jsonl');
}

function rotateLogFileIfNeeded(filePath, maxBytes = DEFAULT_MAX_LOG_SIZE_BYTES) {
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).size >= maxBytes) {
      const rotated = `${filePath}.1`;
      if (fs.existsSync(rotated)) {
        fs.unlinkSync(rotated);
      }
      fs.renameSync(filePath, rotated);
    }
  } catch {
    /* non-fatal rotation error */
  }
}

function logServerError(context, err, meta = {}, options = {}) {
  try {
    const targetDir = options.logDir || logsDir;
    fs.mkdirSync(targetDir, { recursive: true });
    const filePath = getErrorLogFilePath(targetDir);
    const maxBytes =
      typeof options.maxBytes === 'number' && options.maxBytes > 0
        ? options.maxBytes
        : DEFAULT_MAX_LOG_SIZE_BYTES;
    rotateLogFileIfNeeded(filePath, maxBytes);

    const rawMessage =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : err && typeof err === 'object' && 'message' in err
            ? String(err.message)
            : String(err ?? 'Unknown error');
    const rawStack = err instanceof Error && typeof err.stack === 'string' ? err.stack : undefined;

    const entry = {
      ts: new Date().toISOString(),
      level: options.level || 'error',
      context: String(context || 'ServerError').slice(0, 120),
      ...(meta?.method ? { method: String(meta.method).slice(0, 16) } : {}),
      ...(meta?.path ? { path: redactString(String(meta.path)).slice(0, 200) } : {}),
      ...(meta?.code || err?.code ? { code: String(meta?.code || err?.code).slice(0, 80) } : {}),
      message: redactString(rawMessage).slice(0, MAX_MESSAGE_LENGTH),
      ...(rawStack ? { stack: redactString(rawStack).slice(0, MAX_STACK_LENGTH) } : {}),
      ...(meta && typeof meta === 'object' && meta.details
        ? { details: redactSensitiveData(meta.details) }
        : {}),
    };

    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  } catch {
    return null;
  }
}

function readRecentServerErrors(limit = 200, options = {}) {
  try {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 1000);
    const filePath = getErrorLogFilePath(options.logDir);
    if (!fs.existsSync(filePath)) return [];
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    const slice = lines.slice(-safeLimit);
    const entries = [];
    for (const line of slice) {
      try {
        entries.push(JSON.parse(line));
      } catch {
        entries.push({ ts: null, level: 'error', context: 'raw', message: redactString(line) });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

module.exports = {
  DEFAULT_MAX_LOG_SIZE_BYTES,
  redactString,
  redactSensitiveData,
  getErrorLogFilePath,
  rotateLogFileIfNeeded,
  logServerError,
  readRecentServerErrors,
};
