import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { io as Client } from 'socket.io-client';
import WebSocket from 'ws';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-realtime-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.DATABASE_DIR = tempDir;

// 2. Import server and db
import serverModule from '../index.js';
import env from '../config/env.js';

const { server, db } = serverModule;

describe('Realtime Channels Auth', () => {
  let testServer;
  let port;
  let baseUrl;
  let validToken;
  let invalidToken;

  beforeAll(async () => {
    // Ensure admin user id=1 and cashier user id=2 exist and are active without locked credentials
    db.prepare(
      'UPDATE users SET is_active = 1, must_change_credentials = 0, token_version = 1 WHERE id = 1'
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (2, 'Cashier RT', 'cashier_rt', '!bcrypt-only!', 1, 1, datetime('now'), 0, 1)`
    ).run();
    db.prepare(
      'UPDATE users SET is_active = 1, must_change_credentials = 0, token_version = 1, role_id = 1 WHERE id = 2'
    ).run();

    // Start the local test server
    await new Promise(resolve => {
      testServer = server.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Use the actual JWT_SECRET the server is using to avoid cache mismatch issues
    validToken = jwt.sign(
      { uid: 1, id: 1, username: 'admin', role: 'admin', tokenVersion: 1 },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    invalidToken = jwt.sign({ uid: 1, role: 'admin' }, 'wrong_secret_that_should_fail', {
      expiresIn: '1h',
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
    // Force NODE_ENV to production to test strict verification
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.NODE_ENV = 'test';
  });

  describe('Socket.io Auth', () => {
    it('Missing token is rejected', async () => {
      return new Promise(resolve => {
        const clientSocket = Client(baseUrl, { reconnection: false });
        clientSocket.on('connect_error', err => {
          expect(err.message).toBe('Authentication token required');
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect', () => {
          clientSocket.disconnect();
          throw new Error('Should not have connected without token');
        });
      });
    });

    it('Invalid token is rejected', async () => {
      return new Promise(resolve => {
        const clientSocket = Client(baseUrl, {
          reconnection: false,
          auth: { token: invalidToken },
        });
        clientSocket.on('connect_error', err => {
          expect(err.message).toBe('Invalid or expired token');
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect', () => {
          clientSocket.disconnect();
          throw new Error('Should not have connected with invalid token');
        });
      });
    });

    it('Valid token connects successfully', async () => {
      return new Promise((resolve, reject) => {
        const clientSocket = Client(baseUrl, {
          reconnection: false,
          auth: { token: validToken },
        });
        clientSocket.on('connect', () => {
          expect(clientSocket.connected).toBe(true);
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect_error', err => {
          clientSocket.disconnect();
          reject(err);
        });
      });
    });
  });

  describe('/api/live-ticker Auth', () => {
    it('Missing token is rejected via WS upgrade', async () => {
      return new Promise(resolve => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker`;
        const ws = new WebSocket(wsUrl);
        ws.on('unexpected-response', (request, response) => {
          expect(response.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          throw new Error('Should not have connected without token');
        });
        ws.on('error', () => {
          // Sometimes ws drops connection immediately after 401
          resolve();
        });
      });
    });

    it('Invalid token is rejected via WS upgrade', async () => {
      return new Promise(resolve => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker?token=${invalidToken}`;
        const ws = new WebSocket(wsUrl);
        ws.on('unexpected-response', (request, response) => {
          expect(response.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          throw new Error('Should not have connected with invalid token');
        });
        ws.on('error', () => {
          resolve();
        });
      });
    });

    it('Valid token connects successfully via WS upgrade', async () => {
      return new Promise((resolve, reject) => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker?token=${validToken}`;
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => {
          expect(ws.readyState).toBe(WebSocket.OPEN);
          ws.close();
          resolve();
        });
        ws.on('error', err => {
          reject(err);
        });
        ws.on('unexpected-response', (request, response) => {
          reject(new Error(`Unexpected response: ${response.statusCode}`));
        });
      });
    });
  });
});
