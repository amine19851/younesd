import { describe, it, expect, vi } from 'vitest';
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
  },
}));

describe('syncEngine.ts', () => {
  it('should start and stop successfully', () => {
    vi.useFakeTimers();
    vi.spyOn(global, 'setInterval');
    vi.spyOn(global, 'clearInterval');
    syncEngine.start();
    expect(setInterval).toHaveBeenCalled();
    syncEngine.stop();
    expect(clearInterval).toHaveBeenCalled();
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
});
