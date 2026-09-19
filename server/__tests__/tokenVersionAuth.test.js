import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../migrate');

// Set env vars BEFORE requiring any application code
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-token-test-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'token-test';
process.env.E2E_TEST = '1';
process.env.ADMIN_INITIAL_PASSWORD = 'password123';

const { authMiddleware } = require('../middleware/auth');
const authRoutes = require('../routes/authRoutes');
const usersRoutes = require('../routes/usersRoutes');

// Note: JWT_SECRET comes from '../config/env'. We might need to ensure it exists or mock it.
// The tests run with vitest, so environment variables are available.
const { JWT_SECRET } = require('../config/env');
const bcrypt = require('bcryptjs');
const express = require('express');
const request = require('supertest');

describe('Token Version Auth Behavior', () => {
  let db;
  let app;

  beforeAll(() => {
    // Now require db.js, which creates the sqlite file, runs migrations, and seeds admin.
    const dbModule = require('../db');
    db = dbModule.db;

    // Setup Express App
    app = express();
    app.use(express.json());
    app.use('/api', (req, res, next) => {
      if (req.headers.authorization) {
        authMiddleware(req, res, next);
      } else {
        next();
      }
    });
    app.use('/api', authRoutes);
    app.use('/api', usersRoutes);
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('1. New database receives token_version INTEGER NOT NULL DEFAULT 1.', () => {
    const cols = db.pragma('table_info(app_users)');
    const tv = cols.find(c => c.name === 'token_version');
    expect(tv).toBeDefined();
    expect(tv.type).toBe('INTEGER');
    expect(tv.notnull).toBe(1);
    expect(tv.dflt_value).toBe('1');
  });

  it('2. Existing app_users rows receive default 1.', () => {
    const user = db.prepare("SELECT * FROM app_users WHERE username = 'admin'").get();
    expect(user.token_version).toBe(1);
  });

  it('3. Running the migrator again does not reapply 0008.', () => {
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    runMigrations(db, { migrationsDir });
    const count = db
      .prepare('SELECT COUNT(*) as c FROM _migrations WHERE name = ?')
      .get('0008_user_token_version.sql').c;
    expect(count).toBe(1);
  });

  let validToken;

  it('4. Login JWT contains tokenVersion matching DB token_version.', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'password123' }); // default password from seed
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    validToken = res.body.token;

    const decoded = jwt.decode(validToken);
    expect(decoded.tokenVersion).toBe(1);
  });

  const mockRes = () => {
    const res = {};
    res.status = code => {
      res.statusCode = code;
      return res;
    };
    res.json = data => {
      res.data = data;
      return res;
    };
    return res;
  };

  it('5. Matching tokenVersion and active user succeeds.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();
    let nextCalled = false;
    authMiddleware(req, res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(req.user.uid).toBeDefined();
  });

  it('6. Legacy token without tokenVersion returns 401.', () => {
    const legacyToken = jwt.sign({ uid: 1, username: 'admin', role: 'admin' }, JWT_SECRET, {
      expiresIn: '1d',
    });
    const req = { headers: { authorization: `Bearer ${legacyToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('7. Stale tokenVersion returns 401.', () => {
    const staleToken = jwt.sign(
      { uid: 1, username: 'admin', role: 'admin', tokenVersion: 0 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = { headers: { authorization: `Bearer ${staleToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('8. Missing user returns 401.', () => {
    const missingUserToken = jwt.sign(
      { uid: 9999, username: 'ghost', role: 'admin', tokenVersion: 1 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = {
      headers: { authorization: `Bearer ${missingUserToken}` },
      path: '/api/protected',
    };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('9. Inactive user returns 401.', () => {
    db.prepare(
      "INSERT INTO app_users (username, password_hash, role, status, token_version) VALUES ('inactive', 'hash', 'cashier', 'inactive', 1)"
    ).run();
    const id = db.prepare("SELECT id FROM app_users WHERE username = 'inactive'").get().id;
    const inactiveToken = jwt.sign(
      { uid: id, username: 'inactive', role: 'cashier', tokenVersion: 1 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = { headers: { authorization: `Bearer ${inactiveToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('10. Unexpected DB failure returns service-unavailable behavior, not 401.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();

    // Break DB intentionally
    const oldPrepare = db.prepare;
    db.prepare = () => {
      throw new Error('DB Down');
    };

    try {
      authMiddleware(req, res, () => {});
      expect(res.statusCode).toBe(503);
    } finally {
      // Restore DB
      db.prepare = oldPrepare;
    }
  });

  it('11. Password change increments version exactly once.', async () => {
    const oldVersion = db
      .prepare('SELECT token_version FROM app_users WHERE id = 1')
      .get().token_version;
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ currentPassword: 'password123', newPassword: 'newpassword123' });
    expect(res.status).toBe(200);

    const newVersion = db
      .prepare('SELECT token_version FROM app_users WHERE id = 1')
      .get().token_version;
    expect(newVersion).toBe(oldVersion + 1);
  });

  it('12. Old token is rejected after password change.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('13. Password recovery increments version exactly once.', async () => {
    const oldVersion = db
      .prepare("SELECT token_version FROM app_users WHERE username = 'admin'")
      .get().token_version;

    // Insert recovery key
    const rawKey = 'REC-TESTKEY';
    const keyHash = bcrypt.hashSync(rawKey, 10);
    db.prepare("INSERT INTO settings (key, value) VALUES ('admin_recovery_key', ?)").run(keyHash);

    const res = await request(app)
      .post('/api/auth/recover')
      .send({ recoveryKey: rawKey, newPassword: 'recoveredpassword123' });
    expect(res.status).toBe(200);

    const newVersion = db
      .prepare("SELECT token_version FROM app_users WHERE username = 'admin'")
      .get().token_version;
    expect(newVersion).toBe(oldVersion + 1);
  });

  let adminToken2;

  beforeAll(async () => {
    // Generate a new token for admin to use in subsequent tests
    adminToken2 = jwt.sign(
      { uid: 1, username: 'admin', role: 'admin', tokenVersion: 3 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
  });

  it('14. Admin password change increments version.', async () => {
    db.prepare(
      "INSERT INTO app_users (username, password_hash, role) VALUES ('target', 'hash', 'cashier')"
    ).run();
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;

    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ new_password: 'adminchangedit' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('15. Admin role change increments version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ role: 'manager' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('16. Admin status change increments version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ status: 'inactive' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('17. Unrelated profile update does not increment version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ display_name: 'Target User Updated' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV); // No increment!
  });
});
