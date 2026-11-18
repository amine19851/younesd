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
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    // Ensure admin user has must_change_credentials = 1 (simulating legacy lock)
    db.prepare(
      `INSERT INTO users
       (id, full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
       VALUES (1, 'Admin', 'admin', '!bcrypt-only!', ?, 3, 1, datetime('now'), 1)`
    ).run(hash);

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
