import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'child_process';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import os from 'os';

const serverDir = path.resolve(__dirname, '..');

describe('Wave W1-A — Server Auth, Throttle & Error Handling Hardening', () => {
  let tempRoot;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-w1a-test-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup race
    }
  });

  it('W1-A1: production first boot without ADMIN_INITIAL_PASSWORD never logs admin123 and leaves password_hash NULL', () => {
    const dbDir = path.join(tempRoot, 'prod-boot-db');
    fs.mkdirSync(dbDir, { recursive: true });

    const script = `
      const { db } = require(${JSON.stringify(path.join(serverDir, 'db.js'))});
      const admin = db.prepare("SELECT username, password_hash, must_change_credentials FROM users WHERE username = 'admin'").get();
      console.log('ADMIN_ROW_JSON:' + JSON.stringify(admin));
      db.close();
    `;
    const env = { ...process.env, NODE_ENV: 'production', DATABASE_DIR: dbDir };
    delete env.VITEST;
    delete env.ADMIN_INITIAL_PASSWORD;

    const run = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain('admin123');
    expect(run.stderr).not.toContain('admin123');

    const rowLine = run.stdout.split(/\r?\n/).find(line => line.startsWith('ADMIN_ROW_JSON:'));
    expect(rowLine).toBeTruthy();
    const adminRow = JSON.parse(rowLine.slice('ADMIN_ROW_JSON:'.length));
    expect(adminRow.username).toBe('admin');
    expect(adminRow.password_hash).toBeNull();
    expect(adminRow.must_change_credentials).toBe(1);
  });

  it('W1-A2: legacy /api/auth/login issues 12h JWT (not 30d)', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'superpos_w1a_test_secret_at_least_24_chars';
    const { app, db } = require('../index.js');

    db.prepare('DELETE FROM login_attempts').run();
    const pwHash = bcrypt.hashSync('StrongPassW1A!2026', 10);
    const uname = `w1a_jwt_user_${Date.now()}`;
    db.prepare(
      `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
       VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'), 0)`
    ).run('W1A Tester', uname, pwHash);

    const server = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: uname, password: 'StrongPassW1A!2026' }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.token).toBeTruthy();
      const decoded = jwt.decode(data.token);
      expect(decoded.exp - decoded.iat).toBe(12 * 3600);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('W1-A3: 10 failed attempts from 10 distinct IPs lock the account globally via user:<id>, and clearAttempts lifts it', () => {
    const migrationSql = fs.readFileSync(
      path.join(serverDir, 'migrations', '0030_login_throttle.sql'),
      'utf8'
    );
    const memDb = new Database(':memory:');
    memDb.exec(migrationSql);
    try {
      const {
        checkLoginRateLimit,
        recordFailedAttempt,
        clearAttempts,
      } = require('../services/loginThrottle');

      const now = 2000000;
      const targetUserId = 42;
      for (let i = 1; i <= 9; i += 1) {
        recordFailedAttempt(memDb, targetUserId, `10.0.1.${i}`, now);
        expect(checkLoginRateLimit(memDb, targetUserId, `10.0.1.${i + 50}`, now).allowed).toBe(
          true
        );
      }

      // 10th failure from a 10th distinct IP must lock targetUserId across ALL IPs
      recordFailedAttempt(memDb, targetUserId, '10.0.1.10', now);
      const locked = checkLoginRateLimit(memDb, targetUserId, '10.0.99.99', now);
      expect(locked.allowed).toBe(false);
      expect(locked.retryAfterMs).toBe(900000);

      // Other users on fresh IPs are unaffected
      expect(checkLoginRateLimit(memDb, 43, '10.0.99.99', now).allowed).toBe(true);

      // Successful login / clearAttempts clears both per-IP user key and global user key
      clearAttempts(memDb, targetUserId, '10.0.1.10');
      expect(checkLoginRateLimit(memDb, targetUserId, '10.0.99.99', now).allowed).toBe(true);
    } finally {
      memDb.close();
    }
  });

  it('W1-A4: central error handler returns AppError status + code and invalid JSON returns 400 with INVALID_JSON code', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'superpos_w1a_test_secret_at_least_24_chars';
    const AppError = require('../errors/AppError');
    const { app, centralErrorHandler } = require('../index.js');

    expect(typeof centralErrorHandler).toBe('function');

    // Direct test of centralErrorHandler with AppError
    const captured = { status: null, body: null };
    const fakeRes = {
      headersSent: false,
      status(code) {
        captured.status = code;
        return this;
      },
      json(payload) {
        captured.body = payload;
        return this;
      },
    };
    const fakeReq = { method: 'POST', originalUrl: '/api/test', body: {} };
    centralErrorHandler(
      new AppError('Conflict detected', 409, 'TEST_CONFLICT', 'amount', { limitCents: 200000 }),
      fakeReq,
      fakeRes,
      () => {}
    );
    expect(captured.status).toBe(409);
    expect(captured.body).toEqual({
      success: false,
      code: 'TEST_CONFLICT',
      error: 'Conflict detected',
      field: 'amount',
      limitCents: 200000,
    });

    // Live HTTP test for invalid JSON body returning 400 + stable code
    const server = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.code).toBe('INVALID_JSON');
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});
