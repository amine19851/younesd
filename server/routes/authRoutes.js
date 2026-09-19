const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { db } = require('../db');
const { JWT_SECRET } = require('../config/env');
const crypto = require('crypto');
const { runBackup } = require('../services/backupService');
const fs = require('fs');

const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const JWT_EXPIRES_IN = '30d';

const { isTestEnvironment } = require('../lib/isTestEnvironment');
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnvironment() ? 100 : 5,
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
      { uid: user.id, username: user.username, role: user.role, tokenVersion: user.token_version },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    return res.json({
      token,
      id: user.id,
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
  db.prepare(
    `UPDATE app_users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?`
  ).run(newHash, user.id);
  res.json({ success: true });
});

// POST /api/auth/backup
router.post('/auth/backup', authMiddleware, async (req, res) => {
  const role = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name;
  if (role !== 'admin') {
    return res.status(403).json({ error: 'forbidden: admins only' });
  }
  try {
    const file = await runBackup(true);
    const stat = fs.statSync(file);
    res.json({ file, sizeBytes: stat.size });
  } catch {
    res.status(500).json({ error: 'backup failed' });
  }
});
// POST /api/auth/recovery-key
router.post('/auth/recovery-key', authMiddleware, (req, res) => {
  const role = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name;
  if (role !== 'admin') {
    return res.status(403).json({ error: 'forbidden: admins only' });
  }
  try {
    // Generate a secure 16-character hex string
    const rawKey = 'REC-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    const keyHash = bcrypt.hashSync(rawKey, 10);

    // Store in settings table (create or update)
    db.prepare(
      `
      INSERT INTO settings (key, value) 
      VALUES ('admin_recovery_key', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `
    ).run(keyHash);

    res.json({ success: true, recoveryKey: rawKey });
  } catch (e) {
    console.error('[auth/recovery-key]', e);
    res.status(500).json({ error: 'Failed to generate recovery key' });
  }
});

// POST /api/auth/recover (Public - Limiter applied)
router.post('/auth/recover', loginLimiter, (req, res) => {
  try {
    const { recoveryKey, newPassword } = req.body || {};
    if (!recoveryKey || !newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'Invalid input or password too short (min 8)' });
    }

    const row = db.prepare(`SELECT value FROM settings WHERE key = 'admin_recovery_key'`).get();
    if (!row || !row.value) {
      return res.status(400).json({ error: 'No recovery key is configured on this system.' });
    }

    const ok = bcrypt.compareSync(recoveryKey, row.value);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid recovery key.' });
    }

    // Reset password for main admin
    const newHash = bcrypt.hashSync(newPassword, 10);
    const result = db
      .prepare(
        `UPDATE app_users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE username = 'admin'`
      )
      .run(newHash);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Admin account not found.' });
    }

    // Immediately revoke the recovery key (One-time use)
    db.prepare(`DELETE FROM settings WHERE key = 'admin_recovery_key'`).run();

    res.json({ success: true });
  } catch (e) {
    console.error('[auth/recover]', e);
    res.status(500).json({ error: 'Failed to recover password' });
  }
});

module.exports = router;
