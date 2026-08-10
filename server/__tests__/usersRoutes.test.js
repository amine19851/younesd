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
    db.prepare('DELETE FROM app_users WHERE username != ?').run('admin');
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
    const user = db.prepare('SELECT * FROM app_users WHERE username = ?').get('testcashier');
    expect(user).toBeDefined();
    expect(user.role).toBe('cashier');
    expect(user.must_change_password).toBe(1);
  });

  it('POST /api/users should reject duplicate username', async () => {
    db.prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)').run(
      'duplicate',
      'hash',
      'cashier'
    );

    const res = await request(app).post('/api/users').send({
      username: 'duplicate',
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Username already exists');
  });

  it('PUT /api/users/:id should update user properties', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('editme', 'hash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      role: 'manager',
      status: 'inactive',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
    expect(user.role).toBe('manager');
    expect(user.status).toBe('inactive');
  });

  it('PUT /api/users/:id should reset password', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('resetme', 'oldhash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      new_password: 'newpassword123',
      force_password_change: true,
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
    expect(user.password_hash).not.toBe('oldhash');
    expect(user.must_change_password).toBe(1);
  });

  it('DELETE /api/users/:id should delete a user', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('deleteme', 'hash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).delete(`/api/users/${newId}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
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
        .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
        .run('testforce', 'hash', 'cashier');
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
        password: '123',
      });

      // Temporary inject UID 999 for test logic matching
      db.prepare('UPDATE app_users SET id = 999 WHERE id = ?').run(setup.body.id);

      const res = await request(app).delete('/api/users/999');
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Cannot delete your own account');

      db.prepare('DELETE FROM app_users WHERE id = 999').run();
    });
  });
});
