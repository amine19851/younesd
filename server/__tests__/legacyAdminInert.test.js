import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-inert-test-'));
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';
delete process.env.VITEST; // Force real auth middleware

// 2. Import server and db
let app, db, testServer, port, baseUrl;

describe('Legacy Admin Inert', () => {
  let adminToken = '';

  beforeAll(async () => {
    const serverModule = (await import('../index.js')).default;
    app = serverModule.app;
    db = serverModule.db;

    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Clear existing users to ensure isolation
    db.prepare('DELETE FROM app_users').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    const insert = db.prepare(`
      INSERT INTO app_users 
      (username, password_hash, role, display_name, status, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    // Ensure admin user has must_change_password = 1 (simulating legacy lock)
    insert.run('admin', hash, 'admin', 'Admin', 'active', 1);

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
    console.log('LOGIN BODY', body);
    adminToken = body.token;
  });

  afterAll(async () => {
    if (testServer) {
      await new Promise(resolve => testServer.close(resolve));
    }
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('blocks access to protected endpoints with 403', async () => {
    const res = await fetch(`${baseUrl}/api/auth/backup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('MUST_CHANGE_CREDENTIALS');
  });

  it('blocks access to non-auth protected endpoints with 403', async () => {
    const res = await fetch(`${baseUrl}/api/products`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('MUST_CHANGE_CREDENTIALS');
  });
});
