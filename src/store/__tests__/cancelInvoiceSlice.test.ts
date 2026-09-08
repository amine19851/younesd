import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useStore } from '../useStore';
import { ErpDocument } from '../../shared/types';
import { syncEngine } from '../../core/sync/syncEngine';
import { cancelInvoiceApi } from '../../api/client';
import { enqueue } from '../../db/outbox';

vi.mock('../../db/database', () => ({
  db: {
    documents: {
      put: vi.fn().mockResolvedValue(true),
      bulkPut: vi.fn().mockResolvedValue(true),
    },
  },
}));

vi.mock('../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue({}),
}));

describe('InventorySlice - cancelInvoice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({ documents: [] });
  });

  it('optimistically marks invoice as cancelled and enqueues request', async () => {
    const doc: ErpDocument = {
      id: 'INV-123',
      type: 'sale',
      status: 'paid',
      amount: 1000,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [doc] });

    const store = useStore.getState();
    const result = await store.cancelInvoice('INV-123', {
      idempotencyKey: 'key-test',
      reason: 'test cancel',
    });

    expect(result.queued).toBe(true);
    expect(result.idempotencyKey).toBe('key-test');

    const docsAfter = useStore.getState().documents;
    expect(docsAfter[0]?.status).toBe('cancelled');
    expect(docsAfter[0]?.cancelReason).toBe('test cancel');
  });

  it('throws error if invoice is not sale', async () => {
    const doc: ErpDocument = {
      id: 'PO-123',
      type: 'purchase',
      status: 'received',
      amount: 1000,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [doc] });

    const store = useStore.getState();
    await expect(
      store.cancelInvoice('PO-123', { idempotencyKey: 'k', reason: '' })
    ).rejects.toThrow(/Only sale invoices/);
  });

  it('returns immediately if already cancelled', async () => {
    const doc: ErpDocument = {
      id: 'INV-123',
      type: 'sale',
      status: 'cancelled',
      amount: 1000,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [doc] });

    const store = useStore.getState();
    const result = await store.cancelInvoice('INV-123', { idempotencyKey: 'k', reason: '' });
    expect(result.queued).toBe(false);
  });

  it('rolls back optimistic cancellation if enqueue fails', async () => {
    const doc: ErpDocument = {
      id: 'INV-ERR',
      type: 'sale',
      status: 'paid',
      amount: 500,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [doc] });
    vi.mocked(enqueue).mockRejectedValueOnce(new Error('Outbox write failure'));

    const store = useStore.getState();
    await expect(store.cancelInvoice('INV-ERR', { idempotencyKey: 'k-fail' })).rejects.toThrow(
      'Outbox write failure'
    );

    const docsAfter = useStore.getState().documents;
    expect(docsAfter[0]?.status).toBe('paid');
  });

  it('throws error if invoice is not found in state', async () => {
    const store = useStore.getState();
    await expect(store.cancelInvoice('INV-MISSING', { idempotencyKey: 'k' })).rejects.toThrow(
      /Invoice not found in local state/
    );
  });

  it('throws error if idempotencyKey is missing', async () => {
    const store = useStore.getState();
    await expect(store.cancelInvoice('INV-123', { idempotencyKey: '' })).rejects.toThrow(
      /idempotencyKey required/
    );
  });

  it('cancelInvoiceApi validates idempotencyKey', () => {
    expect(() => cancelInvoiceApi('INV-1', { idempotencyKey: '' })).toThrow(
      /idempotencyKey required/
    );
  });

  it('syncEngine.reconcileDocument updates store and database', async () => {
    const doc: ErpDocument = {
      id: 'INV-REC',
      type: 'sale',
      status: 'cancelled',
      amount: 200,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [{ ...doc, status: 'paid' }] });

    await syncEngine.reconcileDocument(doc);
    const docs = useStore.getState().documents;
    expect(docs.find(d => d.id === 'INV-REC')?.status).toBe('cancelled');
  });

  it('syncEngine.rollbackOutboxItem restores previous document state', async () => {
    const previousDoc: ErpDocument = {
      id: 'INV-ROLL',
      type: 'sale',
      status: 'paid',
      amount: 300,
      date: '2026-09-03',
    };
    useStore.setState({ documents: [{ ...previousDoc, status: 'cancelled' }] });

    await syncEngine.rollbackOutboxItem({
      rollback: {
        type: 'cancel_invoice',
        invoiceId: 'INV-ROLL',
        previousDocument: previousDoc,
      },
    });

    const docs = useStore.getState().documents;
    expect(docs.find(d => d.id === 'INV-ROLL')?.status).toBe('paid');
  });

  it('handles invalid branch checks gracefully', async () => {
    await syncEngine.reconcileDocument(null);
    await syncEngine.reconcileDocument('invalid');

    await syncEngine.rollbackOutboxItem({});
    await syncEngine.rollbackOutboxItem({ rollback: { type: 'unknown' } });
    await syncEngine.rollbackOutboxItem({ rollback: { type: 'cancel_invoice' } });

    const store = useStore.getState();
    await expect(store.cancelInvoice('INV-1', { idempotencyKey: 123 as never })).rejects.toThrow(
      /idempotencyKey required/
    );

    expect(() => cancelInvoiceApi('INV-1', { idempotencyKey: 123 as never })).toThrow(
      /idempotencyKey required/
    );
  });
});
