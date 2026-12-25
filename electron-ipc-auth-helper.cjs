'use strict';

const defaultHttp = require('http');

function extractRoleName(user) {
  if (!user || typeof user !== 'object') return '';
  const role = user.role;
  if (typeof role === 'string') return role.trim().toLowerCase();
  if (role && typeof role === 'object') {
    const raw = role.name ?? role.role_name ?? role.roleName ?? role.slug ?? '';
    return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  }
  return '';
}

function makeIpcAuthError(code, message) {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  return err;
}

async function readSessionCookieFromEvent(event, backendPort) {
  const cookiesApi = event?.sender?.session?.cookies;
  if (!cookiesApi || typeof cookiesApi.get !== 'function') {
    return null;
  }
  const urls = [`http://127.0.0.1:${backendPort}`, `http://localhost:${backendPort}`];
  for (const url of urls) {
    try {
      const list = await cookiesApi.get({ url, name: 'session_token' });
      if (Array.isArray(list)) {
        const hit = list.find(
          c => c && c.name === 'session_token' && typeof c.value === 'string' && c.value.trim()
        );
        if (hit) return hit.value.trim();
      }
    } catch {
      // try next origin
    }
  }
  return null;
}

function fetchBackendSession({
  backendPort,
  cookieValue,
  httpModule = defaultHttp,
  timeoutMs = 3000,
}) {
  return new Promise((resolve, reject) => {
    const req = httpModule.request(
      {
        hostname: '127.0.0.1',
        port: backendPort,
        path: '/api/auth/session',
        method: 'GET',
        headers: {
          Cookie: `session_token=${cookieValue}`,
          Accept: 'application/json',
        },
        timeout: timeoutMs,
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = raw ? JSON.parse(raw) : null;
          } catch {
            body = null;
          }
          resolve({ status: res.statusCode || 0, body });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(
        makeIpcAuthError('IPC_ADMIN_SESSION_REQUIRED', 'انتهت مهلة التحقق من جلسة المدير')
      );
    });
    req.on('error', err => {
      reject(
        err?.code === 'IPC_ADMIN_SESSION_REQUIRED'
          ? err
          : makeIpcAuthError(
              'IPC_ADMIN_SESSION_REQUIRED',
              'تعذر التحقق من جلسة المدير مع الخادم المحلي'
            )
      );
    });
    req.end();
  });
}

/**
 * Verifies that the Electron IPC caller holds an active backend `admin` session cookie
 * with changed initial credentials before allowing destructive or network-exposing IPC calls.
 */
async function assertAdminIpcSession(
  event,
  {
    backendPort = 3000,
    httpModule = defaultHttp,
    requireChangedCredentials = true,
    timeoutMs = 3000,
  } = {}
) {
  const cookieValue = await readSessionCookieFromEvent(event, backendPort);
  if (!cookieValue) {
    throw makeIpcAuthError(
      'IPC_ADMIN_SESSION_REQUIRED',
      'يتطلب هذا الإجراء تسجيل الدخول بجلسة مدير (admin) نشطة'
    );
  }

  const { status, body } = await fetchBackendSession({
    backendPort,
    cookieValue,
    httpModule,
    timeoutMs,
  });

  if (status !== 200 || !body || !body.user) {
    throw makeIpcAuthError(
      'IPC_ADMIN_SESSION_REQUIRED',
      'جلسة المستخدم غير صالحة أو منتهية الصلاحية'
    );
  }

  const roleName = extractRoleName(body.user);
  if (roleName !== 'admin') {
    throw makeIpcAuthError('IPC_ADMIN_ROLE_REQUIRED', 'هذا الإجراء محصور بحساب المدير (admin) فقط');
  }

  if (requireChangedCredentials && Boolean(body.user.mustChangeCredentials)) {
    throw makeIpcAuthError(
      'IPC_INITIAL_CREDENTIALS_MUST_BE_CHANGED',
      'يجب تغيير الرمز السري المبدئي للحساب الإداري قبل تنفيذ هذا الإجراء'
    );
  }

  return {
    id: body.user.id,
    fullName: body.user.fullName || null,
    roleName,
    mustChangeCredentials: Boolean(body.user.mustChangeCredentials),
  };
}

module.exports = {
  extractRoleName,
  readSessionCookieFromEvent,
  assertAdminIpcSession,
};
