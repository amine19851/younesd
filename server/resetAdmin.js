const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'database.sqlite'));
const hash = bcrypt.hashSync('admin123', 10);
db.prepare('UPDATE app_users SET password_hash = ? WHERE username = ?').run(hash, 'admin');
console.log('Admin password reset to: admin123');
