

===== FILE: src/core/sync/syncEngine.ts (120 lines) =====
```typescript
import { db } from '../../db/database';
import { logger } from '../../shared/utils/logger';
import { flushOutbox } from '../../db/outbox';

class SyncEngine {
  private isRunning = false;
  private isSyncing = false;
  private intervalId: unknown = null;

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
        const out: unknown = {};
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
      return Object.prototype.hasOwnProperty.call(idMap, obj as unknown)
        ? idMap[obj as unknown]
        : obj;
    };

    const touches = (record: unknown) => {
      const s = JSON.stringify(record);
      return tmpIds.some(t => s.includes(t));
    };

    try {
      await db.transaction(
        'rw',
        [db.products, db.customers, db.documents, db.purchase_orders, db.supplier_invoices],
        async () => {
          for (const [tmpId, finalId] of Object.entries(idMap)) {
            const p = await db.products.get(tmpId as unknown);
            if (p) {
              await db.products.delete(tmpId as unknown);
              p.id = finalId as number;
              await db.products.put(p);
            }
            const c = await db.customers.get(tmpId as unknown);
            if (c) {
              await db.customers.delete(tmpId as unknown);
              c.id = finalId as number;
              await db.customers.put(c);
            }
          }
          const [docs, pos, invs] = await Promise.all([
            db.documents.toArray(),
            db.purchase_orders.toArray(),
            db.supplier_invoices.toArray(),
          ]);
          for (const d of docs) if (touches(d)) await db.documents.put(deepRewrite(d));
          for (const p of pos) if (touches(p)) await db.purchase_orders.put(deepRewrite(p));
          for (const i of invs) if (touches(i)) await db.supplier_invoices.put(deepRewrite(i));
        }
      );
    } catch (err) {
      logger.error('reconcileIds failed:', err);
    }
  }
}

export const syncEngine = new SyncEngine();

```
