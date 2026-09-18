const { randomBytes } = require('crypto');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // one shift-length window

/**
 * @contract Opaque, revocable, server-side session — never a stateless JWT for this use case.
 */
function createSession(db, user) {
  const token = randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
  ).run(token, user.id, now.toISOString(), expiresAt);
  return { token, expiresAt };
}

function validateSession(db, token) {
  const row = db
    .prepare(`SELECT user_id, expires_at, revoked_at FROM sessions WHERE token = ?`)
    .get(token);

  if (!row) return { ok: false, code: 'NOT_FOUND' };
  if (row.revoked_at) return { ok: false, code: 'REVOKED' };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, code: 'EXPIRED' };

  return { ok: true, userId: row.user_id };
}

function revokeSession(db, token) {
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE token = ? AND revoked_at IS NULL`).run(
    new Date().toISOString(),
    token
  );
}

module.exports = {
  createSession,
  validateSession,
  revokeSession,
};
