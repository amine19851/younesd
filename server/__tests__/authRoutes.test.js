import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';

import { createTestApp } from '../testUtils/createTestApp.js';

describe('Auth Routes (Login)', () => {
  let app, db, cleanup;
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;
    cleanup = testApp.cleanup;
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
    if (cleanup) cleanup();
    await new Promise(resolve => {
      if (typeof testServer !== 'undefined' && testServer) testServer.close(() => resolve());
      else resolve();
    });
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
});
