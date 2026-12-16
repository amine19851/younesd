const express = require('express');
const argon2 = require('argon2');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { revokeUserSessions } = require('../services/session.service');
const { validateNewPin } = require('../services/pinPolicy');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');

const router = express.Router();

// Only admins can manage users
router.use('/users', requireRole('admin'));

const ALLOWED_ROLES = new Set(['admin', 'manager', 'cashier']);
const ALLOWED_STATUSES = new Set(['active', 'inactive']);

// GET /api/users
router.get('/users', (req, res) => {
  try {
    const users = db
      .prepare(
        `
      SELECT
        u.id,
        COALESCE(u.username, '') AS username,
        u.full_name AS display_name,
        u.full_name AS fullName,
        r.name AS role,
        u.role_id AS roleId,
        CASE WHEN u.is_active = 1 THEN 'active' ELSE 'inactive' END AS status,
        u.is_active AS isActive,
        u.must_change_credentials AS must_change_password,
        u.must_change_credentials AS mustChangeCredentials,
        CASE WHEN u.pin_hash IS NOT NULL AND u.pin_hash != '' AND u.pin_hash NOT LIKE '!%' THEN 1 ELSE 0 END AS hasPin,
        u.created_at AS createdAt
      FROM users u
      JOIN roles r ON r.id = u.role_id
      ORDER BY u.id ASC
    `
      )
      .all();
    res.json(users);
  } catch (e) {
    console.error('[users] GET error:', e);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/users (Create new user)
router.post('/users', async (req, res) => {
  try {
    const { username, password, pin, role, display_name, fullName, force_password_change } =
      req.body || {};

    const cleanUsername = typeof username === 'string' && username.trim() ? username.trim() : null;
    const resolvedFullName =
      (typeof fullName === 'string' && fullName.trim()) ||
      (typeof display_name === 'string' && display_name.trim()) ||
      cleanUsername;

    if (!resolvedFullName || (!password && !pin)) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    if (
      password !== undefined &&
      password !== null &&
      password !== '' &&
      String(password).length < 8
    ) {
      return res.status(400).json({
        error:
          'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل (Password must be at least 8 characters)',
        code: 'PASSWORD_TOO_SHORT',
      });
    }

    const targetRole = role || 'cashier';
    if (!ALLOWED_ROLES.has(targetRole)) {
      return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
    }

    if (pin !== undefined && pin !== null && pin !== '') {
      const pinStr = String(pin);
      const pinCheck = validateNewPin(pinStr);
      if (!pinCheck.ok) {
        return res.status(400).json({
          error: 'الرمز السري يجب أن يتكون من 6 إلى 12 رقماً غير متكررة أو متسلسلة',
          code: pinCheck.code,
        });
      }
    }

    if (cleanUsername) {
      const existing = db
        .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
        .get(cleanUsername);
      if (existing) {
        return res.status(400).json({ error: 'Username already exists' });
      }
    }

    const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(targetRole);
    if (!roleRow) {
      return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
    }

    const pwHash = password ? await argon2.hash(String(password)) : null;
    const pinHash =
      pin !== undefined && pin !== null && pin !== ''
        ? await argon2.hash(String(pin))
        : '!bcrypt-only!';
    const mustChange = force_password_change === false ? 0 : 1;
    const actorName = req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system');

    let newUserId;
    db.transaction(() => {
      const result = db
        .prepare(
          `
        INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
        VALUES (?, ?, ?, ?, ?, 1, datetime('now'), ?, 1)
      `
        )
        .run(resolvedFullName, cleanUsername, pinHash, pwHash, roleRow.id, mustChange);
      newUserId = result.lastInsertRowid;

      logAudit(
        actorName,
        'USER_CREATED',
        'user',
        newUserId,
        { username: cleanUsername, fullName: resolvedFullName, role: targetRole },
        req.ip
      );

      appendFromActor(db, {
        actor: actorName,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: newUserId,
        ip: req.ip,
        details: {
          username: cleanUsername,
          fullName: resolvedFullName,
          role: targetRole,
          mustChangeCredentials: mustChange === 1,
        },
      });
    })();

    res.json({ success: true, id: newUserId });
  } catch (e) {
    console.error('[users] POST error:', e);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/users/:id (Update user, role, status & reset password/PIN)
router.put('/users/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const {
      role,
      display_name,
      fullName,
      status,
      isActive,
      new_password,
      new_pin,
      force_password_change,
    } = req.body || {};

    if (role && !ALLOWED_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
    }
    if (status && !ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status specified', code: 'INVALID_STATUS' });
    }
    if (
      new_password !== undefined &&
      new_password !== null &&
      new_password !== '' &&
      String(new_password).length < 8
    ) {
      return res.status(400).json({
        error:
          'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل (Password must be at least 8 characters)',
        code: 'PASSWORD_TOO_SHORT',
      });
    }
    if (new_pin !== undefined && new_pin !== null && new_pin !== '') {
      const pinCheck = validateNewPin(String(new_pin));
      if (!pinCheck.ok) {
        return res.status(400).json({
          error: 'الرمز السري يجب أن يتكون من 6 إلى 12 رقماً غير متكررة أو متسلسلة',
          code: pinCheck.code,
        });
      }
    }

    const user = db
      .prepare(
        `SELECT u.*, r.name AS role_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = ?`
      )
      .get(id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const normalizedNextActive =
      status !== undefined
        ? status === 'active'
          ? 1
          : 0
        : isActive !== undefined
          ? isActive
            ? 1
            : 0
          : user.is_active;

    const isMainAdmin = user.username === 'admin' || Number(user.id) === 1;
    if (isMainAdmin && ((role && role !== 'admin') || normalizedNextActive !== 1)) {
      return res.status(400).json({ error: 'Cannot downgrade or disable the main admin account' });
    }

    const willBeInactiveOrNonAdmin = (role && role !== 'admin') || normalizedNextActive !== 1;

    if (user.role_name === 'admin' && willBeInactiveOrNonAdmin) {
      const remainingAdminsCount =
        db
          .prepare(
            `SELECT COUNT(*) AS count
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE r.name = 'admin' AND u.is_active = 1 AND u.id != ?`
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

    const updates = [];
    const params = [];
    let securityChanged = false;

    if (role && role !== user.role_name) {
      const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(role);
      if (!roleRow) {
        return res.status(400).json({ error: 'Invalid role specified', code: 'INVALID_ROLE' });
      }
      updates.push('role_id = ?');
      params.push(roleRow.id);
      securityChanged = true;
    }

    const nextName =
      (typeof fullName === 'string' && fullName.trim()) ||
      (typeof display_name === 'string' && display_name.trim()) ||
      null;
    if (nextName) {
      updates.push('full_name = ?');
      params.push(nextName);
    }

    if (status !== undefined || isActive !== undefined) {
      if (normalizedNextActive !== user.is_active) {
        securityChanged = true;
      }
      updates.push('is_active = ?');
      params.push(normalizedNextActive);
    }

    if (new_password) {
      updates.push('password_hash = ?');
      params.push(await argon2.hash(String(new_password)));
      updates.push('must_change_credentials = ?');
      params.push(force_password_change ? 1 : 0);
      securityChanged = true;
    }

    if (new_pin) {
      updates.push('pin_hash = ?');
      params.push(await argon2.hash(String(new_pin)));
      if (!new_password) {
        updates.push('must_change_credentials = ?');
        params.push(force_password_change ? 1 : 0);
      }
      securityChanged = true;
    }

    if (updates.length > 0) {
      if (securityChanged) {
        updates.push('token_version = token_version + 1');
      }
      updates.push("updated_at = datetime('now')");
      params.push(id);

      db.transaction(() => {
        db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
        if (securityChanged) {
          revokeUserSessions(db, Number(id));
        }
        logAudit(
          req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          'USER_UPDATED',
          'user',
          id,
          {
            role: role || undefined,
            status: status || undefined,
            resetPassword: !!new_password,
            resetPin: !!new_pin,
          },
          req.ip
        );

        // P1-5: role and status changes are permission events — sealed in the
        // same transaction, so a failed ledger write rejects the change too.
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'USER_UPDATED',
          entityType: 'user',
          entityId: id,
          ip: req.ip,
          details: {
            roleBefore: user.role_name,
            roleAfter: role || user.role_name,
            statusAfter: status || (normalizedNextActive === 1 ? 'active' : 'inactive'),
            resetPassword: !!new_password,
            resetPin: !!new_pin,
          },
        });
      })();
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
      .prepare(
        `SELECT u.id, u.username, u.is_active, r.name AS role_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = ?`
      )
      .get(id);

    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.username === 'admin' || Number(user.id) === 1) {
      return res.status(400).json({ error: 'Cannot delete the main admin account' });
    }

    if (user.role_name === 'admin') {
      const remainingAdminsCount =
        db
          .prepare(
            `SELECT COUNT(*) AS count
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE r.name = 'admin' AND u.is_active = 1 AND u.id != ?`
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

    const actorId = req.user?.id ?? req.user?.uid;
    if (Number(id) === Number(actorId)) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    try {
      db.transaction(() => {
        revokeUserSessions(db, Number(id));
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        db.prepare('DELETE FROM users WHERE id = ?').run(id);
        logAudit(
          req.user?.username || req.user?.fullName || String(actorId ?? 'system'),
          'USER_DELETED',
          'user',
          id,
          { username: user.username },
          req.ip
        );

        // P1-5: deleting an account is a permission event — sealed atomically.
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(actorId ?? 'system'),
          action: 'USER_DELETED',
          entityType: 'user',
          entityId: id,
          ip: req.ip,
          details: { username: user.username, role: user.role_name },
        });
      })();
    } catch (fkErr) {
      if (
        fkErr &&
        typeof fkErr.code === 'string' &&
        fkErr.code.includes('SQLITE_CONSTRAINT_FOREIGNKEY')
      ) {
        return res.status(409).json({
          error: 'لا يمكن حذف مستخدم مرتبط بسجلات مالية أو ورديات؛ يمكنك تعطيله بدلاً من الحذف',
          code: 'USER_HAS_HISTORY',
        });
      }
      throw fkErr;
    }

    res.json({ success: true });
  } catch (e) {
    console.error('[users] DELETE error:', e);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
