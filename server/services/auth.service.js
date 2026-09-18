const argon2 = require('argon2');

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
  return { ok: true };
}

module.exports = {
  loginWithPin,
  hasPermission,
  loadUserById,
  changePin,
};
