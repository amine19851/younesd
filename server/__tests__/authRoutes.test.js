import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-auth-test-'));
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.E2E_TEST = '1';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server and db
const serverModule = (await import('../index.js')).default;
const { app, db } = serverModule;

describe('Auth Routes (Login)', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    // Close the HTTP server
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    // Clean up temporary DB directory
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    // Clear existing users to ensure isolation
    db.prepare('DELETE FROM app_users').run();

    // Insert one active test user
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    const insert = db.prepare(`
      INSERT INTO app_users 
      (username, password_hash, role, display_name, status, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insert.run('auth_test_user', hash, 'cashier', 'Auth Test User', 'active', 0);
    insert.run('admin', hash, 'admin', 'Admin', 'active', 0);
  });

  it('Missing credentials returns 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('username and password required');
  });

  it('Wrong password returns 401', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'auth_test_user',
        password: 'wrong-password',
      }),
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('invalid credentials');
    expect(body.token).toBeUndefined();
  });

  it('Successful login returns token and does not leak password fields', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'auth_test_user',
        password: 'CorrectHorseBattery123!',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();

    // Validate shape
    expect(typeof body.token).toBe('string');
    expect(body.token.length).toBeGreaterThan(0);
    expect(body.username).toBe('auth_test_user');
    expect(body.role).toBe('cashier');
    expect(body.displayName).toBe('Auth Test User');

    // Check mustChangePassword
    // Depending on DB/Route implementation it might be 0, false, or !!0
    // authRoutes.js returns !!user.must_change_password, so it is a boolean
    expect(body.mustChangePassword).toBe(false);

    // Validate password hasn't leaked
    expect(body.password).toBeUndefined();
    expect(body.password_hash).toBeUndefined();
  });

  describe('Password Recovery', () => {
    let adminToken = '';
    let recoveryKey = '';

    beforeAll(async () => {
      // Login as admin to get token
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          password: 'CorrectHorseBattery123!',
        }),
      });
      const body = await res.json();
      adminToken = body.token;
    });

    it('Admin can generate a recovery key', async () => {
      const res = await fetch(`${baseUrl}/api/auth/recovery-key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'x-test-role': 'admin',
        },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.recoveryKey).toMatch(/^REC-/);
      recoveryKey = body.recoveryKey;
    });

    it('Non-admin cannot generate a recovery key', async () => {
      // Login as cashier
      const resLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'auth_test_user',
          password: 'CorrectHorseBattery123!',
        }),
      });
      const token = (await resLogin.json()).token;

      const res = await fetch(`${baseUrl}/api/auth/recovery-key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-test-role': 'cashier',
        },
      });

      expect(res.status).toBe(403);
    });

    it('Can recover password using the valid recovery key', async () => {
      const res = await fetch(`${baseUrl}/api/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recoveryKey: recoveryKey,
          newPassword: 'NewAdminPassword123!',
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      // Verify login with new password works
      const resLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          password: 'NewAdminPassword123!',
        }),
      });
      expect(resLogin.status).toBe(200);
    });

    it('Recovery key is single-use and revoked immediately', async () => {
      // Trying to use it again should fail
      const res = await fetch(`${baseUrl}/api/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recoveryKey: recoveryKey,
          newPassword: 'AnotherPassword123!',
        }),
      });

      expect(res.status).toBe(400); // 400 because no key is configured anymore
    });
  });
});
