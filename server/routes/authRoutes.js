const express = require('express');
const bcrypt = require('bcryptjs');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { JWT_SECRET } = require('../config/env');
const { runBackup } = require('../services/backupService');
const { revokeUserSessions } = require('../services/session.service');
const {
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
} = require('../services/loginThrottle');
const { logAudit } = require('../services/auditService');
const fs = require('fs');

const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const JWT_EXPIRES_IN = '30d';

async function verifyPasswordHash(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('$2')) {
    return bcrypt.compareSync(password, storedHash);
  }
  if (storedHash.startsWith('$argon2')) {
    return argon2.verify(storedHash, password);
  }
  return false;
}

// POST /api/auth/login  { username, password } -> { token, role, username, displayName }
router.post('/auth/login', async (req, res) => {
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.ENABLE_LEGACY_PASSWORD_LOGIN !== 'true'
  ) {
    return res.status(410).json({
      code: 'LEGACY_LOGIN_DISABLED',
      error: 'Legacy password login is disabled in production; use PIN authentication.',
    });
  }
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'username and password required' });
    }

    const throttleKey = `login:${String(username).trim().toLowerCase()}`;
    const limitCheck = checkLoginRateLimit(db, throttleKey, req.ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', Math.ceil(limitCheck.retryAfterMs / 1000));
      return res.status(429).json({
        error: 'too many login attempts',
        code: 'TOO_MANY_ATTEMPTS',
        retryAfterMs: limitCheck.retryAfterMs,
      });
    }

    const user = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.password_hash, u.is_active, u.must_change_credentials, u.token_version,
                r.name AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.username) = LOWER(?)`
      )
      .get(String(username).trim());

    if (!user || user.is_active !== 1 || !user.password_hash) {
      recordFailedAttempt(db, throttleKey, req.ip);
      return res.status(401).json({ error: 'invalid credentials' });
    }

    const ok = await verifyPasswordHash(password, user.password_hash);
    if (!ok) {
      recordFailedAttempt(db, throttleKey, req.ip);
      return res.status(401).json({ error: 'invalid credentials' });
    }

    // Reject initial default password if system setup has already been completed
    if (password === 'admin123' && user.must_change_credentials === 0) {
      recordFailedAttempt(db, throttleKey, req.ip);
      return res.status(401).json({ error: 'default credentials expired' });
    }

    // Auto-upgrade legacy bcrypt password hashes to argon2 on successful login
    if (String(user.password_hash).startsWith('$2')) {
      try {
        const upgradedHash = await argon2.hash(password);
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(upgradedHash, user.id);
      } catch {
        // non-fatal hash migration failure
      }
    }

    clearAttempts(db, throttleKey, req.ip);

    const token = jwt.sign(
      {
        id: user.id,
        uid: user.id,
        username: user.username || user.full_name,
        role: user.role,
        tokenVersion: user.token_version,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    return res.json({
      token,
      id: user.id,
      role: user.role,
      username: user.username || user.full_name,
      displayName: user.full_name || user.username,
      mustChangePassword: !!user.must_change_credentials,
    });
  } catch (e) {
    console.error('[auth/login]', e);
    return res.status(500).json({ error: 'login failed' });
  }
});

// GET /api/auth/me  -> current user from token (set by auth middleware)
router.get('/auth/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'not authenticated' });
  const role = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name;
  if (!role) {
    return res.status(403).json({ error: 'Insufficient permission: user role is missing' });
  }
  return res.json({
    id: req.user.id ?? req.user.uid ?? null,
    username: req.user.username || req.user.fullName || null,
    role,
  });
});

// POST /api/auth/change-password
router.post('/auth/change-password', authMiddleware, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  }
  const actorId = req.user.id ?? req.user.uid;
  const user = db.prepare(`SELECT * FROM users WHERE id = ? AND is_active = 1`).get(actorId);
  if (!user || !(await verifyPasswordHash(currentPassword, user.password_hash))) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  const newHash = await argon2.hash(String(newPassword));
  db.transaction(() => {
    db.prepare(
      `UPDATE users
       SET password_hash = ?, must_change_credentials = 0, token_version = token_version + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(newHash, user.id);
    revokeUserSessions(db, user.id);
    logAudit(user.username || user.full_name, 'PASSWORD_CHANGED', 'user', user.id, {}, req.ip);
  })();
  res.json({ success: true });
});

// POST /api/auth/backup (legacy alias; prefer POST /api/backup)
router.post('/auth/backup', authMiddleware, async (req, res) => {
  const role = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name;
  if (role !== 'admin') {
    return res.status(403).json({ error: 'forbidden: admins only' });
  }
  try {
    res.setHeader('Deprecation', 'true');
    const file = await runBackup(true);
    const stat = fs.statSync(file);
    res.json({ file, sizeBytes: stat.size });
  } catch {
    res.status(500).json({ error: 'backup failed' });
  }
});

module.exports = router;
