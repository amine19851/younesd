const request = require('supertest');
const { app } = require('../index');
const { isAllowedOrigin } = require('../config/cors');

function checkOrigin(origin) {
  return new Promise((resolve, reject) => {
    isAllowedOrigin(origin, (err, allowed) => {
      if (err) reject(err);
      else resolve(allowed);
    });
  });
}

describe('CORS Configuration & Regression Tests', () => {
  describe('isAllowedOrigin unit policy', () => {
    it('accepts the packaged desktop loopback origin http://127.0.0.1:3000', async () => {
      const allowed = await checkOrigin('http://127.0.0.1:3000');
      expect(allowed).toBe(true);
    });

    it('accepts requests with no origin (e.g. mobile apps, same-origin scripts, curl)', async () => {
      expect(await checkOrigin(undefined)).toBe(true);
      expect(await checkOrigin(null)).toBe(true);
      expect(await checkOrigin('')).toBe(true);
    });

    it('preserves existing allowed static origins', async () => {
      expect(await checkOrigin('http://localhost')).toBe(true);
      expect(await checkOrigin('https://localhost')).toBe(true);
      expect(await checkOrigin('capacitor://localhost')).toBe(true);
      expect(await checkOrigin('ionic://localhost')).toBe(true);
      expect(await checkOrigin('http://localhost:5173')).toBe(true);
      expect(await checkOrigin('http://127.0.0.1:5173')).toBe(true);
    });

    it('preserves private LAN origins across approved RFC1918 subnets', async () => {
      expect(await checkOrigin('http://192.168.1.150:3000')).toBe(true);
      expect(await checkOrigin('http://192.168.0.1')).toBe(true);
      expect(await checkOrigin('http://10.0.0.5:8080')).toBe(true);
      expect(await checkOrigin('http://172.16.0.1:3000')).toBe(true);
      expect(await checkOrigin('http://172.31.255.254')).toBe(true);
    });

    it('rejects localhost:3000 (only exact 127.0.0.1:3000 is authorized for packaged loopback)', async () => {
      await expect(checkOrigin('http://localhost:3000')).rejects.toThrow(
        'Not allowed by CORS: http://localhost:3000'
      );
    });

    it('rejects other non-whitelisted ports on 127.0.0.1', async () => {
      await expect(checkOrigin('http://127.0.0.1:8080')).rejects.toThrow(
        'Not allowed by CORS: http://127.0.0.1:8080'
      );
      await expect(checkOrigin('http://127.0.0.1:4000')).rejects.toThrow(
        'Not allowed by CORS: http://127.0.0.1:4000'
      );
      await expect(checkOrigin('http://127.0.0.1:3001')).rejects.toThrow(
        'Not allowed by CORS: http://127.0.0.1:3001'
      );
    });

    it('rejects lookalike domains attempting to disguise as 127.0.0.1 or LAN IPs', async () => {
      await expect(checkOrigin('http://127.0.0.1.evil.com:3000')).rejects.toThrow(
        'Not allowed by CORS: http://127.0.0.1.evil.com:3000'
      );
      await expect(checkOrigin('http://attacker-127.0.0.1:3000')).rejects.toThrow(
        'Not allowed by CORS: http://attacker-127.0.0.1:3000'
      );
      await expect(checkOrigin('http://192.168.1.100.attacker.com:3000')).rejects.toThrow(
        'Not allowed by CORS: http://192.168.1.100.attacker.com:3000'
      );
    });

    it('rejects untrusted external domains and unsupported protocols', async () => {
      await expect(checkOrigin('https://malicious.com')).rejects.toThrow(
        'Not allowed by CORS: https://malicious.com'
      );
      await expect(checkOrigin('https://127.0.0.1:3000')).rejects.toThrow(
        'Not allowed by CORS: https://127.0.0.1:3000'
      );
      await expect(checkOrigin('ws://127.0.0.1:3000')).rejects.toThrow(
        'Not allowed by CORS: ws://127.0.0.1:3000'
      );
    });
  });

  describe('HTTP middleware integration', () => {
    it('sets Access-Control-Allow-Origin for http://127.0.0.1:3000 on GET /api/health', async () => {
      const res = await request(app).get('/api/health').set('Origin', 'http://127.0.0.1:3000');

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3000');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('handles OPTIONS preflight for http://127.0.0.1:3000', async () => {
      const res = await request(app)
        .options('/api/auth/login-pin')
        .set('Origin', 'http://127.0.0.1:3000')
        .set('Access-Control-Request-Method', 'POST');

      expect([200, 204]).toContain(res.status);
      expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3000');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('blocks request with untrusted origin returning a CORS error', async () => {
      const res = await request(app)
        .get('/api/health')
        .set('Origin', 'https://untrusted-attacker.com');

      expect(res.status).toBe(500);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
