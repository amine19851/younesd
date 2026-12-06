import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const express = require('express');
const request = require('supertest');

// Set env vars BEFORE requiring any application code (same pattern as
// server/__tests__/tokenVersionAuth.test.js)
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-secrets-test-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'secrets-test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

const { authMiddleware } = require('../middleware/auth');
const systemRoutes = require('../routes/systemRoutes');
const { isSecretSettingKey, SECRET_SETTING_KEYS } = require('../services/settingsSecrets');

const FAKE_SECRET = 'FAKE-SECRET-123';
const FAKE_RECOVERY_HASH = 'FAKE-BCRYPT-HASH-456';

describe('Settings secret keys (F-01)', () => {
  let db;
  let app;

  const tokenFor = (uid, username, role) =>
    jwt.sign({ uid, username, role, tokenVersion: 1 }, process.env.JWT_SECRET, {
      expiresIn: '1d',
    });

  let adminToken;
  let managerToken;

  beforeAll(() => {
    const dbModule = require('../db');
    db = dbModule.db;

    // Two users with the real DB rows so authMiddleware resolves them.
    const adminHash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
      VALUES ('Admin Secrets', 'admin_secrets', '!bcrypt-only!', ?, 3, 1, datetime('now'), 0, 1)
    `
    ).run(adminHash);
    const managerHash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
      VALUES ('Manager Secrets', 'manager_secrets', '!bcrypt-only!', ?, 2, 1, datetime('now'), 0, 1)
    `
    ).run(managerHash);

    const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin_secrets'").get().id;
    const managerId = db
      .prepare("SELECT id FROM users WHERE username = 'manager_secrets'")
      .get().id;
    adminToken = tokenFor(adminId, 'admin_secrets', 'admin');
    managerToken = tokenFor(managerId, 'manager_secrets', 'manager');

    app = express();
    app.use(express.json());
    app.use('/api', (req, res, next) => {
      if (req.headers.authorization) {
        authMiddleware(req, res, next);
      } else {
        next();
      }
    });
    app.use('/api', systemRoutes.router);
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM settings').run();
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('geminiApiKey', FAKE_SECRET);
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      'admin_recovery_key',
      FAKE_RECOVERY_HASH
    );
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      'test.domain',
      JSON.stringify({ schemaVersion: 1, data: 'Corner Shop' })
    );
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('storeName', 'Corner Shop');
  });

  describe('isSecretSettingKey', () => {
    it('true for the explicitly listed keys', () => {
      expect(isSecretSettingKey('geminiApiKey')).toBe(true);
      expect(isSecretSettingKey('gemini_api_key')).toBe(true);
      expect(isSecretSettingKey('api_key')).toBe(true);
      expect(isSecretSettingKey('apiKey')).toBe(true);
      expect(isSecretSettingKey('openai_api_key')).toBe(true);
      expect(isSecretSettingKey('admin_recovery_key')).toBe(true);
    });

    it('true for pattern matches (secret/token/password/api key/recovery)', () => {
      expect(isSecretSettingKey('some_secret_value')).toBe(true);
      expect(isSecretSettingKey('sessionToken')).toBe(true);
      expect(isSecretSettingKey('dbPassword')).toBe(true);
      expect(isSecretSettingKey('my-api-key')).toBe(true);
      expect(isSecretSettingKey('admin_RECOVERY_key')).toBe(true);
    });

    it('false for non-secret keys and non-strings', () => {
      expect(isSecretSettingKey('storeName')).toBe(false);
      expect(isSecretSettingKey('taxPercent')).toBe(false);
      expect(isSecretSettingKey('test.domain')).toBe(false);
      expect(isSecretSettingKey('')).toBe(false);
      expect(isSecretSettingKey(undefined)).toBe(false);
      expect(isSecretSettingKey(null)).toBe(false);
      expect(isSecretSettingKey(42)).toBe(false);
    });

    it('exports SECRET_SETTING_KEYS including admin_recovery_key', () => {
      expect(SECRET_SETTING_KEYS.has('admin_recovery_key')).toBe(true);
      expect(SECRET_SETTING_KEYS.has('offsiteEncryptionPassword')).toBe(true);
      expect(SECRET_SETTING_KEYS.has('cloudBackupAccessKey')).toBe(true);
      expect(SECRET_SETTING_KEYS.has('cloudBackupSecretKey')).toBe(true);
      expect(SECRET_SETTING_KEYS.size).toBe(9);
    });
  });

  describe('GET /api/settings/:domain', () => {
    it('manager cannot read geminiApiKey', async () => {
      const res = await request(app)
        .get('/api/settings/geminiApiKey')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, error: 'Unknown settings domain' });
      expect(JSON.stringify(res.body)).not.toContain(FAKE_SECRET);
    });

    it('manager cannot read admin_recovery_key', async () => {
      const res = await request(app)
        .get('/api/settings/admin_recovery_key')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(FAKE_RECOVERY_HASH);
    });

    it('admin cannot read admin_recovery_key either', async () => {
      const res = await request(app)
        .get('/api/settings/admin_recovery_key')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(FAKE_RECOVERY_HASH);
    });

    it('manager still gets a non-secret domain value', async () => {
      const res = await request(app)
        .get('/api/settings/test.domain')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual({ schemaVersion: 1, data: 'Corner Shop' });
    });
  });

  describe('GET /api/settings', () => {
    it('manager response hides admin_recovery_key and reports only its presence', async () => {
      const res = await request(app)
        .get('/api/settings')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(res.status).toBe(200);
      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain(FAKE_RECOVERY_HASH);
      expect(raw).not.toContain(FAKE_SECRET);
      expect(res.body.settings.admin_recovery_key).toBeUndefined();
      expect(res.body.settings._secrets.admin_recovery_key_set).toBe(true);
      expect(res.body.settings.storeName).toBe('Corner Shop');
    });

    it('admin response hides admin_recovery_key and reports only its presence', async () => {
      const res = await request(app)
        .get('/api/settings')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain(FAKE_RECOVERY_HASH);
      expect(raw).not.toContain(FAKE_SECRET);
      expect(res.body.settings.admin_recovery_key).toBeUndefined();
      expect(res.body.settings._secrets.admin_recovery_key_set).toBe(true);
    });
  });

  describe('POST /api/settings', () => {
    const valueOf = key => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;

    it('admin writes a normal setting', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ storeName: 'New Name' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(valueOf('storeName')).toBe('New Name');
    });

    it('admin blank secret does not wipe the stored value', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ geminiApiKey: '' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(valueOf('geminiApiKey')).toBe(FAKE_SECRET);
    });

    it('admin blank admin_recovery_key does not wipe the stored hash', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ admin_recovery_key: '' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(valueOf('admin_recovery_key')).toBe(FAKE_RECOVERY_HASH);
    });

    it('admin writes a new non-blank secret', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ geminiApiKey: 'FAKE-NEW-456' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(valueOf('geminiApiKey')).toBe('FAKE-NEW-456');
    });

    it('manager is rejected and nothing changes', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ storeName: 'X' });
      expect(res.status).toBe(403);
      expect(valueOf('storeName')).toBe('Corner Shop');
    });
  });
});
