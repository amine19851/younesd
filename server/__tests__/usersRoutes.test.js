const request = require('supertest');
const express = require('express');
const usersRoutes = require('../routes/usersRoutes');
const { authMiddleware } = require('../middleware/auth');
const { db } = require('../db');

const app = express();
app.use(express.json());
app.use(authMiddleware);
app.use('/api', usersRoutes);

describe('Users API (usersRoutes)', () => {
  beforeEach(() => {
    // Clear non-admin users before each test
    db.prepare('DELETE FROM sessions WHERE user_id != 1').run();
    db.prepare('DELETE FROM users WHERE (username IS NULL OR username != ?) AND id != 1').run(
      'admin'
    );
  });

  it('GET /api/users should return a list of users', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    // Should contain at least the admin user
    expect(res.body.some(u => u.username === 'admin')).toBe(true);
  });

  it('POST /api/users should create a new user', async () => {
    const res = await request(app).post('/api/users').send({
      username: 'testcashier',
      password: 'password123',
      role: 'cashier',
      display_name: 'Test Cashier',
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.id).toBeDefined();

    // Verify in db
    const user = db
      .prepare(
        `SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = ?`
      )
      .get('testcashier');
    expect(user).toBeDefined();
    expect(user.role).toBe('cashier');
    expect(user.must_change_credentials).toBe(1);
  });

  it('POST /api/users should reject duplicate username', async () => {
    db.prepare(
      `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
       VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
    ).run('duplicate', 'duplicate', 'hash');

    const res = await request(app).post('/api/users').send({
      username: 'duplicate',
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Username already exists');
  });

  it('PUT /api/users/:id should update user properties', async () => {
    const info = db
      .prepare(
        `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
         VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
      )
      .run('editme', 'editme', 'hash');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      role: 'manager',
      status: 'inactive',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db
      .prepare(
        `SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`
      )
      .get(newId);
    expect(user.role).toBe('manager');
    expect(user.is_active).toBe(0);
  });

  it('PUT /api/users/:id should reset password', async () => {
    const info = db
      .prepare(
        `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
         VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
      )
      .run('resetme', 'resetme', 'oldhash');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      new_password: 'newpassword123',
      force_password_change: true,
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(newId);
    expect(user.password_hash).not.toBe('oldhash');
    expect(user.must_change_credentials).toBe(1);
  });

  it('DELETE /api/users/:id should delete a user', async () => {
    const info = db
      .prepare(
        `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
         VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
      )
      .run('deleteme', 'deleteme', 'hash');
    const newId = info.lastInsertRowid;

    const res = await request(app).delete(`/api/users/${newId}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(newId);
    expect(user).toBeUndefined();
  });

  describe('Edge Cases and Branches', () => {
    it('POST /api/users should return 400 if missing username or password', async () => {
      let res = await request(app).post('/api/users').send({ username: 'missingpw' });
      expect(res.status).toBe(400);

      res = await request(app).post('/api/users').send({ password: 'missinguser' });
      expect(res.status).toBe(400);
    });

    it('PUT /api/users/:id should return 404 if user not found', async () => {
      const res = await request(app).put('/api/users/999999').send({ role: 'manager' });
      expect(res.status).toBe(404);
    });

    it('PUT /api/users/:id should return 400 if downgrading main admin', async () => {
      // Find admin user id
      const resAdmin = await request(app).get('/api/users');
      const admin = resAdmin.body.find(u => u.username === 'admin');

      const res = await request(app)
        .put(`/api/users/${admin.id}`)
        .send({ role: 'cashier', status: 'inactive' });
      expect(res.status).toBe(400);
    });

    it('PUT /api/users/:id should update password without forcing change', async () => {
      const info = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
           VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
        )
        .run('testforce', 'testforce', 'hash');
      const newId = info.lastInsertRowid;

      const res = await request(app).put(`/api/users/${newId}`).send({
        new_password: 'another_password',
        force_password_change: false,
      });
      expect(res.status).toBe(200);
    });

    it('DELETE /api/users/:id should return 404 if user not found', async () => {
      const res = await request(app).delete('/api/users/999999');
      expect(res.status).toBe(404);
    });

    it('DELETE /api/users/:id should return 400 if deleting main admin', async () => {
      const resAdmin = await request(app).get('/api/users');
      const admin = resAdmin.body.find(u => u.username === 'admin');

      const res = await request(app).delete(`/api/users/${admin.id}`);
      expect(res.status).toBe(400);
    });

    it('DELETE /api/users/:id should return 400 if deleting self', async () => {
      // In auth test middleware, uid = 999
      const setup = await request(app).post('/api/users').send({
        username: 'selfuser',
        password: 'selfuser-pass-123',
      });

      // Temporary inject UID 999 for test logic matching
      db.prepare('UPDATE users SET id = 999 WHERE id = ?').run(setup.body.id);

      const res = await request(app).delete('/api/users/999');
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Cannot delete your own account');

      db.prepare('DELETE FROM users WHERE id = 999').run();
    });

    it('[F-13] POST /api/users and PUT /api/users/:id reject passwords shorter than 8 characters', async () => {
      const shortCreate = await request(app).post('/api/users').send({
        username: 'shortpw_u',
        password: '123',
      });
      expect(shortCreate.status).toBe(400);
      expect(shortCreate.body.code).toBe('PASSWORD_TOO_SHORT');

      const validCreate = await request(app).post('/api/users').send({
        username: 'validpw_u',
        password: 'validPassword123',
      });
      expect(validCreate.status).toBe(200);

      const shortUpdate = await request(app)
        .put(`/api/users/${validCreate.body.id}`)
        .send({ new_password: 'short' });
      expect(shortUpdate.status).toBe(400);
      expect(shortUpdate.body.code).toBe('PASSWORD_TOO_SHORT');
    });
  });
});
