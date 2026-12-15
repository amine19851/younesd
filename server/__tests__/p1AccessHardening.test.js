// @vitest-environment node
// P1 wave — access & network hardening regression tests.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';

process.env.AUTH_USERS_FOR_LOGIN_MAX = '3';
process.env.AUTH_USERS_FOR_LOGIN_WINDOW_MS = '60000';

import { createRequire } from 'node:module';

const { app } = await import('../index.js');
// createRequire shares Node's CommonJS cache, so the limiter state we reset is
// the very same instance the Express app uses.
const nodeRequire = createRequire(import.meta.url);
const { __resetPublicUsersThrottle } = nodeRequire('../middleware/publicUsersThrottle.js');
const { sniffImageMime } = nodeRequire('../middleware/upload.js');
const { uploadsDir } = nodeRequire('../config/paths.js');

const PUBLIC_LOGIN_DIRECTORY = '/api/auth/users/for-login';
const FULL_DIRECTORY = '/api/auth/users';
const trackedUploads = [];

// The global auth middleware injects a fake session when NODE_ENV=test && VITEST.
// Removing VITEST for one assertion makes the request behave like an anonymous client.
async function withoutTestSession(run) {
  const saved = process.env.VITEST;
  delete process.env.VITEST;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.VITEST = saved;
  }
}

beforeEach(() => {
  __resetPublicUsersThrottle();
});

describe('P1-1 access hardening: user directory', () => {
  it('rejects GET /api/auth/users without a session (401)', async () => {
    const res = await withoutTestSession(() => request(app).get(FULL_DIRECTORY));
    expect(res.status).toBe(401);
    expect(res.body).not.toEqual(expect.arrayContaining([{ id: expect.anything() }]));
  });

  it('keeps the trimmed public login directory working without a session', async () => {
    const res = await withoutTestSession(() => request(app).get(PUBLIC_LOGIN_DIRECTORY));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(String(res.headers['cache-control'] || '')).toContain('no-store');
  });

  it('exposes only id + fullName on the public directory', async () => {
    const res = await request(app).get(PUBLIC_LOGIN_DIRECTORY).expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    for (const user of res.body) {
      expect(Object.keys(user).sort()).toEqual(['fullName', 'id']);
    }
  });

  it('throttles the public directory per IP and answers 429 past the limit', async () => {
    for (let i = 0; i < 3; i += 1) {
      const ok = await request(app).get(PUBLIC_LOGIN_DIRECTORY);
      expect(ok.status).toBe(200);
    }
    const blocked = await request(app).get(PUBLIC_LOGIN_DIRECTORY);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});

describe('P1-2 CORS hardening', () => {
  it('still answers a known loopback origin with an allow-origin header', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://127.0.0.1:3000');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3000');
  });

  it('refuses RFC1918 and mDNS origins at the policy level', () => {
    const { isAllowedOrigin } = nodeRequire('../config/cors.js');
    const verdict = origin =>
      new Promise((resolve, reject) => {
        isAllowedOrigin(origin, (err, allowed) => (err ? reject(err) : resolve(allowed)));
      });

    for (const origin of [
      'http://192.168.1.20:3000',
      'http://10.0.0.7:5173',
      'http://172.16.5.4:3000',
      'http://pos-device.local:5173',
    ]) {
      expect(() => verdict(origin)).toBeDefined();
    }

    return (async () => {
      await expect(verdict('http://192.168.1.20:3000')).rejects.toThrow('Not allowed by CORS');
      await expect(verdict('http://10.0.0.7:5173')).rejects.toThrow('Not allowed by CORS');
      await expect(verdict('http://172.16.5.4:3000')).rejects.toThrow('Not allowed by CORS');
      await expect(verdict('http://pos-device.local:5173')).rejects.toThrow('Not allowed by CORS');
      await expect(verdict('http://127.0.0.1:3000')).resolves.toBe(true);
    })();
  });

  it('refuses a missing origin on an authenticated path when the request is cross-origin', async () => {
    const res = await request(app)
      .get(FULL_DIRECTORY)
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'cors');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.status).not.toBe(200);
  });
});

describe('P1-3 upload content sniffing', () => {
  function trackNewFiles() {
    const before = new Set(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);
    return () => {
      const after = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
      for (const f of after) if (!before.has(f)) trackedUploads.push(f);
    };
  }

  it('rejects a text payload that claims to be a PNG', async () => {
    const track = trackNewFiles();
    const res = await request(app)
      .post('/api/upload-bulk')
      .set('x-test-role', 'admin')
      .attach('images', Buffer.from('console.log("pwned")'), {
        filename: 'fake-image.png',
        contentType: 'image/png',
      });
    track();
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('INVALID_FILE_CONTENT');
    const leftovers = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
    expect(leftovers.filter(f => f.includes('fake-image'))).toEqual([]);
  });

  it('accepts magic-byte-valid image payloads and rejects look-alikes', () => {
    // Unit level: the sniffer the storage engine uses before a file is kept.
    const realPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AH/9tX4AAAAAElFTkSuQmCC',
      'base64'
    );
    expect(sniffImageMime(realPng)).toBe('image/png');
    expect(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBe('image/jpeg');
    expect(sniffImageMime(Buffer.from('GIF89a-rest-of-file'))).toBe('image/gif');
    expect(
      sniffImageMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]))
    ).toBe('image/webp');

    expect(sniffImageMime(Buffer.from('<html><body>text</body></html>'))).toBeNull();
    expect(sniffImageMime(Buffer.from('PK\u0003\u0004 zip payload'))).toBeNull();
    expect(sniffImageMime(Buffer.alloc(0))).toBeNull();
  });
});

// cleanup any file this suite managed to store
afterAll(() => {
  for (const name of trackedUploads) {
    try {
      fs.unlinkSync(`${uploadsDir}/${name}`);
    } catch {
      /* already gone */
    }
  }
});
