const { Router } = require('express');
const { db } = require('../db');
const { loginWithPin, changePin } = require('../services/auth.service');
const {
  createSession,
  revokeSession,
  extractSessionTokenFromCookie,
  getSessionCookieOptions,
} = require('../services/session.service');

const authRouter = Router();
const { requirePermission } = require('../middleware/requirePermission');
const { requireAuth, requireRole } = require('../middleware/auth');
const { publicUsersThrottle, publicOwnerThrottle } = require('../middleware/publicUsersThrottle');

// P1-1: the full user directory is no longer public. It requires a session and
// manager/admin role governing employee management.
authRouter.get('/api/auth/users', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const users = db.prepare('SELECT id, full_name FROM users WHERE is_active = 1').all();
  res.json(users.map(u => ({ id: u.id, fullName: u.full_name })));
});

// P1-1: minimal public directory that the PIN login screen needs to render the
// picker. Strict per-IP throttle, never cached, only id + display name.
authRouter.get('/api/auth/users/for-login', publicUsersThrottle, (req, res) => {
  const users = db.prepare('SELECT id, full_name FROM users WHERE is_active = 1').all();
  res.setHeader('Cache-Control', 'no-store');
  res.json(users.map(u => ({ id: u.id, fullName: u.full_name })));
});

authRouter.get('/api/auth/owner', publicOwnerThrottle, (req, res) => {
  const { getActiveOwner } = require('../services/auth.service');
  const result = getActiveOwner(db);
  res.setHeader('Cache-Control', 'no-store');
  res.json(result);
});

authRouter.get('/api/auth/session', (req, res) => {
  if (!req.user || req.user.isActive === false)
    return res.status(401).json({ code: 'UNAUTHENTICATED' });
  res.json({
    user: {
      id: req.user.id || req.user.uid,
      fullName: req.user.fullName || req.user.username,
      mustChangeCredentials: req.user.mustChangeCredentials,
      role: req.user.role,
    },
  });
});

authRouter.post('/api/auth/login-pin', async (req, res) => {
  try {
    const { userId, pin } = req.body;
    if (
      typeof pin !== 'string' ||
      pin.length < 1 ||
      pin.length > 32 ||
      (typeof userId !== 'string' && typeof userId !== 'number') ||
      (typeof userId === 'string' && (userId.length < 1 || userId.length > 64))
    ) {
      return res.status(400).json({ code: 'BAD_REQUEST' });
    }

    // Rate limiting check
    const {
      checkLoginRateLimit,
      recordFailedAttempt,
      clearAttempts,
    } = require('../services/loginThrottle');
    const limitCheck = checkLoginRateLimit(db, userId, req.ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', Math.ceil(limitCheck.retryAfterMs / 1000));
      return res
        .status(429)
        .json({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: limitCheck.retryAfterMs });
    }

    const result = await loginWithPin(db, userId, pin);
    if (!result.ok) {
      recordFailedAttempt(db, userId, req.ip);
      return res.status(401).json({ code: result.code });
    }
    clearAttempts(db, userId, req.ip);

    const { isWeakPin } = require('../services/pinPolicy');
    if (isWeakPin(pin)) {
      db.prepare('UPDATE users SET must_change_credentials = 1 WHERE id = ?').run(result.user.id);
      result.user.mustChangeCredentials = true;
    }

    const { token, expiresAt } = createSession(db, result.user);
    res.cookie('session_token', token, getSessionCookieOptions(req, expiresAt));

    res.json({
      user: {
        id: result.user.id,
        fullName: result.user.fullName,
        mustChangeCredentials: result.user.mustChangeCredentials,
        role: result.user.role,
      },
    });
  } catch (err) {
    console.error('[auth] login-pin failed:', err);
    return res.status(500).json({ code: 'INTERNAL' });
  }
});

authRouter.post('/api/auth/login-owner', async (req, res) => {
  try {
    const { pin } = req.body;
    if (typeof pin !== 'string' || pin.length < 1 || pin.length > 32) {
      return res.status(400).json({ code: 'BAD_REQUEST' });
    }

    const { getActiveOwner, loginWithPin } = require('../services/auth.service');
    const ownerRes = getActiveOwner(db);
    if (!ownerRes.ok) {
      return res.status(400).json({ code: ownerRes.code });
    }
    const ownerId = ownerRes.owner.id;

    const {
      checkLoginRateLimit,
      recordFailedAttempt,
      clearAttempts,
    } = require('../services/loginThrottle');
    const limitCheck = checkLoginRateLimit(db, ownerId, req.ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', Math.ceil(limitCheck.retryAfterMs / 1000));
      return res
        .status(429)
        .json({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: limitCheck.retryAfterMs });
    }

    const result = await loginWithPin(db, ownerId, pin);
    if (!result.ok) {
      recordFailedAttempt(db, ownerId, req.ip);
      return res.status(401).json({ code: result.code });
    }
    clearAttempts(db, ownerId, req.ip);

    const { isWeakPin } = require('../services/pinPolicy');
    if (isWeakPin(pin)) {
      db.prepare('UPDATE users SET must_change_credentials = 1 WHERE id = ?').run(result.user.id);
      result.user.mustChangeCredentials = true;
    }

    const { token, expiresAt } = createSession(db, result.user);
    res.cookie('session_token', token, getSessionCookieOptions(req, expiresAt));

    res.json({
      user: {
        id: result.user.id,
        fullName: result.user.fullName,
        mustChangeCredentials: result.user.mustChangeCredentials,
        role: result.user.role,
      },
    });
  } catch (err) {
    console.error('[auth] login-owner failed:', err);
    return res.status(500).json({ code: 'INTERNAL' });
  }
});

