const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

const router = express.Router();
const hash = pw => bcrypt.hashSync(pw, 10);

// Only admins can manage users
router.use('/users', requireRole('admin'));

// GET /api/users
router.get('/users', (req, res) => {
  try {
    const users = db
      .prepare(
        `
      SELECT id, username, display_name, role, status, must_change_password
      FROM app_users
      ORDER BY id ASC
    `
      )
      .all();
    res.json(users);
  } catch (e) {
    console.error('[users] GET error:', e);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

const ALLOWED_ROLES = new Set(['admin', 'manager', 'cashier']);
const ALLOWED_STATUSES = new Set(['active', 'inactive']);

// POST /api/users (Create new user)
router.post('/users', (req, res) => {
  try {
    const { username, password, role, display_name } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }
    if (role && !ALLOWED_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
    }

    const existing = db.prepare('SELECT id FROM app_users WHERE username = ?').get(username);
    if (existing) {
      return res.status(400).json({ error: 'Username already exists' });
    }

    const pwHash = hash(password);
    const stmt = db.prepare(`
      INSERT INTO app_users (username, password_hash, role, display_name, must_change_password)
      VALUES (?, ?, ?, ?, ?)
    `);

    // Force them to change password on first login for security
    const result = stmt.run(username, pwHash, role || 'cashier', display_name || username, 1);

    res.json({ success: true, id: result.lastInsertRowid });
  } catch (e) {
    console.error('[users] POST error:', e);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/users/:id (Update user & reset password)
router.put('/users/:id', (req, res) => {
  try {
    const id = req.params.id;
    const { role, display_name, status, new_password, force_password_change } = req.body;

    if (role && !ALLOWED_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
    }
    if (status && !ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status specified', code: 'INVALID_STATUS' });
    }

    // Prevent modifying the main admin
    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (
      user.username === 'admin' &&
      ((role && role !== 'admin') || (status && status !== 'active'))
    ) {
      return res.status(400).json({ error: 'Cannot downgrade or disable the main admin account' });
    }

    // Dynamic guard: prevent downgrading or disabling the last remaining active admin
    const willBeInactiveOrNonAdmin = (role && role !== 'admin') || (status && status !== 'active');

    if (user.role === 'admin' && willBeInactiveOrNonAdmin) {
      const remainingAdminsCount =
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM app_users WHERE role = 'admin' AND status = 'active' AND id != ?"
          )
          .get(id)?.count || 0;
      if (remainingAdminsCount < 1) {
        return res.status(400).json({
          error:
            'لا يمكن تعطيل أو خفض رتبة المسؤول النشط الوحيد في النظام (Cannot downgrade or disable the last remaining active admin)',
          code: 'LAST_ADMIN_PROTECTION',
        });
      }
    }

    let updates = [];
    let params = [];

    if (role) {
      updates.push('role = ?');
      params.push(role);
    }
    if (display_name) {
      updates.push('display_name = ?');
      params.push(display_name);
    }
    if (status) {
      updates.push('status = ?');
      params.push(status);
    }

    if (new_password) {
      updates.push('password_hash = ?');
      params.push(hash(new_password));
      if (force_password_change) {
        updates.push('must_change_password = 1');
      } else {
        updates.push('must_change_password = 0');
      }
    }

    if (updates.length > 0) {
      if (status || new_password || role) {
        updates.push('token_version = token_version + 1');
      }
      params.push(id);
      db.prepare(`UPDATE app_users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      if (status === 'inactive') {
        try {
          const { revokeUserSessions } = require('../services/session.service');
          revokeUserSessions(db, Number(id));
        } catch {
          /* ignore if sessions table not applicable */
        }
      }
    }

    res.json({ success: true });
  } catch (e) {
    console.error('[users] PUT error:', e);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/users/:id
router.delete('/users/:id', (req, res) => {
  try {
    const id = req.params.id;
    const user = db
      .prepare('SELECT id, username, role, status FROM app_users WHERE id = ?')
      .get(id);

    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.username === 'admin') {
      return res.status(400).json({ error: 'Cannot delete the main admin account' });
    }

    // Dynamic guard: prevent deleting the last remaining active admin
    if (user.role === 'admin') {
      const remainingAdminsCount =
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM app_users WHERE role = 'admin' AND status = 'active' AND id != ?"
          )
          .get(id)?.count || 0;
      if (remainingAdminsCount < 1) {
        return res.status(400).json({
          error:
            'لا يمكن حذف المسؤول النشط الوحيد المتبقي في النظام (Cannot delete the last remaining active admin)',
          code: 'LAST_ADMIN_PROTECTION',
        });
      }
    }

    // Cannot delete yourself
    if (id == req.user.uid) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    db.prepare('DELETE FROM app_users WHERE id = ?').run(id);
    try {
      const { revokeUserSessions } = require('../services/session.service');
      revokeUserSessions(db, Number(id));
    } catch {
      /* ignore if sessions table not applicable */
    }
    res.json({ success: true });
  } catch (e) {
    console.error('[users] DELETE error:', e);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
