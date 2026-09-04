import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const { requireIdempotency, sealIdempotencyKey } = require('../idempotencyMiddleware');
const { db } = require('../../db');

describe('idempotencyMiddleware', () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    req = {
      headers: {},
      path: '/test/path',
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      locals: {},
    };
    next = vi.fn();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('requireIdempotency', () => {
    it('returns 400 if Idempotency-Key is missing', () => {
      requireIdempotency(req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.stringContaining('Missing required Idempotency-Key'),
        })
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 200 and cached response if key exists', () => {
      req.headers['idempotency-key'] = 'test-key';
      const mockSnapshot = JSON.stringify({ success: true, fromCache: true });

      const mockGet = vi.fn().mockReturnValue({ response_snapshot: mockSnapshot });
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(db.prepare).toHaveBeenCalledWith(
        'SELECT response_snapshot FROM idempotency_log WHERE idempotency_key = ?'
      );
      expect(mockGet).toHaveBeenCalledWith('test-key');

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        idempotent: true,
        cached: true,
        data: { success: true, fromCache: true },
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next and attaches key to locals if key is new', () => {
      req.headers['idempotency-key'] = 'new-key';

      const mockGet = vi.fn().mockReturnValue(null);
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(res.locals.idempotencyKey).toBe('new-key');
      expect(res.locals.endpoint).toBe('/test/path');
      expect(next).toHaveBeenCalled();
    });

    it('returns 500 on db error', () => {
      req.headers['idempotency-key'] = 'err-key';

      const mockGet = vi.fn().mockImplementation(() => {
        throw new Error('DB Error');
      });
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Database error in idempotency check',
          details: 'DB Error',
        })
      );
    });
  });

  describe('sealIdempotencyKey', () => {
    it('does nothing if idempotencyKey is not in locals', () => {
      const spy = vi.spyOn(db, 'prepare').mockReturnValue({ run: vi.fn() });
      sealIdempotencyKey(res, 1, { data: 'test' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('inserts into idempotency_log', () => {
      res.locals.idempotencyKey = 'some-key';
      res.locals.endpoint = '/some/path';

      const mockRun = vi.fn();
      vi.spyOn(db, 'prepare').mockReturnValue({ run: mockRun });

      sealIdempotencyKey(res, 42, { myResult: 'ok' });

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO idempotency_log')
      );
      expect(mockRun).toHaveBeenCalledWith(
        'some-key',
        '/some/path',
        42,
        JSON.stringify({ myResult: 'ok' })
      );
    });

    it('catches and logs error if insert fails', () => {
      res.locals.idempotencyKey = 'some-key';
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const mockRun = vi.fn().mockImplementation(() => {
        throw new Error('Insert fail');
      });
      vi.spyOn(db, 'prepare').mockReturnValue({ run: mockRun });

      sealIdempotencyKey(res, 42, {});

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Failed to seal idempotency key:',
        'Insert fail'
      );
      consoleErrorSpy.mockRestore();
    });
  });
});
