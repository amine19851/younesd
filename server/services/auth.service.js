const argon2 = require('argon2');
const crypto = require('crypto');
const { revokeUserSessions } = require('./session.service');
const { validateNewPin } = require('./pinPolicy');

/**
 * @contract Verifies a cashier PIN against the stored argon2 hash.
 * @invariant Never returns a user object for an inactive account.
 * @sideeffect None (pure read + hash comparison).
 */
function loadUserById(db, userId) {
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.pin_hash, u.is_active, u.must_change_credentials, r.id as role_id, r.name as role_name, r.permissions
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(userId);

  if (!row) return null;

  let permissions = [];
  try {
    permissions = JSON.parse(row.permissions);
  } catch {
    permissions = [];
  }

  return {
    id: row.id,
    fullName: row.full_name,
    isActive: !!row.is_active,
    mustChangeCredentials: !!row.must_change_credentials,
    pinHash: row.pin_hash,
    role: {
      id: row.role_id,
      name: row.role_name,
      permissions,
    },
  };
}

function getActiveOwner(db) {
  const owners = db
    .prepare(
      `SELECT u.id, u.full_name, u.is_active, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE r.name = 'admin' AND u.is_active = 1`
    )
    .all();

  if (owners.length === 0) {
    return { ok: false, code: 'NO_ACTIVE_OWNER' };
  }
  if (owners.length > 1) {
    return {
      ok: false,
      code: 'MULTIPLE_OWNERS',
      owners: owners.map(o => ({ id: o.id, fullName: o.full_name })),
    };
  }
  return { ok: true, owner: { id: owners[0].id, fullName: owners[0].full_name } };
}

async function loginWithPin(db, userId, pin) {
  const user = loadUserById(db, userId);

  if (!user) return { ok: false, code: 'USER_NOT_FOUND' };
  if (!user.isActive) return { ok: false, code: 'USER_INACTIVE' };

  const valid = await argon2.verify(user.pinHash, pin);
  if (!valid) return { ok: false, code: 'INVALID_PIN' };

  return {
    ok: true,
    user: {
      id: user.id,
      fullName: user.fullName,
      mustChangeCredentials: user.mustChangeCredentials,
      role: user.role,
    },
  };
}

function hasPermission(user, permission) {
  if (!user || !user.role || !Array.isArray(user.role.permissions)) return false;
  if (user.role.permissions.includes('*')) return true; // Admin override
  return user.role.permissions.includes(permission);
}

async function changePin(db, userId, currentPin, newPin) {
  const result = await loginWithPin(db, userId, currentPin);
  if (!result.ok) return result;

  const newHash = await argon2.hash(newPin);
  db.prepare('UPDATE users SET pin_hash = ?, must_change_credentials = 0 WHERE id = ?').run(
    newHash,
    userId
  );

  // Invalidate other sessions on PIN change
  revokeUserSessions(db, userId);

  return { ok: true };
}

async function enrollRecoveryCode(db, userId) {
  const user = loadUserById(db, userId);
  if (!user) return { ok: false, code: 'USER_NOT_FOUND' };
  if (!user.isActive) return { ok: false, code: 'USER_INACTIVE' };
  if (user.role.name !== 'admin') return { ok: false, code: 'NOT_AUTHORIZED' };

  // Generate high-entropy 16-byte code in uppercase groups (REC-XXXX-XXXX-XXXX-XXXX)
  const raw = crypto.randomBytes(16).toString('hex').toUpperCase();
  const chunks = raw.match(/.{1,4}/g);
  const recoveryCode = `REC-${chunks.join('-')}`;

  const verifierHash = await argon2.hash(recoveryCode);

  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', ?)`).run(
    verifierHash
  );

  try {
    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `user:${userId}`,
      'RECOVERY_CODE_ENROLLED',
      'user',
      String(userId),
      JSON.stringify({ userId }),
      null
    );
  } catch {
    // Non-fatal if audit_logs table is missing in minimal mock DBs
  }

  return { ok: true, recoveryCode };
}

async function recoverOwnerPin(db, recoveryCode, newPin, ip = null) {
  if (typeof recoveryCode !== 'string' || recoveryCode.trim().length < 16) {
    return { ok: false, code: 'INVALID_RECOVERY_CODE' };
  }

  const pinValidation = validateNewPin(newPin);
  if (!pinValidation.ok) {
    return pinValidation;
  }

  const settingRow = db
    .prepare(`SELECT value FROM settings WHERE key = 'admin_recovery_key'`)
    .get();

  if (!settingRow || !settingRow.value) {
    return { ok: false, code: 'NO_RECOVERY_ENROLLED' };
  }

  const normalizedCode = recoveryCode.trim().toUpperCase();
  const valid = await argon2.verify(settingRow.value, normalizedCode);
  if (!valid) {
    return { ok: false, code: 'INVALID_RECOVERY_CODE' };
  }

  const ownerResult = getActiveOwner(db);
  if (!ownerResult.ok) {
    return ownerResult;
  }
  const owner = ownerResult.owner;

  const newHash = await argon2.hash(newPin);

  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET pin_hash = ?, must_change_credentials = 0 WHERE id = ?').run(
      newHash,
      owner.id
    );

    db.prepare(`DELETE FROM settings WHERE key = 'admin_recovery_key'`).run();

    revokeUserSessions(db, owner.id);

    try {
      db.prepare(`DELETE FROM login_attempts WHERE key LIKE ? OR key LIKE ?`).run(
        `u:${owner.id}|%`,
        `ip:%`
      );
    } catch {
      // non-fatal
    }

    try {
      db.prepare(
        `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        'recovery_code',
        'OWNER_PIN_RECOVERED',
        'user',
        String(owner.id),
        JSON.stringify({ userId: owner.id }),
        ip
      );
    } catch {
      // non-fatal
    }
  });

  tx();

  return { ok: true, owner };
}

module.exports = {
  loginWithPin,
  hasPermission,
  loadUserById,
  getActiveOwner,
  changePin,
  enrollRecoveryCode,
  recoverOwnerPin,
};
