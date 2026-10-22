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
  try {
    const tableExists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
      .get();
    if (!tableExists) return;

    const now = new Date().toISOString();
    if (exceptToken) {
      db.prepare(
        `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token != ? AND revoked_at IS NULL`
      ).run(now, userId, exceptToken);
    } else {
      db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(
        now,
        userId
      );
    }
  } catch (err) {
    if (err && err.message && err.message.includes('no such table: sessions')) {
      return;
    }
    throw err;
  }
}

module.exports = {
  createSession,
  touchSession,
  validateSession,
  revokeSession,
  revokeUserSessions,
};
