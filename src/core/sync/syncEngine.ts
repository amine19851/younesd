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

    const tmpIdSet = new Set(tmpIds);
    const touches = (record: unknown, depth = 0): boolean => {
      if (record === null || record === undefined || depth > 5) return false;
      if (typeof record === 'string') {
        if (tmpIdSet.has(record)) return true;
        // Substring check needed for endpoint URLs or embedded JSON strings
        return record.includes('/') || record.startsWith('{') || record.startsWith('[')
          ? tmpIds.some(t => record.includes(t))
          : false;
      }
      if (Array.isArray(record)) {
        return record.some(item => touches(item, depth + 1));
      }
      if (typeof record === 'object') {
        const r = record as Record<string, unknown>;
        for (const v of Object.values(r)) {
          if (touches(v, depth + 1)) return true;
        }
      }
      return false;
    };

    const rewriteTableRows = async <T extends { id?: string | number }>(
      table:
        | {
            toArray?: () => Promise<T[]>;
            put?: (item: T) => Promise<unknown>;
            delete?: (key: never) => Promise<unknown>;
          }
        | undefined
    ) => {
      if (!table || typeof table.toArray !== 'function' || typeof table.put !== 'function') return;
      const rows = await table.toArray();
      for (const row of rows) {
        if (!touches(row)) continue;
        const oldId = row?.id;
        const rewritten = deepRewrite(row) as T;
        const newId = rewritten?.id;
        if (
          oldId !== undefined &&
          newId !== undefined &&
          String(oldId) !== String(newId) &&
          typeof table.delete === 'function'
        ) {
          await table.delete(oldId as never);
        }
        await table.put(rewritten);
      }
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

        await rewriteTableRows(db.documents as never);
        await rewriteTableRows(db.purchase_orders as never);
        await rewriteTableRows(db.supplier_invoices as never);
        await rewriteTableRows(db.suppliers as never);
        await rewriteTableRows(db.transactions as never);
        await rewriteTableRows(db.ledger as never);
        await rewriteTableRows(db.heldCarts as never);
        await rewriteTableRows(db.fixedAssets as never);
        await rewriteTableRows(db.loans as never);
        await rewriteTableRows(db.expenses as never);
        await rewriteTableRows(db.expenseTemplates as never);
        await rewriteTableRows(db.outbox as never);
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
    const rawDoc = authoritativeDoc as { clientDocId?: string };
    const clientDocId = typeof rawDoc.clientDocId === 'string' ? rawDoc.clientDocId : undefined;
    const doc = parseDocument(authoritativeDoc);
    if (
      clientDocId &&
      clientDocId !== doc.id &&
      db.documents &&
      typeof db.documents.delete === 'function'
    ) {
      await db.documents.delete(clientDocId as never);
    }
    await db.documents.put({ ...doc, pendingSync: false } as never);
    const state = useStore.getState();
    await state.setDocuments((prev: ErpDocument[]) => {
      const next = prev.filter(
        d => !(clientDocId && clientDocId !== doc.id && String(d.id) === String(clientDocId))
      );
      const idx = next.findIndex(d => String(d.id) === String(doc.id));
      if (idx === -1) return [{ ...doc, pendingSync: false }, ...next];
      const updated = [...next];
      updated[idx] = { ...doc, pendingSync: false };
      return updated;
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
      | {
          type?: string;
          invoiceId?: string;
          previousDocument?: unknown;
          clientDocId?: string;
          clientCustomerId?: string | number;
          clientProductId?: string | number;
          previousCustomer?: Customer | null;
          previousProduct?: Product;
          productRollbacks?: Array<{
            id: string | number;
            previousShopStock: number;
            previousProduct?: Partial<Product>;
          }>;
        }
      | undefined;
    if (!rollback) return;

    if (rollback.type === 'product_create_optimistic' && rollback.clientProductId != null) {
      const resolvedProductId = resolveEntityId(rollback.clientProductId);
      if (db.products && typeof db.products.delete === 'function') {
        await db.products.delete(resolvedProductId as never).catch(() => {});
        if (String(resolvedProductId) !== String(rollback.clientProductId)) {
          await db.products.delete(rollback.clientProductId as never).catch(() => {});
        }
      }
      const state = useStore.getState();
      if (typeof state.removeProduct === 'function') {
        await state.removeProduct(rollback.clientProductId).catch(() => {});
      } else if (typeof state.setProducts === 'function') {
        await state.setProducts((prev: Product[]) =>
          prev.filter(
            p =>
              String(p.id) !== String(resolvedProductId) &&
              String(p.id) !== String(rollback.clientProductId)
          )
        );
      }
      return;
    }

    if (rollback.type === 'customer_create_optimistic' && rollback.clientCustomerId != null) {
      const resolvedCustomerId = resolveEntityId(rollback.clientCustomerId);
      if (db.customers && typeof db.customers.delete === 'function') {
        await db.customers.delete(resolvedCustomerId as never).catch(() => {});
        if (String(resolvedCustomerId) !== String(rollback.clientCustomerId)) {
          await db.customers.delete(rollback.clientCustomerId as never).catch(() => {});
        }
      }
      const state = useStore.getState();
      if (typeof state.setCustomers === 'function') {
        await state.setCustomers((prev: Customer[]) =>
          prev.filter(
            c =>
              String(c.id) !== String(resolvedCustomerId) &&
              String(c.id) !== String(rollback.clientCustomerId)
          )
        );
      }
      return;
    }

    if (rollback.type === 'product_update_optimistic' && rollback.previousProduct) {
      const state = useStore.getState();
      if (typeof state.updateProductsDelta === 'function') {
        await state.updateProductsDelta([rollback.previousProduct]).catch(() => {});
      }
      return;
    }

    if (rollback.type === 'cancel_invoice' && rollback.previousDocument) {
      const previous = parseDocument(rollback.previousDocument);
      await db.documents.put(previous as never);
      await useStore.getState().setDocuments((prev: ErpDocument[]) => {
        return prev.map(d => (String(d.id) === String(previous.id) ? previous : d));
      });
      return;
    }

    if (rollback.type === 'checkout_optimistic') {
      const { clientDocId, previousCustomer, productRollbacks } = rollback;
      if (clientDocId) {
        if (db.documents && typeof db.documents.delete === 'function') {
          await db.documents.delete(clientDocId as never);
        }
        if (db.ledger && typeof db.ledger.where === 'function') {
          await db.ledger
            .where('documentRef')
            .equals(clientDocId)
            .delete()
            .catch(() => {});
        }
      }

      const state = useStore.getState();
      if (clientDocId && typeof state.setDocuments === 'function') {
        await state.setDocuments((prev: ErpDocument[]) =>
          prev.filter(d => String(d.id) !== String(clientDocId))
        );
      }
      if (clientDocId && typeof state.setLedger === 'function') {
        await state.setLedger(prev =>
          prev.filter(entry => String(entry.documentRef) !== String(clientDocId))
        );
      }
      if (previousCustomer && previousCustomer.id) {
        const restoredCustomer = parseCustomer(previousCustomer);
        if (db.customers && typeof db.customers.put === 'function') {
          await db.customers.put(restoredCustomer as never);
        }
        if (typeof state.setCustomers === 'function') {
          await state.setCustomers((prev: Customer[]) =>
            prev.map(c => (String(c.id) === String(restoredCustomer.id) ? restoredCustomer : c))
          );
        }
      }
      if (Array.isArray(productRollbacks) && productRollbacks.length > 0) {
        if (typeof state.updateProductsDelta === 'function') {
          const restoredProducts: Partial<Product>[] = [];
          for (const r of productRollbacks) {
            const resolvedId = resolveEntityId(r.id);
            const inMemory = Array.isArray(state.products)
              ? state.products.find(
                  p => String(p.id) === String(resolvedId) || String(p.id) === String(r.id)
                )
              : undefined;
            const inDexie =
              !inMemory && typeof db.products?.get === 'function'
                ? ((await db.products.get(resolvedId as never).catch(() => undefined)) ??
                  (resolvedId !== r.id
                    ? await db.products.get(r.id as never).catch(() => undefined)
                    : undefined))
                : undefined;
            const baseProduct =
              r.previousProduct &&
              typeof r.previousProduct === 'object' &&
              (r.previousProduct.name || r.previousProduct.barcode)
                ? r.previousProduct
                : inMemory || inDexie;

            if (baseProduct) {
              restoredProducts.push({
                ...baseProduct,
                id: resolvedId,
                shopStock: r.previousShopStock,
              });
            } else {
              logger.warn(
                `[SYNC] Skipping stock rollback for product ${String(resolvedId)}: base record missing from snapshot/store/Dexie`
              );
            }
          }
          if (restoredProducts.length > 0) {
            await state.updateProductsDelta(restoredProducts).catch(() => {});
          }
        }
      }
    }
  }
}

export const syncEngine = new SyncEngine();
