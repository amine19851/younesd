import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-phase1-audit-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_phase1_test_secret_at_least_24';

import serverModule from '../index.js';
const { app, db } = serverModule;
const {
  getGenAI,
  getGeminiTemperature,
  getAlgiersDateString,
  enforceAndTrackAiUsage,
  safeParseAiJson,
  DAILY_AI_QUOTA_LIMIT,
} = require('../services/aiService');
const { verifyBackupFile } = require('../services/backupService');
const { uploadsDir } = require('../config/paths');

describe('Phase 1 Audit Enhancements (Security, Restore, AI Quota, Attachments, Hardware)', () => {
  let testServer;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (testServer) {
      await new Promise(resolve => testServer.close(resolve));
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM settings').run();
    db.prepare('DELETE FROM document_attachments').run();
    db.prepare('DELETE FROM audit_logs').run();
  });

  describe('Electron Security & Restore Path Alignment', () => {
    it('closes IPC sender fail-open vulnerability and targets database.sqlite', () => {
      const electronMain = fs.readFileSync(
        path.resolve(__dirname, '../../electron-main.cjs'),
        'utf8'
      );
      expect(electronMain).toContain(
        'if (!event || !event.senderFrame || !event.senderFrame.url) return false;'
      );
      expect(electronMain).toContain("path.join(dbDir, 'database.sqlite')");
      expect(electronMain).not.toContain("path.join(dbDir, 'superpos.db')");
      expect(electronMain).toContain("testDb.pragma('foreign_key_check')");
    });
  });

  describe('Backup Integrity & Foreign Key Check', () => {
    it('verifyBackupFile rejects databases with foreign key violations', () => {
      const corruptDir = fs.mkdtempSync(path.join(tempDir, 'fk-'));
      const corruptDbPath = path.join(corruptDir, 'bad-fk.db');
      const bdb = new Database(corruptDbPath);
      bdb.pragma('foreign_keys = OFF');
      bdb.exec('CREATE TABLE parents (id INTEGER PRIMARY KEY);');
      bdb.exec(
        'CREATE TABLE children (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parents(id));'
      );
      bdb.exec('INSERT INTO children (id, parent_id) VALUES (1, 999);');
      // Pad size slightly over 10KB threshold
      bdb.exec('CREATE TABLE pad (d TEXT);');
      const ins = bdb.prepare('INSERT INTO pad (d) VALUES (?)');
      const big = 'x'.repeat(2000);
      for (let i = 0; i < 6; i++) ins.run(big);
      bdb.close();

      expect(() => verifyBackupFile(corruptDbPath, null, 1024)).toThrow(/foreign_key_check/);
    });
  });

  describe('AI Service Quota & Safety Guarantees', () => {
    it('enforces daily 1500 request quota per Africa/Algiers date', () => {
      const todayAlgiers = getAlgiersDateString();
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageDate',
        todayAlgiers
      );
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageCount',
        String(DAILY_AI_QUOTA_LIMIT - 1)
      );

      const first = enforceAndTrackAiUsage();
      expect(first.count).toBe(DAILY_AI_QUOTA_LIMIT);

      expect(() => enforceAndTrackAiUsage()).toThrow(/1500/);
      try {
        enforceAndTrackAiUsage();
      } catch (err) {
        expect(err.status).toBe(429);
        expect(err.code).toBe('AI_QUOTA_EXCEEDED');
      }
    });

    it('refuses dummy-key fallback in getGenAI() when key is missing', () => {
      const prevEnv = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      try {
        expect(() => getGenAI()).toThrow();
        try {
          getGenAI();
        } catch (err) {
          expect(err.status).toBe(503);
          expect(err.code).toBe('AI_KEY_MISSING');
        }
      } finally {
        if (prevEnv !== undefined) process.env.GEMINI_API_KEY = prevEnv;
      }
    });

    it('clamps geminiTemperature into [0, 2] and safely parses JSON payloads', () => {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'geminiTemperature',
        '99'
      );
      expect(getGeminiTemperature()).toBe(2);

      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'geminiTemperature',
        '-5'
      );
      expect(getGeminiTemperature()).toBe(0);

      expect(safeParseAiJson('```json\n{"ok":true}\n```')).toEqual({ ok: true });
      expect(() => safeParseAiJson('{invalid json')).toThrow();
    });
  });

  describe('OCR Attachments Endpoint & XSS/Path Traversal Guards', () => {
    it('serves valid image inline with nosniff and forces attachment for SVG', async () => {
      const attDir = path.join(uploadsDir, 'attachments');
      fs.mkdirSync(attDir, { recursive: true });
      const jpgPath = path.join(attDir, 'sample-ok.jpg');
      const svgPath = path.join(attDir, 'xss-risk.svg');
      fs.writeFileSync(jpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

      db.prepare(
        `INSERT INTO document_attachments (id, entity_type, entity_id, file_path, file_hash, mime_type, file_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run('att-jpg-1', 'purchase', 'DOC-1', 'attachments/sample-ok.jpg', 'h1', 'image/jpeg', 4);

      db.prepare(
        `INSERT INTO document_attachments (id, entity_type, entity_id, file_path, file_hash, mime_type, file_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'att-svg-1',
        'purchase',
        'DOC-1',
        'attachments/xss-risk.svg',
        'h2',
        'image/svg+xml',
        45
      );

      db.prepare(
        `INSERT INTO document_attachments (id, entity_type, entity_id, file_path, file_hash, mime_type, file_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run('att-evil-1', 'purchase', 'DOC-1', '../outside-secret.txt', 'h3', 'text/plain', 10);

      const resJpg = await fetch(`${baseUrl}/api/ocr/attachments/att-jpg-1/file`, {
        headers: { 'X-Test-Role': 'admin' },
      });
      try {
        expect(resJpg.status).toBe(200);
        expect(resJpg.headers.get('x-content-type-options')).toBe('nosniff');
        expect(resJpg.headers.get('content-disposition')).toContain('inline;');

        const resSvg = await fetch(`${baseUrl}/api/ocr/attachments/att-svg-1/file`, {
          headers: { 'X-Test-Role': 'admin' },
        });
        expect(resSvg.status).toBe(200);
        expect(resSvg.headers.get('content-disposition')).toContain('attachment;');

        const resEvil = await fetch(`${baseUrl}/api/ocr/attachments/att-evil-1/file`, {
          headers: { 'X-Test-Role': 'admin' },
        });
        expect(resEvil.status).toBe(403);
      } finally {
        try {
          fs.rmSync(jpgPath, { force: true });
          fs.rmSync(svgPath, { force: true });
        } catch {
          /* ignore */
        }
      }
    });
  });

  describe('Hardware Print & Drawer Audit Guarantees', () => {
    it('rejects 0-byte print payload and does not write CASH_DRAWER_OPEN on failure', async () => {
      const resEmpty = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Test-Role': 'cashier',
        },
        body: JSON.stringify({ ip: '127.0.0.1', port: 9100, data: '   ', encoding: 'base64' }),
      });
      expect(resEmpty.status).toBe(400);

      const resFailDrawer = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Test-Role': 'cashier',
        },
        body: JSON.stringify({ ip: '127.0.0.1', port: 59998 }),
      });
      expect(resFailDrawer.status).toBe(502);

      const succeeded = db
        .prepare("SELECT * FROM audit_logs WHERE action = 'CASH_DRAWER_OPEN_SUCCEEDED'")
        .all();
      const failed = db
        .prepare("SELECT * FROM audit_logs WHERE action = 'CASH_DRAWER_OPEN_FAILED'")
        .all();
      expect(succeeded.length).toBe(0);
      expect(failed.length).toBe(1);
    });
  });

  describe('Settings API Env Secret Flag', () => {
    it('exposes geminiApiKey_env_set inside _secrets for admin only', async () => {
      const prevEnv = process.env.GEMINI_API_KEY;
      process.env.GEMINI_API_KEY = 'env-key-for-test';
      try {
        const resAdmin = await fetch(`${baseUrl}/api/settings`, {
          headers: { 'X-Test-Role': 'admin' },
        });
        const adminData = await resAdmin.json();
        expect(adminData.settings._secrets.geminiApiKey_env_set).toBe(true);

        const resCashier = await fetch(`${baseUrl}/api/settings`, {
          headers: { 'X-Test-Role': 'cashier' },
        });
        const cashierData = await resCashier.json();
        expect(cashierData.settings._secrets).toBeUndefined();
      } finally {
        if (prevEnv === undefined) delete process.env.GEMINI_API_KEY;
        else process.env.GEMINI_API_KEY = prevEnv;
      }
    });
  });
});
