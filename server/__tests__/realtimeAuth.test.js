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
import { createTestApp } from '../testUtils/createTestApp.js';
import http from 'http';
import socketService from '../services/socketService.js';
import env from '../config/env.js';

describe('Realtime Channels Auth', () => {
  let app, db, cleanup;
  let testServer;
  let port;
  let baseUrl;
  let validToken;
  let invalidToken;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      const testApp = createTestApp();
      app = testApp.app;
      db = testApp.db;
      cleanup = testApp.cleanup;
      testServer = http.createServer(app);
      socketService.initRealtime(testServer, { NODE_ENV: 'production' });
      testServer.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Use the actual JWT_SECRET the server is using to avoid cache mismatch issues
    validToken = jwt.sign({ uid: 1, role: 'admin' }, env.JWT_SECRET, { expiresIn: '1h' });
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
      if (cleanup) cleanup();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      console.error('Test cleanup failed:', e);
    }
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
