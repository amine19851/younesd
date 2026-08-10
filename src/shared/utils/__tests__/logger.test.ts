import { describe, it, expect, vi, beforeEach } from 'vitest';
import { logger } from '../logger';
import { db } from '../../../db/database';

vi.mock('../../../db/database', () => ({
  db: {
    errorLog: {
      put: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe('logger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('debug logs in dev mode', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    import.meta.env.DEV = true;
    logger.debug('test');
    expect(consoleSpy).toHaveBeenCalledWith('test');
  });

  it('info logs', () => {
    const consoleSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    logger.info('test');
    expect(consoleSpy).toHaveBeenCalledWith('test');
  });

  it('warn logs', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logger.warn('test');
    expect(consoleSpy).toHaveBeenCalledWith('test');
  });

  it('error logs and writes to db', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Error('test err');
    logger.error('failed:', err, { some: 'data' });

    expect(consoleSpy).toHaveBeenCalledWith('failed:', err, { some: 'data' });
    expect(db.errorLog.put).toHaveBeenCalled();
  });
});
