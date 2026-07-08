const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'database.sqlite'));
const nextPassword = process.env.ADMIN_RESET_PASSWORD;

if (!nextPassword || nextPassword.length < 12) {
  throw new Error(
    'ADMIN_RESET_PASSWORD must be set to a strong temporary password with at least 12 characters.'
  );
}

const hash = bcrypt.hashSync(nextPassword, 10);
db.prepare(
  'UPDATE app_users SET password_hash = ?, must_change_password = 1 WHERE username = ?'
).run(hash, 'admin');

console.log('Admin password reset from ADMIN_RESET_PASSWORD.');
console.log('Admin must change password on next login.');
