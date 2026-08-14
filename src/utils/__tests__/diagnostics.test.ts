import { describe, it, expect, vi, beforeEach } from 'vitest';
import { logDiagnostic, exportDiagnostics } from '../diagnostics';
import { db } from '../../db/database';

vi.mock('../../db/database', () => ({
  db: {
    diagnostics_log: {
      add: vi.fn().mockResolvedValue(1),
      count: vi.fn().mockResolvedValue(10),
      orderBy: vi.fn().mockReturnValue({
        limit: vi.fn().mockReturnValue({
          primaryKeys: vi.fn().mockResolvedValue([1, 2]),
        }),
        reverse: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([{ ts: 123, level: 'error', message: 'test' }]),
        }),
      }),
      bulkDelete: vi.fn().mockResolvedValue(true),
    },
  },
}));

describe('diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs diagnostic successfully', async () => {
    await logDiagnostic('error', 'Test error', { foo: 'bar' });
    expect(db.diagnostics_log.add).toHaveBeenCalled();
  });

  it('deletes old logs if count > 500', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (db.diagnostics_log.count as any).mockResolvedValueOnce(505);
    await logDiagnostic('warn', 'Test warn');
    expect(db.diagnostics_log.bulkDelete).toHaveBeenCalled();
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let errorCallback: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rejectionCallback: any;

    beforeEach(() => {
      vi.spyOn(window, 'addEventListener').mockImplementation((event, cb) => {
        if (event === 'error') errorCallback = cb;
        if (event === 'unhandledrejection') rejectionCallback = cb;
        // Do not call original to avoid vitest infinite loops
      });
      // Force re-evaluation of diagnostics.ts to capture the listeners
      vi.resetModules();
    });

    it('handles window error events', async () => {
      // Import here so the listeners get attached AFTER our spy
      await import('../diagnostics');
      const errorEvent = new ErrorEvent('error', {
        message: 'Uncaught Error: test',
        filename: 'test.js',
        lineno: 10,
      });
      if (errorCallback) errorCallback(errorEvent);
      // Wait for async db call
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(db.diagnostics_log.add).toHaveBeenCalled();
    });

    it('handles unhandledrejection events', async () => {
      await import('../diagnostics');
      const rejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: new Error('reject reason'),
      });
      // We don't dispatch it, we just call the handler
      if (rejectionCallback) rejectionCallback(rejectionEvent);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(db.diagnostics_log.add).toHaveBeenCalled();
    });

    it('handles unhandledrejection string reason', async () => {
      await import('../diagnostics');
      const rejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: 'string reason',
      });
      if (rejectionCallback) rejectionCallback(rejectionEvent);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(db.diagnostics_log.add).toHaveBeenCalled();
    });

    it('handles unhandledrejection object reason', async () => {
      await import('../diagnostics');
      const rejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: { a: 1 },
      });
      if (rejectionCallback) rejectionCallback(rejectionEvent);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(db.diagnostics_log.add).toHaveBeenCalled();
    });

    it('handles unhandledrejection unstringifiable reason', async () => {
      await import('../diagnostics');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cyclic: any = {};
      cyclic.a = cyclic;
      const rejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: cyclic,
      });
      if (rejectionCallback) rejectionCallback(rejectionEvent);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(db.diagnostics_log.add).toHaveBeenCalled();
    });
  });
});