authRouter.post('/api/auth/logout', (req, res) => {
  const token = extractSessionTokenFromCookie(req.headers.cookie);

  if (token) revokeSession(db, token);
  res.clearCookie('session_token', getSessionCookieOptions(req));
  res.status(204).end();
});

authRouter.post(
  '/api/auth/change-pin',
  requirePermission('auth:change_credentials'),
  async (req, res) => {
    const { currentPin, newPin } = req.body;
    if (typeof currentPin !== 'string' || typeof newPin !== 'string') {
      return res.status(400).json({ code: 'BAD_REQUEST' });
    }

    if (newPin === currentPin) {
      return res.status(400).json({ code: 'PIN_UNCHANGED' });
    }

    const {
      checkLoginRateLimit,
      recordFailedAttempt,
      clearAttempts,
    } = require('../services/loginThrottle');

    const limitCheck = checkLoginRateLimit(db, req.user.id || req.user.uid, req.ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', Math.ceil(limitCheck.retryAfterMs / 1000));
      return res
        .status(429)
        .json({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: limitCheck.retryAfterMs });
    }

    const result = await changePin(db, req.user.id || req.user.uid, currentPin, newPin, req.ip);
    if (!result.ok) {
      if (
        result.code === 'INVALID_PIN' ||
        result.code === 'USER_NOT_FOUND' ||
        result.code === 'USER_INACTIVE'
      ) {
        recordFailedAttempt(db, req.user.id || req.user.uid, req.ip);
      }
      return res.status(400).json({ code: result.code });
    }

    clearAttempts(db, req.user.id || req.user.uid, req.ip);

    // Replacement session was atomically issued inside changePin transaction
    if (result.session) {
      res.cookie(
        'session_token',
        result.session.token,
        getSessionCookieOptions(req, result.session.expiresAt)
      );
    }

    res.json({ ok: true });
  }
);

authRouter.post(
  '/api/auth/recovery/enroll',
  requireRole('admin'),
  requirePermission('auth:change_credentials'),
  async (req, res) => {
    try {
      const { currentPin } = req.body;
      if (typeof currentPin !== 'string' || currentPin.length < 1) {
        return res.status(400).json({ code: 'PIN_REQUIRED' });
      }

      const { enrollRecoveryCode } = require('../services/auth.service');
      const result = await enrollRecoveryCode(db, req.user.id || req.user.uid, currentPin, req.ip);
      if (!result.ok) {
        const status =
          result.code === 'TOO_MANY_ATTEMPTS' ? 429 : result.code === 'INVALID_PIN' ? 401 : 400;
        if (result.code === 'TOO_MANY_ATTEMPTS') {
          res.setHeader('Retry-After', Math.ceil((result.retryAfterMs || 0) / 1000));
        }
        return res.status(status).json({ code: result.code, retryAfterMs: result.retryAfterMs });
      }
      res.json({ ok: true, recoveryCode: result.recoveryCode });
    } catch (err) {
      console.error('[auth] recovery/enroll failed:', err);
      return res.status(500).json({ code: 'INTERNAL' });
    }
  }
);

authRouter.post('/api/auth/recovery/recover', async (req, res) => {
  try {
    const { recoveryCode, newPin } = req.body;
    if (typeof recoveryCode !== 'string' || typeof newPin !== 'string') {
      return res.status(400).json({ code: 'BAD_REQUEST' });
    }

    const {
      checkLoginRateLimit,
      recordFailedAttempt,
      clearAttempts,
    } = require('../services/loginThrottle');
    const limitCheck = checkLoginRateLimit(db, 'recovery', req.ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', Math.ceil(limitCheck.retryAfterMs / 1000));
      return res
        .status(429)
        .json({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: limitCheck.retryAfterMs });
    }

    const { recoverOwnerPin, loadUserById } = require('../services/auth.service');
    const result = await recoverOwnerPin(db, recoveryCode, newPin, req.ip);
    if (!result.ok) {
      recordFailedAttempt(db, 'recovery', req.ip);
      const status = result.code === 'INVALID_RECOVERY_CODE' ? 401 : 400;
      return res.status(status).json({ code: result.code });
    }

    clearAttempts(db, 'recovery', req.ip);

    // Replacement session was atomically issued inside recoverOwnerPin transaction
    if (result.session) {
      res.cookie(
        'session_token',
        result.session.token,
        getSessionCookieOptions(req, result.session.expiresAt)
      );
    }

    const user = loadUserById(db, result.owner.id);
    res.json({
      ok: true,
      user: {
        id: user.id,
        fullName: user.fullName,
        mustChangeCredentials: user.mustChangeCredentials,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('[auth] recovery/recover failed:', err);
    return res.status(500).json({ code: 'INTERNAL' });
  }
});

module.exports = authRouter;
