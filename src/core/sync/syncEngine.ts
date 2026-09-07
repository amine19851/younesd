import { db } from '../../db/database';
import { logger } from '../../shared/utils/logger';
import { flushOutbox } from '../../db/outbox';

class SyncEngine {
  private isRunning = false;
  private isSyncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  start(intervalMs = 10000) {
    if (this.isRunning) return;
    this.isRunning = true;

    // Initial sync
    this.processQueue();

    this.intervalId = setInterval(() => {
      this.processQueue();
    }, intervalMs);

    logger.debug('🔄 SyncEngine started.');
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    logger.debug('🛑 SyncEngine stopped.');
  }

  // Check queue and sync items
  async processQueue() {
    if (this.isSyncing) return;
    this.isSyncing = true;
    try {
      await flushOutbox();
    } catch (err) {
      logger.error('❌ SyncEngine critical error during flushOutbox:', err);
    } finally {
      this.isSyncing = false;
    }
  }

  // 🔄 Reconcile Offline IDs with Server IDs
  async reconcileIds(idMap: Record<string, string | number>) {
    if (!idMap || Object.keys(idMap).length === 0) return;
    const tmpIds = Object.keys(idMap);

    const looksLikeJson = (s: string) => {
      const t = s.trim();
      return t.startsWith('{') || t.startsWith('[');
    };

    const deepRewrite = (obj: unknown): unknown => {
      if (Array.isArray(obj)) return obj.map(deepRewrite);
      if (obj !== null && typeof obj === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj)) out[k] = deepRewrite(v);
        return out;
      }
      if (typeof obj === 'string') {
        if (Object.prototype.hasOwnProperty.call(idMap, obj)) return idMap[obj];
        if (tmpIds.some(t => obj.includes(t)) && looksLikeJson(obj)) {
          try {
            return JSON.stringify(deepRewrite(JSON.parse(obj)));
          } catch {
            return obj;
          }
        }
        return obj;
      }
      return obj;
    };

    const touches = (record: unknown) => {
      const s = JSON.stringify(record);
      return tmpIds.some(t => s.includes(t));
    };

    try {
      await db.transaction(
        'rw',
        [
          db.products,
          db.customers,
          db.suppliers,
          db.documents,
          db.purchase_orders,
          db.supplier_invoices,
        ],
        async () => {
          for (const [tmpId, finalId] of Object.entries(idMap)) {
            const numericTmpId = Number(tmpId);
            const productKey = (Number.isInteger(numericTmpId) ? numericTmpId : tmpId) as number;
            const customerKey = (Number.isInteger(numericTmpId) ? numericTmpId : tmpId) as number;

            const p = await db.products.get(productKey);
            if (p) {
              await db.products.delete(productKey);
              p.id = Number(finalId);
              await db.products.put(p);
            }
            const c = await db.customers.get(customerKey);
            if (c) {
              await db.customers.delete(customerKey);
              c.id = Number(finalId);
              await db.customers.put(c);
            }

            // Suppliers could be string or number IDs depending on generation
            const supplierKey = (Number.isInteger(numericTmpId) ? numericTmpId : tmpId) as number;
            const s = await db.suppliers.get(supplierKey);
            if (s) {
              await db.suppliers.delete(supplierKey);
              (s as { id?: string | number }).id = finalId;
              await db.suppliers.put(s);
            }
          }
          const [docs, pos, invs, sups] = await Promise.all([
            db.documents.toArray(),
            db.purchase_orders.toArray(),
            db.supplier_invoices.toArray(),
            db.suppliers.toArray(),
          ]);
          for (const d of docs) if (touches(d)) await db.documents.put(deepRewrite(d) as typeof d);
          for (const p of pos)
            if (touches(p)) await db.purchase_orders.put(deepRewrite(p) as typeof p);
          for (const i of invs)
            if (touches(i)) await db.supplier_invoices.put(deepRewrite(i) as typeof i);
          for (const s of sups) if (touches(s)) await db.suppliers.put(deepRewrite(s) as typeof s);
        }
      );
    } catch (err) {
      logger.error('reconcileIds failed:', err);
    }
  }

  async reconcileDocument(authoritativeDoc: unknown): Promise<void> {
    const { db: database } = await import('../../db/database');
    const { useStore } = await import('../../store/useStore');
    const { parseDocument } = await import('../../shared/utils/parseProduct');

    if (!authoritativeDoc || typeof authoritativeDoc !== 'object') return;
    const doc = parseDocument(authoritativeDoc as never);
    await database.documents.put(doc);
    const state = useStore.getState();
    await state.setDocuments(prev => {
      type ErpDocument = import('../../shared/types').ErpDocument;
      const docs = prev as ErpDocument[];
      const idx = docs.findIndex(d => String(d.id) === String(doc.id));
      if (idx === -1) return [doc, ...docs] as never[];
      const next = [...docs];
      next[idx] = doc as never;
      return next as never[];
    });
  }

  async rollbackOutboxItem(item: { rollback?: unknown }): Promise<void> {
    const rollback = item.rollback as
      { type?: string; invoiceId?: string; previousDocument?: unknown } | undefined;
    if (!rollback || rollback.type !== 'cancel_invoice' || !rollback.previousDocument) return;

    const { db: database } = await import('../../db/database');
    const { useStore } = await import('../../store/useStore');
    const { parseDocument } = await import('../../shared/utils/parseProduct');

    const previous = parseDocument(rollback.previousDocument as never);
    await database.documents.put(previous);
    await useStore.getState().setDocuments(prev => {
      type ErpDocument = import('../../shared/types').ErpDocument;
      const docs = prev as ErpDocument[];
      return docs.map(d => (String(d.id) === String(previous.id) ? previous : d)) as never[];
    });
  }
}

export const syncEngine = new SyncEngine();
