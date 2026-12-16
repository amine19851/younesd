const { randomBytes } = require('crypto');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // one shift-length window
const IDLE_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes

/**
 * @contract Opaque, revocable, server-side session – never a stateless JWT for this use case.
 */
function createSession(db, user) {
  const token = randomBytes(32).toString('hex');
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at, last_activity_at) VALUES (?, ?, ?, ?, ?)`
  ).run(token, user.id, nowIso, expiresAt, nowIso);
  return { token, expiresAt };
}

function touchSession(db, token) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE sessions SET last_activity_at = ?
     WHERE token = ? AND (last_activity_at IS NULL OR datetime(?) > datetime(last_activity_at, '+30 seconds'))`
  ).run(now, token, now);
}

function validateSession(db, token) {
  const row = db
    .prepare(
      `SELECT user_id, expires_at, revoked_at, last_activity_at FROM sessions WHERE token = ?`
    )
    .get(token);

  if (!row) return { ok: false, code: 'NOT_FOUND' };
  if (row.revoked_at) return { ok: false, code: 'REVOKED' };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, code: 'EXPIRED' };

  if (row.last_activity_at) {
    const idleMs = Date.now() - new Date(row.last_activity_at).getTime();
    if (idleMs > IDLE_TIMEOUT_MS) return { ok: false, code: 'EXPIRED_IDLE' };
  }

  return { ok: true, userId: row.user_id };
}

function revokeSession(db, token) {
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE token = ? AND revoked_at IS NULL`).run(
    new Date().toISOString(),
    token
  );
}

function revokeUserSessions(db, userId, exceptToken = null) {
  const now = new Date().toISOString();
  if (exceptToken) {
    return db
      .prepare(
        `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token != ? AND revoked_at IS NULL`
      )
      .run(now, userId, exceptToken);
  }
  return db
    .prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
    .run(now, userId);
}

function extractSessionTokenFromCookie(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return undefined;
  const cookies = cookieHeader.split(';').map(c => c.trim());
  const sessionCookie = cookies.find(c => c.startsWith('session_token='));
  return sessionCookie ? sessionCookie.split('=')[1] : undefined;
}

function isHttpsRequest(req) {
  if (!req) return false;
  if (req.secure === true) return true;
  const trustProxy =
    typeof req.app?.get === 'function' ? Boolean(req.app.get('trust proxy')) : false;
  if (!trustProxy) return false;
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  if (!forwardedProto) return false;
  const firstProto = String(forwardedProto).split(',')[0].trim().toLowerCase();
  return firstProto === 'https';
}

function getSessionCookieOptions(req, expiresAt = undefined) {
  const opts = {
    httpOnly: true,
    sameSite: 'strict',
    secure: isHttpsRequest(req),
  };
  if (expiresAt !== undefined) {
    opts.expires = new Date(expiresAt);
  }
  return opts;
}

module.exports = {
  createSession,
  touchSession,
  validateSession,
  revokeSession,
  revokeUserSessions,
  extractSessionTokenFromCookie,
  isHttpsRequest,
  getSessionCookieOptions,
};
