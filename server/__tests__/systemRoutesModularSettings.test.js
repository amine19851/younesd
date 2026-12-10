import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-sys-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server and db
import serverModule from '../index.js';
const { app, db } = serverModule;

const expectedAppVersion = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')
).version;

describe('Modular Settings API', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users WHERE id != 1').run();
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
      VALUES ('Admin User', ?, '!bcrypt-only!', ?, 3, 1, datetime('now'), 0)
    `
    ).run('admin2', hash);

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin2', password: 'CorrectHorseBattery123!' }),
    });
    const data = await res.json();
    token = data.token;
  });

  afterAll(async () => {
    testServer.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    db.prepare('DELETE FROM settings').run();
  });

  it('GET /api/settings/:domain returns null if not found', async () => {
    const res = await fetch(`${baseUrl}/api/settings/test.domain`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toBe(null);
  });

  it('POST /api/settings/:domain saves JSON and GET retrieves it', async () => {
    const postRes = await fetch(`${baseUrl}/api/settings/test.domain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data: { foo: 'bar' } }),
    });
    const postBody = await postRes.json();
    expect(postBody.success).toBe(true);

    const getRes = await fetch(`${baseUrl}/api/settings/test.domain`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const getBody = await getRes.json();
    expect(getBody.success).toBe(true);
    expect(getBody.data.schemaVersion).toBe(1);
    expect(getBody.data.data).toEqual({ foo: 'bar' });
  });

  it('GET /api/settings/:domain handles raw string gracefully', async () => {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      'raw.domain',
      'some raw string'
    );
    const getRes = await fetch(`${baseUrl}/api/settings/raw.domain`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const getBody = await getRes.json();
    expect(getBody.success).toBe(true);
    expect(getBody.data).toBe('some raw string');
  });

  it('GET /api/health returns semantic app version matching package.json', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.version).toBe(expectedAppVersion);
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('GET /api/system/pre-update-check returns version, schemaVersion, shift & integrity readiness', async () => {
    const res = await fetch(`${baseUrl}/api/system/pre-update-check`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.appVersion).toBe(expectedAppVersion);
    expect(body.schemaVersion).toBeGreaterThanOrEqual(37);
    expect(body.appliedMigrationsCount).toBeGreaterThanOrEqual(37);
    expect(body.checks.integrityOk).toBe(true);
    expect(typeof body.checks.openShiftsCount).toBe('number');
    expect(typeof body.serverReadyForUpdate).toBe('boolean');
  });
});
