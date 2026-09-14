// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { logDiagnostic, exportDiagnostics } from '../diagnostics';
import { db } from '../../../db/database';

describe('diagnostics', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await db.diagnostics_log.clear();
  });

  it('logs diagnostic successfully', async () => {
    await logDiagnostic('error', 'Test error', { foo: 'bar' });
    const count = await db.diagnostics_log.count();
    expect(count).toBeGreaterThanOrEqual(1);
  });

  it('deletes old logs if count > 500', async () => {
    // Generate 505 logs
    const logs = Array.from({ length: 505 }).map((_, i) => ({
      ts: Date.now() + i,
      level: 'warn' as const,
      message: 'Test warn',
    }));
    await db.diagnostics_log.bulkAdd(logs);

    // Add one more to trigger cleanup
    await logDiagnostic('warn', 'Trigger cleanup');

    const count = await db.diagnostics_log.count();
    expect(count).toBeLessThanOrEqual(500);
  });

  it('exports diagnostics safely', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:url');
    const revokeObjectURL = vi.fn();
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;

    // mock document.createElement
    const aElement = { click: vi.fn(), href: '', download: '' };
    vi.spyOn(document, 'createElement').mockReturnValue(aElement as unknown as HTMLAnchorElement);

    await exportDiagnostics();
    expect(createObjectURL).toHaveBeenCalled();
    expect(aElement.click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalled();
  });

  describe('window event handlers', () => {
    it('handles window error events', async () => {
      window.dispatchEvent(
        new ErrorEvent('error', {
          message: 'Uncaught Error: test',
          filename: 'test.js',
          lineno: 10,
        })
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      const count = await db.diagnostics_log.count();
      expect(count).toBeGreaterThanOrEqual(1);
    });

    it('handles unhandledrejection events', async () => {
      window.dispatchEvent(
        new PromiseRejectionEvent('unhandledrejection', {
          promise: Promise.resolve(),
          reason: new Error('reject reason'),
        })
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      const count = await db.diagnostics_log.count();
      expect(count).toBeGreaterThanOrEqual(1);
    });

    it('handles unhandledrejection string reason', async () => {
      window.dispatchEvent(
        new PromiseRejectionEvent('unhandledrejection', {
          promise: Promise.resolve(),
          reason: 'string reason',
        })
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      const count = await db.diagnostics_log.count();
      expect(count).toBeGreaterThanOrEqual(1);
    });

    it('handles unhandledrejection object reason', async () => {
      window.dispatchEvent(
        new PromiseRejectionEvent('unhandledrejection', {
          promise: Promise.resolve(),
          reason: { a: 1 },
        })
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      const count = await db.diagnostics_log.count();
      expect(count).toBeGreaterThanOrEqual(1);
    });

    it('handles unhandledrejection unstringifiable reason', async () => {
      const cyclic: Record<string, unknown> = {};
      cyclic.a = cyclic;
      window.dispatchEvent(
        new PromiseRejectionEvent('unhandledrejection', {
          promise: Promise.resolve(),
          reason: cyclic,
        })
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      const count = await db.diagnostics_log.count();
      expect(count).toBeGreaterThanOrEqual(1);
    });
  });
});
