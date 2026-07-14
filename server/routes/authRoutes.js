const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { JWT_SECRET } = require('../config/env');
const { runBackup } = require('../services/backupService');
const fs = require('fs');

const { authMiddleware } = require('../middleware/auth');

module.exports = function createRouter(dbCtx) {
  const { db, recordStockLedgerEntry } = dbCtx;
  const idem = typeof getIdempotency !== 'undefined' ? getIdempotency(db) : null;
  const router = express.Router();
  const JWT_EXPIRES_IN = '12h';

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'too many login attempts' },
  });

  // POST /api/auth/login  { username, password } -> { token, role, username, displayName }
  router.post('/auth/login', loginLimiter, (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (!username || !password) {
        return res.status(400).json({ error: 'username and password required' });
      }
      const user = db
        .prepare('SELECT * FROM app_users WHERE LOWER(username) = LOWER(?)')
        .get(username);
      if (!user) return res.status(401).json({ error: 'invalid credentials' });
      const stored = user.password_hash || '';
      // SECURITY (rule #4): passwords are ALWAYS bcrypt-hashed — no plaintext comparison, no auto-upgrade.
      const ok = stored.startsWith('$2') && bcrypt.compareSync(password, stored);
      if (!ok) return res.status(401).json({ error: 'invalid credentials' });

      const token = jwt.sign(
        {
          uid: user.id,
          username: user.username,
          role: user.role,
        },
        JWT_SECRET,
        {
          expiresIn: JWT_EXPIRES_IN,
        }
      );
      return res.json({
        token,
        role: user.role,
        username: user.username,
        displayName: user.display_name || user.username,
        mustChangePassword: !!user.must_change_password,
      });
    } catch (e) {
      console.error('[auth/login]', e);
      return res.status(500).json({ error: 'login failed' });
    }
  });

  // GET /api/auth/me  -> current user from token (set by auth middleware)
  router.get('/auth/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'not authenticated' });
    return res.json({
      username: req.user.username || null,
      role: req.user.role || 'admin',
    });
  });

  // POST /api/auth/change-password
  router.post('/auth/change-password', authMiddleware, (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const user = db.prepare(`SELECT * FROM app_users WHERE id = ?`).get(req.user.uid);
    if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    const newHash = bcrypt.hashSync(newPassword, 10);
    db.prepare(`UPDATE app_users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
      newHash,
      user.id
    );
    res.json({ success: true });
  });

  // POST /api/auth/backup
  router.post('/auth/backup', authMiddleware, async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'forbidden: admins only' });
    }
    try {
      const file = await runBackup(true);
      const stat = fs.statSync(file);
      res.json({ file, sizeBytes: stat.size });
    } catch (err) {
      res.status(500).json({ error: 'backup failed' });
    }
  });

  return router;
};
