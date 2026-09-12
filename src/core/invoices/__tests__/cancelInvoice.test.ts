import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../../../db/database';
import * as apiClient from '../../../api/client';
import { cancelInvoiceOffline, retryCancelOutbox } from '../cancelInvoice';
import type { ErpDocument } from '../../../shared/types';

const baseDoc = {
  id: 'doc-1',
  type: 'INVOICE',
  amount: 150,
  date: new Date().toISOString(),
  status: 'ACTIVE',
} as unknown as ErpDocument;

describe('cancelInvoiceOffline', () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.documents.clear();
    await db.ledger.clear();
    vi.restoreAllMocks();
  });

  it('marks the document cancelled and reverses ledger amount when online', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({});

    const result = await cancelInvoiceOffline(baseDoc, 'طلب العميل');

    expect(result.status).toBe('CANCELLED');
    expect(result.pendingSync).toBe(false);

    const ledgerEntries = await db.ledger.toArray();
    expect(ledgerEntries.length).toBe(1);
    expect((ledgerEntries[0] as unknown as { amount?: number }).amount).toBe(-150);

    expect(localStorage.getItem('younes_cancel_invoice_outbox')).toBeNull();
  });

  it('queues the cancellation for retry when offline', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValue(new Error('offline'));

    const result = await cancelInvoiceOffline(baseDoc, 'انقطاع الشبكة');

    expect(result.status).toBe('CANCELLED');
    expect(result.pendingSync).toBe(true);

    const raw = localStorage.getItem('younes_cancel_invoice_outbox');
    expect(raw).not.toBeNull();
    const queue = JSON.parse(raw as string);
    expect(queue.length).toBe(1);
    expect(queue[0].documentId).toBe('doc-1');
  });

  it('drains the retry queue once back online', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValueOnce(new Error('offline'));
    await cancelInvoiceOffline(baseDoc, 'انقطاع الشبكة');

    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({});
    await retryCancelOutbox();

    const raw = localStorage.getItem('younes_cancel_invoice_outbox');
    const queue = JSON.parse(raw as string);
    expect(queue.length).toBe(0);

    const doc = await db.documents.get('doc-1' as unknown as number);
    expect(doc?.pendingSync).toBe(false);
  });
});
