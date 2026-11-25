import { db } from '../../db/database';
import { flushOutbox } from '../../db/outbox';
import { logger } from '../../shared/utils/logger';
import { useStore } from '../../store/useStore';
import {
  parseCustomer,
  parseDocument,
  parseSupplier,
  parseLoan,
  parseFixedAsset,
} from '../../shared/utils/parseProduct';
import type { Customer, ErpDocument, Product } from '../../shared/types';
import type { FixedAsset, Loan } from '../../shared/types/treasury';
import type { Supplier } from '../../data/procurementTypes';

function resolveEntityId(val: string | number): string | number {
  if (typeof val === 'number') return val;
  return /^\d+$/.test(String(val)) ? Number(val) : val;
}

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

  // Reconcile Offline IDs with Server IDs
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
        if (tmpIds.some(t => obj.includes(t))) {
          if (looksLikeJson(obj)) {
            try {
              return JSON.stringify(deepRewrite(JSON.parse(obj)));
            } catch {
              // fallback to string replace below
            }
          }
          let rewritten = obj;
          for (const [tId, finalId] of Object.entries(idMap)) {
            if (rewritten.includes(tId)) {
              rewritten = rewritten.replaceAll(tId, String(finalId));
            }
          }
          return rewritten;
        }
        return obj;
      }
      return obj;
    };

    const touches = (record: unknown): boolean => {
      if (record === null || record === undefined) return false;
      if (typeof record === 'string') return tmpIds.some(t => record.includes(t));
      if (typeof record === 'object') {
        const r = record as Record<string, string | number | boolean | null | undefined>;
        for (const t of tmpIds) {
          if (
            r.id === t ||
            r.documentRef === t ||
            r.customerId === t ||
            r.supplierId === t ||
            r.productId === t ||
            r.reference === t
          ) {
            return true;
          }
        }
      }
      const s = JSON.stringify(record);
      return tmpIds.some(t => s.includes(t));
    };

    try {
      const optionalTables = [
        db.transactions,
        db.ledger,
        db.heldCarts,
        db.fixedAssets,
        db.loans,
        db.expenses,
        db.expenseTemplates,
        db.outbox,
      ].filter(t => Boolean(t));

      const txTables = [
        db.products,
        db.customers,
        db.suppliers,
        db.documents,
        db.purchase_orders,
        db.supplier_invoices,
        ...optionalTables,
      ];

      await db.transaction('rw', txTables, async () => {
        for (const [tmpId, rawFinalId] of Object.entries(idMap)) {
          const numericTmpId = Number(tmpId);
          const lookupKey = (Number.isInteger(numericTmpId) ? numericTmpId : tmpId) as number;
          const resolvedId = resolveEntityId(rawFinalId);

          const p = await db.products.get(lookupKey);
          if (p) {
            await db.products.delete(lookupKey);
            (p as { id?: string | number }).id = resolvedId;
            await db.products.put(p);
          }

          const c = await db.customers.get(lookupKey);
          if (c) {
            await db.customers.delete(lookupKey);
            (c as { id?: string | number }).id = resolvedId;
            await db.customers.put(c);
          }

          const s = await db.suppliers.get(lookupKey);
          if (s) {
            await db.suppliers.delete(lookupKey);
            (s as { id?: string | number }).id = resolvedId;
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

        if (db.transactions && typeof db.transactions.toArray === 'function') {
          const txs = await db.transactions.toArray();
          for (const tx of txs)
            if (touches(tx)) await db.transactions.put(deepRewrite(tx) as typeof tx);
        }
        if (db.ledger && typeof db.ledger.toArray === 'function') {
          const led = await db.ledger.toArray();
          for (const row of led)
            if (touches(row)) await db.ledger.put(deepRewrite(row) as typeof row);
        }
        if (db.heldCarts && typeof db.heldCarts.toArray === 'function') {
          const carts = await db.heldCarts.toArray();
          for (const hc of carts)
            if (touches(hc)) await db.heldCarts.put(deepRewrite(hc) as typeof hc);
        }
        if (db.fixedAssets && typeof db.fixedAssets.toArray === 'function') {
          const assets = await db.fixedAssets.toArray();
          for (const a of assets)
            if (touches(a)) await db.fixedAssets.put(deepRewrite(a) as typeof a);
        }
        if (db.loans && typeof db.loans.toArray === 'function') {
          const loans = await db.loans.toArray();
          for (const l of loans) if (touches(l)) await db.loans.put(deepRewrite(l) as typeof l);
        }
        if (db.expenses && typeof db.expenses.toArray === 'function') {
          const exps = await db.expenses.toArray();
          for (const ex of exps)
            if (touches(ex)) await db.expenses.put(deepRewrite(ex) as typeof ex);
        }
        if (db.expenseTemplates && typeof db.expenseTemplates.toArray === 'function') {
          const tpls = await db.expenseTemplates.toArray();
          for (const tp of tpls)
            if (touches(tp)) await db.expenseTemplates.put(deepRewrite(tp) as typeof tp);
        }

        if (db.outbox && typeof db.outbox.toArray === 'function') {
          const queued = await db.outbox.toArray();
          for (const ob of queued) {
            if (touches(ob)) {
              await db.outbox.put(deepRewrite(ob) as typeof ob);
            }
          }
        }
      });

      // Keep in-memory Zustand state aligned with rewritten IDs
      try {
        const state = useStore.getState();
        if (state && typeof useStore.setState === 'function') {
          const rewriteList = <T>(list: T[] | undefined): T[] => {
            if (!Array.isArray(list)) return [];
            const rewritten = list.map(entry =>
              touches(entry) ? (deepRewrite(entry) as T) : entry
            );
            const seenIdxById = new Map<string, number>();
            const dedupedList: T[] = [];
            for (const item of rewritten) {
              const idVal =
                item && typeof item === 'object' && 'id' in item
                  ? String((item as { id?: string | number }).id)
                  : '';
              if (idVal && seenIdxById.has(idVal)) {
                dedupedList[seenIdxById.get(idVal)!] = item;
              } else {
                if (idVal) seenIdxById.set(idVal, dedupedList.length);
                dedupedList.push(item);
              }
            }
            return dedupedList;
          };

          const hasAnyTmp = (list: unknown[] | undefined): boolean => {
            if (!Array.isArray(list) || list.length === 0) return false;
            return list.some(item => touches(item));
          };

          useStore.setState({
            products: hasAnyTmp(state.products) ? rewriteList(state.products) : state.products,
            customers: hasAnyTmp(state.customers) ? rewriteList(state.customers) : state.customers,
            suppliers: hasAnyTmp(state.suppliers) ? rewriteList(state.suppliers) : state.suppliers,
            documents: hasAnyTmp(state.documents) ? rewriteList(state.documents) : state.documents,
            purchaseOrders: hasAnyTmp(state.purchaseOrders)
              ? rewriteList(state.purchaseOrders)
              : state.purchaseOrders,
            supplierInvoices: hasAnyTmp(state.supplierInvoices)
              ? rewriteList(state.supplierInvoices)
              : state.supplierInvoices,
            transactions: hasAnyTmp(state.transactions)
              ? rewriteList(state.transactions)
              : state.transactions,
            ledger: hasAnyTmp(state.ledger) ? rewriteList(state.ledger) : state.ledger,
            heldCarts: hasAnyTmp(state.heldCarts) ? rewriteList(state.heldCarts) : state.heldCarts,
            fixedAssets: hasAnyTmp(state.fixedAssets)
              ? rewriteList(state.fixedAssets)
              : state.fixedAssets,
            loans: hasAnyTmp(state.loans) ? rewriteList(state.loans) : state.loans,
            expenses: hasAnyTmp(state.expenses) ? rewriteList(state.expenses) : state.expenses,
            expenseTemplates: hasAnyTmp(state.expenseTemplates)
              ? rewriteList(state.expenseTemplates)
              : state.expenseTemplates,
          });
        }
      } catch {
        // Ignore store sync failure in isolated DB unit tests
      }
    } catch (err) {
      logger.error('reconcileIds failed:', err);
    }
  }

  async reconcileProductsFromResponse(responseData: {
    product?: Record<string, unknown>;
    products?: Record<string, unknown>[];
    restockedProducts?: Record<string, unknown>[];
  }): Promise<void> {
    const rawList: Record<string, unknown>[] = [];
    if (responseData.product && typeof responseData.product === 'object') {
      rawList.push(responseData.product);
    }
    if (Array.isArray(responseData.products)) {
      rawList.push(...responseData.products);
    }
    if (Array.isArray(responseData.restockedProducts)) {
      rawList.push(...responseData.restockedProducts);
    }
    if (rawList.length === 0) return;

    try {
      await useStore.getState().updateProductsDelta(rawList as Partial<Product>[]);
    } catch {
      // Ignore in isolated unit test environments without store initialization
    }
  }

  async reconcileCustomer(rawCustomer: unknown): Promise<void> {
    if (!rawCustomer || typeof rawCustomer !== 'object') return;
    const customer = parseCustomer(rawCustomer);
    if (!customer.id) return;
    if (db.customers && typeof db.customers.put === 'function') {
      await db.customers.put(customer as never);
    }
    const state = useStore.getState();
    if (typeof state.setCustomers === 'function') {
      await state.setCustomers((prev: Customer[]) => {
        const idx = prev.findIndex(c => String(c.id) === String(customer.id));
        if (idx === -1) return [...prev, customer];
        const next = [...prev];
        next[idx] = customer;
        return next;
      });
    }
  }

  async reconcileSupplier(rawSupplier: unknown): Promise<void> {
    if (!rawSupplier || typeof rawSupplier !== 'object') return;
    const sup = parseSupplier(rawSupplier);
    if (!sup.id) return;
    if (db.suppliers && typeof db.suppliers.put === 'function') {
      await db.suppliers.put(sup as never);
    }
    const state = useStore.getState();
    if (typeof state.setSuppliers === 'function') {
      await state.setSuppliers((prev: Supplier[]) => {
        const idx = prev.findIndex(s => String(s.id) === String(sup.id));
        if (idx === -1) return [...prev, sup];
        const next = [...prev];
        next[idx] = sup;
        return next;
      });
    }
  }

  async reconcileDocument(authoritativeDoc: unknown): Promise<void> {
    if (!authoritativeDoc || typeof authoritativeDoc !== 'object') return;
    const doc = parseDocument(authoritativeDoc);
    await db.documents.put(doc as never);
    const state = useStore.getState();
    await state.setDocuments((prev: ErpDocument[]) => {
      const idx = prev.findIndex(d => String(d.id) === String(doc.id));
      if (idx === -1) return [doc, ...prev];
      const next = [...prev];
      next[idx] = doc;
      return next;
    });
  }

  async reconcileLoan(rawLoan: unknown): Promise<void> {
    if (!rawLoan || typeof rawLoan !== 'object') return;
    const loan = parseLoan(rawLoan);
    if (!loan.id) return;
    if (db.loans && typeof db.loans.put === 'function') {
      await db.loans.put(loan as never);
    }
    const state = useStore.getState();
    if (typeof state.setLoans === 'function') {
      await state.setLoans((prev: Loan[]) => {
        const idx = prev.findIndex(l => String(l.id) === String(loan.id));
        if (idx === -1) return [...prev, loan];
        const next = [...prev];
        next[idx] = loan;
        return next;
      });
    }
  }

  async reconcileFixedAsset(rawAsset: unknown): Promise<void> {
    if (!rawAsset || typeof rawAsset !== 'object') return;
    const asset = parseFixedAsset(rawAsset);
    if (!asset.id) return;
    if (db.fixedAssets && typeof db.fixedAssets.put === 'function') {
      await db.fixedAssets.put(asset as never);
    }
    const state = useStore.getState();
    if (typeof state.setFixedAssets === 'function') {
      await state.setFixedAssets((prev: FixedAsset[]) => {
        const idx = prev.findIndex(a => String(a.id) === String(asset.id));
        if (idx === -1) return [...prev, asset];
        const next = [...prev];
        next[idx] = asset;
        return next;
      });
    }
  }

  async reconcileFixedAssetsBatch(rawAssets: unknown[]): Promise<void> {
    if (!Array.isArray(rawAssets) || rawAssets.length === 0) return;
    const parsedList = rawAssets.map(parseFixedAsset).filter(a => Boolean(a.id));
    if (parsedList.length === 0) return;
    const byId = new Map(parsedList.map(a => [String(a.id), a]));
    if (db.fixedAssets && typeof db.fixedAssets.bulkPut === 'function') {
      await db.fixedAssets.bulkPut(parsedList as never[]);
    }
    const state = useStore.getState();
    if (typeof state.setFixedAssets === 'function') {
      await state.setFixedAssets((prev: FixedAsset[]) =>
        prev.map(a => byId.get(String(a.id)) ?? a)
      );
    }
  }

  async rollbackOutboxItem(item: { rollback?: unknown }): Promise<void> {
    const rollback = item.rollback as
      { type?: string; invoiceId?: string; previousDocument?: unknown } | undefined;
    if (!rollback || rollback.type !== 'cancel_invoice' || !rollback.previousDocument) return;

    const previous = parseDocument(rollback.previousDocument);
    await db.documents.put(previous as never);
    await useStore.getState().setDocuments((prev: ErpDocument[]) => {
      return prev.map(d => (String(d.id) === String(previous.id) ? previous : d));
    });
  }
}

export const syncEngine = new SyncEngine();
