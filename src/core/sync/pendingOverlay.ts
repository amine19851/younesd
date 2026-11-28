import { db } from '../../db/database';
import type { ErpDocument, LedgerEntry } from '../../shared/types';

function collectStringsFromPayload(val: unknown, out: Set<string>, depth = 0): void {
  if (!val || depth > 4) return;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed) out.add(trimmed);
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectStringsFromPayload(item, out, depth + 1);
    return;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    for (const key of ['id', 'clientDocId', 'documentRef', 'idempotencyKey', 'reference']) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        out.add(candidate.trim());
      }
    }
    for (const nestedKey of ['newDoc', 'doc', 'document', 'loan', 'asset', 'expense', 'entries']) {
      if (obj[nestedKey] !== undefined) {
        collectStringsFromPayload(obj[nestedKey], out, depth + 1);
      }
    }
  }
}

export async function getPendingOutboxRefs(): Promise<{ available: boolean; refs: Set<string> }> {
  const refs = new Set<string>();
  try {
    if (!db?.outbox || typeof db.outbox.where !== 'function') {
      return { available: false, refs };
    }
    const pendingItems = await db.outbox
      .where('status')
      .anyOf('pending', 'inflight', 'failed')
      .toArray();
    for (const item of pendingItems) {
      if (typeof item.idempotencyKey === 'string' && item.idempotencyKey.trim()) {
        refs.add(item.idempotencyKey.trim());
      }
      collectStringsFromPayload(item.payload, refs);
    }
    return { available: true, refs };
  } catch {
    return { available: false, refs };
  }
}

export async function mergeWithPendingDocuments(
  serverDocs: ErpDocument[],
  localCandidates: ErpDocument[] = []
): Promise<ErpDocument[]> {
  const { available, refs } = await getPendingOutboxRefs();
  if (!available || refs.size === 0) return serverDocs;

  let dexieDocs: ErpDocument[] = localCandidates;
  try {
    if (
      localCandidates.length === 0 &&
      db?.documents &&
      typeof db.documents.toArray === 'function'
    ) {
      dexieDocs = await db.documents.toArray();
    }
  } catch {
    /* ignore */
  }

  const seen = new Set(serverDocs.map(d => String(d.id)));
  const pendingLocals = dexieDocs.filter(
    d => d?.id && !seen.has(String(d.id)) && refs.has(String(d.id))
  );
  if (pendingLocals.length === 0) return serverDocs;

  const merged = [...pendingLocals, ...serverDocs];
  merged.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return merged.length > 2000 ? merged.slice(0, 2000) : merged;
}

export async function mergeWithPendingLedger(
  serverEntries: LedgerEntry[],
  localCandidates: LedgerEntry[] = []
): Promise<LedgerEntry[]> {
  const { available, refs } = await getPendingOutboxRefs();
  if (!available || refs.size === 0) return serverEntries;

  let dexieLedger: LedgerEntry[] = localCandidates;
  try {
    if (localCandidates.length === 0 && db?.ledger && typeof db.ledger.toArray === 'function') {
      dexieLedger = await db.ledger.toArray();
    }
  } catch {
    /* ignore */
  }

  const seen = new Set(serverEntries.map(l => String(l.id)));
  const pendingLocals = dexieLedger.filter(
    l =>
      l?.id &&
      !seen.has(String(l.id)) &&
      (refs.has(String(l.id)) || (l.documentRef ? refs.has(String(l.documentRef)) : false))
  );
  if (pendingLocals.length === 0) return serverEntries;

  const merged = [...pendingLocals, ...serverEntries];
  merged.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return merged.length > 1000 ? merged.slice(0, 1000) : merged;
}
