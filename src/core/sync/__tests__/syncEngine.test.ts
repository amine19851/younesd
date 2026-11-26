import { describe, it, expect, vi, afterEach } from 'vitest';
import { syncEngine } from '../syncEngine';
import { db } from '../../../db/database';

vi.mock('../../../db/database', () => ({
  db: {
    transaction: vi.fn(async (mode, tables, cb) => {
      await cb();
    }),
    products: {
      get: vi
        .fn()
        .mockImplementation(async id => (id === 'tmp-1' ? { id, name: 'Product' } : undefined)),
      delete: vi.fn().mockResolvedValue(true),
      put: vi.fn().mockResolvedValue(true),
    },
    customers: {
      get: vi
        .fn()
        .mockImplementation(async id => (id === 'tmp-2' ? { id, name: 'Customer' } : undefined)),
      delete: vi.fn().mockResolvedValue(true),
      put: vi.fn().mockResolvedValue(true),
    },
    suppliers: {
      get: vi
        .fn()
        .mockImplementation(async id => (id === 'tmp-3' ? { id, name: 'Supplier' } : undefined)),
      delete: vi.fn().mockResolvedValue(true),
      put: vi.fn().mockResolvedValue(true),
      toArray: vi.fn().mockResolvedValue([]),
    },
    documents: {
      toArray: vi.fn().mockResolvedValue([{ id: 1, items: [{ productId: 'tmp-1' }] }]),
      put: vi.fn().mockResolvedValue(true),
    },
    purchase_orders: {
      toArray: vi.fn().mockResolvedValue([]),
      put: vi.fn().mockResolvedValue(true),
    },
    supplier_invoices: {
      toArray: vi.fn().mockResolvedValue([]),
      put: vi.fn().mockResolvedValue(true),
    },
    outbox: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnThis(),
        anyOf: vi.fn().mockReturnValue({
          sortBy: vi.fn().mockResolvedValue([]),
        }),
      }),
      toArray: vi.fn().mockResolvedValue([]),
      put: vi.fn().mockResolvedValue(true),
      delete: vi.fn().mockResolvedValue(true),
    },
  },
}));

vi.mock('../../../shared/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: (...args: unknown[]) => console.error(...args),
  },
}));

describe('syncEngine.ts', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should start and stop successfully', () => {
    vi.useFakeTimers();
    vi.spyOn(global, 'setInterval');
    vi.spyOn(global, 'clearInterval');
    syncEngine.start();
    expect(setInterval).toHaveBeenCalled();
    syncEngine.stop();
    expect(clearInterval).toHaveBeenCalled();

    // Assert no critical errors logged (handled globally)

    vi.useRealTimers();
  });

  it('should reconcile IDs correctly', async () => {
    const idMap = { 'tmp-1': 100, 'tmp-2': 200 };
    await syncEngine.reconcileIds(idMap);

    expect(db.products.delete).toHaveBeenCalledWith('tmp-1');
    expect(db.products.put).toHaveBeenCalledWith(expect.objectContaining({ id: 100 }));

    expect(db.documents.put).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [{ productId: 100 }],
      })
    );
  });

  it('should rewrite temporary IDs inside outbox endpoints for queued offline payments', async () => {
    const queuedItem = {
      id: 5,
      endpoint: '/api/customers/cust-offline-999/payment',
      payload: { amount: 5000 },
    };
    (db.outbox.toArray as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([queuedItem]);

    const idMap = { 'cust-offline-999': 42 };
    await syncEngine.reconcileIds(idMap);

    expect(db.outbox.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 5,
        endpoint: '/api/customers/42/payment',
      })
    );
  });

  it('deletes old temp keys from secondary Dexie tables when row id changes during reconcileIds', async () => {
    (db.documents as unknown as { delete?: ReturnType<typeof vi.fn> }).delete = vi
      .fn()
      .mockResolvedValue(true);
    (db.documents.toArray as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { id: 'tmp-doc-1', amount: 100 },
    ]);

    await syncEngine.reconcileIds({ 'tmp-doc-1': 'DOC-REAL-1' });

    expect(
      (db.documents as unknown as { delete: ReturnType<typeof vi.fn> }).delete
    ).toHaveBeenCalledWith('tmp-doc-1');
    expect(db.documents.put).toHaveBeenCalledWith(expect.objectContaining({ id: 'DOC-REAL-1' }));
  });
});
