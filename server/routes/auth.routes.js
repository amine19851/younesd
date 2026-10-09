const { Router } = require('express');
const { db } = require('../db');
const { loginWithPin, changePin } = require('../services/auth.service');
const { createSession, revokeSession } = require('../services/session.service');

const authRouter = Router();
const { requirePermission } = require('../middleware/requirePermission');

authRouter.get('/api/auth/users', (req, res) => {
  const users = db.prepare('SELECT id, full_name, role_id FROM users WHERE is_active = 1').all();
  res.json(users.map(u => ({ id: u.id, fullName: u.full_name, roleId: u.role_id })));
});

authRouter.get('/api/auth/session', (req, res) => {
  if (!req.user) return res.status(401).json({ code: 'UNAUTHENTICATED' });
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
    res.cookie('session_token', token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      expires: new Date(expiresAt),
    });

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

authRouter.post('/api/auth/logout', (req, res) => {
  const cookieHeader = req.headers.cookie;
  let token = undefined;
  if (cookieHeader) {
    const cookies = cookieHeader.split(';').map(c => c.trim());
    const sessionCookie = cookies.find(c => c.startsWith('session_token='));
    if (sessionCookie) token = sessionCookie.split('=')[1];
  }

  if (token) revokeSession(db, token);
  res.clearCookie('session_token');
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

    const { validateNewPin } = require('../services/pinPolicy');
    const validation = validateNewPin(newPin);
    if (!validation.ok) {
      return res.status(400).json({ code: validation.code });
    }

    const result = await changePin(db, req.user.id || req.user.uid, currentPin, newPin);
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

    res.json({ ok: true });
  }
);

module.exports = authRouter;
