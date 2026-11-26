import { db } from '../../db/database';
import { apiFetch } from '../../api/client';
import type { ErpDocument, LedgerEntry } from '../../shared/types';

const OUTBOX_KEY = 'younes_cancel_invoice_outbox';

type CancelJob = {
  documentId: string;
  reason: string;
  queuedAt: string;
};

function readQueue(): CancelJob[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    return raw ? (JSON.parse(raw) as CancelJob[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(jobs: CancelJob[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(jobs));
}

function enqueueCancelJob(job: CancelJob): void {
  const jobs = readQueue();
  jobs.push(job);
  writeQueue(jobs);
}

/**
 * Optimistically cancels an invoice locally (Dexie) and reverses its ledger
 * impact, then attempts to push the cancellation to the server. If the
 * network call fails (offline), the job is queued for retry on reconnect.
 */
export async function cancelInvoiceOffline(doc: ErpDocument, reason: string): Promise<ErpDocument> {
  const now = new Date().toISOString();

  const cancelledDoc: ErpDocument = {
    ...doc,
    status: 'CANCELLED',
    cancelledAt: now,
    cancelReason: reason,
    pendingSync: true,
  } as ErpDocument;

  await db.documents.put(cancelledDoc);

  const originalAmount =
    (doc as unknown as { amount?: number; total?: number; totalAmount?: number }).amount ??
    (doc as unknown as { total?: number }).total ??
    (doc as unknown as { totalAmount?: number }).totalAmount ??
    0;

  if (originalAmount) {
    const absAmount = Math.abs(originalAmount);
    const absCents = Math.round(absAmount * 100);
    const reversalEntry: LedgerEntry = {
      id: `cancel-${doc.id}-${Date.now()}`,
      date: now,
      account: 'cash',
      debit: 0,
      credit: absAmount,
      debitCents: 0,
      creditCents: absCents,
      description: `إلغاء الفاتورة #${doc.id} — ${reason}`,
      documentRef: doc.id,
      type: 'INVOICE_CANCELLATION',
      amount: -absAmount,
      refDocumentId: doc.id,
      note: `إلغاء الفاتورة #${doc.id} — ${reason}`,
      pendingSync: true,
    } as unknown as LedgerEntry;

    await db.ledger.add(reversalEntry);
  }

  try {
    await apiFetch(`/api/documents/${doc.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    cancelledDoc.pendingSync = false;
    await db.documents.put(cancelledDoc);
  } catch {
    enqueueCancelJob({ documentId: doc.id, reason, queuedAt: now });
  }

  return cancelledDoc;
}

/**
 * Retries any queued invoice cancellations. Safe to call repeatedly
 * (e.g. on 'online' event or from a periodic sync tick).
 */
export async function retryCancelOutbox(): Promise<void> {
  const jobs = readQueue();
  if (jobs.length === 0) return;

  const remaining: CancelJob[] = [];

  for (const job of jobs) {
    try {
      await apiFetch(`/api/documents/${job.documentId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: job.reason }),
      });

      const doc = await db.documents.get(job.documentId as unknown as number);
      if (doc) {
        await db.documents.put({ ...doc, pendingSync: false } as ErpDocument);
      }
    } catch {
      remaining.push(job);
    }
  }

  writeQueue(remaining);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void retryCancelOutbox();
  });
}
