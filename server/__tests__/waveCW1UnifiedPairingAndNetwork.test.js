import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const { app } = require('../index');
const ioShim = require('../routes/ioShim');
const socketService = require('../services/socketService');

describe('Wave CW-1 — Unified Pairing, Server Fingerprint & LAN Network Info', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a stable non-empty serverFingerprint on /api/mobile/health and /api/system/network', async () => {
    const healthRes = await request(app).get('/api/mobile/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.success).toBe(true);
    expect(typeof healthRes.body.serverFingerprint).toBe('string');
    expect(healthRes.body.serverFingerprint).toMatch(/^[a-f0-9]{16}$/);

    const netRes = await request(app).get('/api/system/network').set('x-test-role', 'admin');
    expect(netRes.status).toBe(200);
    expect(netRes.body.serverFingerprint).toBe(healthRes.body.serverFingerprint);
    expect(typeof netRes.body.apkAvailable).toBe('boolean');
    expect(Array.isArray(netRes.body.candidates)).toBe(true);
  });

  it('routes mobile_device_paired to the management room and emits it on POST /api/mobile/pair/exchange', async () => {
    expect(socketService.EVENT_ROOM_MAP.mobile_device_paired).toBe('management');

    const pairRes = await request(app)
      .post('/api/mobile/pair/code')
      .set('x-test-role', 'admin')
      .send({ device_id: 'dev-cw1-pair-test', device_name: 'هاتف اختبار CW1' });
    expect(pairRes.status).toBe(200);
    expect(pairRes.body.pairingCode).toBeTruthy();

    const emitSpy = vi.spyOn(ioShim.io, 'emit');
    const exRes = await request(app).post('/api/mobile/pair/exchange').send({
      code: pairRes.body.pairingCode,
      device_id: 'dev-cw1-pair-test',
      device_name: 'هاتف اختبار CW1',
    });

    expect(exRes.status).toBe(200);
    expect(exRes.body.success).toBe(true);
    expect(exRes.body.token).toBeTruthy();
    expect(exRes.body.serverFingerprint).toMatch(/^[a-f0-9]{16}$/);
    expect(emitSpy).toHaveBeenCalledWith(
      'mobile_device_paired',
      expect.objectContaining({
        device_id: 'dev-cw1-pair-test',
        device_name: 'هاتف اختبار CW1',
      })
    );

    const verifyRes = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', 'dev-cw1-pair-test')
      .set('x-device-token', exRes.body.token);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.serverFingerprint).toBe(exRes.body.serverFingerprint);
  });
});
