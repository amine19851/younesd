const { Router } = require('express');
const { db } = require('../db');
const { loginWithPin, changePin } = require('../services/auth.service');
const { createSession, revokeSession } = require('../services/session.service');

const authRouter = Router();
const { requirePermission } = require('../middleware/requirePermission');
const { attachSession } = require('../middleware/attachSession');

authRouter.get('/api/auth/users', (req, res) => {
  const users = db.prepare('SELECT id, full_name, role_id FROM users WHERE is_active = 1').all();
  res.json(users.map(u => ({ id: u.id, fullName: u.full_name, roleId: u.role_id })));
});

authRouter.get('/api/auth/session', attachSession, (req, res) => {
  if (!req.user) return res.status(401).json({ code: 'UNAUTHENTICATED' });
  res.json({
    user: {
      id: req.user.id,
      fullName: req.user.fullName,
      mustChangeCredentials: req.user.mustChangeCredentials,
      role: req.user.role,
    },
  });
});

authRouter.post('/api/auth/login-pin', async (req, res) => {
  const { userId, pin } = req.body;
  if (!userId || !pin) return res.status(400).json({ code: 'BAD_REQUEST' });

  const result = await loginWithPin(db, userId, pin);
  if (!result.ok) return res.status(401).json({ code: result.code });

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
  attachSession,
  requirePermission('auth:change_credentials'),
  async (req, res) => {
    const { currentPin, newPin } = req.body;
    if (!currentPin || !newPin) return res.status(400).json({ code: 'BAD_REQUEST' });
    if (newPin.length < 4) return res.status(400).json({ code: 'PIN_TOO_SHORT' });

    const result = await changePin(db, req.user.id, currentPin, newPin);
    if (!result.ok) {
      return res.status(400).json({ code: result.code });
    }

    res.json({ ok: true });
  }
);

module.exports = authRouter;
