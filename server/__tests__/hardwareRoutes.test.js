import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import net from 'net';
import os from 'os';
import fs from 'fs';
import path from 'path';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-hardware-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Hardware Routes (ESC/POS & Drawer Kick)', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  let mockPrinterServer;
  let mockPrinterPort;
  let receivedChunks = [];

  beforeAll(async () => {
    // 1. Start SuperPOS Express server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // 2. Start mock TCP thermal printer on 127.0.0.1
    await new Promise(resolve => {
      mockPrinterServer = net.createServer(socket => {
        socket.on('data', chunk => {
          receivedChunks.push(chunk);
        });
      });
      mockPrinterServer.listen(0, '127.0.0.1', () => {
        mockPrinterPort = mockPrinterServer.address().port;
        resolve();
      });
    });

    // 3. Create test cashier/admin user & login to obtain JWT token
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users WHERE id != 1').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users
      (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
      VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'), 0)
    `
    ).run('Cashier User', 'cashier1', hash);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cashier1',
        password: 'CorrectHorseBattery123!',
      }),
    });
    const loginData = await loginRes.json();
    token = loginData.token;
  });

  afterAll(async () => {
    if (mockPrinterServer) {
      await new Promise(res => mockPrinterServer.close(res));
    }
    if (testServer) {
      await new Promise(res => testServer.close(res));
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignored */
    }
  });

  beforeEach(() => {
    receivedChunks = [];
  });

  describe('POST /api/hardware/print', () => {
    it('validates required fields (IP, data)', async () => {
      const res1 = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ip: '' }),
      });
      expect(res1.status).toBe(400);

      const res2 = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ip: '127.0.0.1', data: '' }),
      });
      expect(res2.status).toBe(400);
    });

    it('rejects invalid hostnames or injection attempts', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ip: 'invalid ip with spaces; rm -rf', data: 'dGVzdA==' }),
      });
      expect(res.status).toBe(400);
    });

    it('rejects unauthorized roles with 403', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'unauthorized_role',
        },
        body: JSON.stringify({ ip: '127.0.0.1', data: 'dGVzdA==' }),
      });
      expect(res.status).toBe(403);
    });

    it('successfully transmits ESC/POS buffer to mock network printer', async () => {
      const samplePayload = Buffer.from('TEST RECEIPT DATA').toString('base64');

      const res = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          port: mockPrinterPort,
          data: samplePayload,
          encoding: 'base64',
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);

      const fullReceived = Buffer.concat(receivedChunks).toString();
      expect(fullReceived).toBe('TEST RECEIPT DATA');
    });

    it('returns 502 gracefully when printer port is unreachable', async () => {
      // Port 59999 has no listener
      const res = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          port: 59999,
          data: 'dGVzdA==',
        }),
      });

      expect(res.status).toBe(502);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain('فشل الاتصال بالطابعة');
    });
  });

  describe('POST /api/hardware/open-drawer', () => {
    it('rejects unauthorized roles with 403', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'unauthorized_role',
        },
        body: JSON.stringify({ ip: '127.0.0.1', port: mockPrinterPort }),
      });
      expect(res.status).toBe(403);
    });

    it('sends cash drawer pulse command over TCP and logs audit event', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          port: mockPrinterPort,
          pin: 2,
          reason: 'Sale Completion',
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);

      const fullReceived = Buffer.concat(receivedChunks);
      // ESC p 0 25 250 -> [0x1b, 0x70, 0x00, 0x19, 0xfa]
      expect(Array.from(fullReceived)).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);

      const log = db
        .prepare(
          "SELECT * FROM audit_logs WHERE action = 'CASH_DRAWER_OPEN' ORDER BY id DESC LIMIT 1"
        )
        .get();
      expect(log).toBeDefined();
      expect(log.entity_type).toBe('hardware');
    });
  });

  describe('POST /api/hardware/test-connection', () => {
    it('successfully connects and returns latencyMs', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/test-connection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          port: mockPrinterPort,
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(typeof data.latencyMs).toBe('number');
    });

    it('returns 502 when connection is refused', async () => {
      // Reserve an ephemeral port and close it immediately instead of hardcoding 59999,
      // which falls in the Windows dynamic port range and can collide with parallel workers.
      const closedPort = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
          const { port: assignedPort } = probe.address();
          probe.close(err => (err ? reject(err) : resolve(assignedPort)));
        });
      });

      const res = await fetch(`${baseUrl}/api/hardware/test-connection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          port: closedPort,
        }),
      });

      expect(res.status).toBe(502);
      const data = await res.json();
      expect(data.success).toBe(false);
    });

    it('rejects unauthorized roles with 403', async () => {
      const res = await fetch(`${baseUrl}/api/hardware/test-connection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'unauthorized_role',
        },
        body: JSON.stringify({ ip: '127.0.0.1' }),
      });
      expect(res.status).toBe(403);
    });
  });
});
