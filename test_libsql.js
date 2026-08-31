import Database from 'libsql';
const db = new Database(process.env.TURSO_DATABASE_URL, { authToken: process.env.TURSO_AUTH_TOKEN });
const row = db.prepare('SELECT 1 AS ok').get();
console.log(row);
