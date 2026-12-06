import { logger } from '../shared/utils/logger';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useStore, type AppState } from '../store/useStore';
import type { Customer, ErpDocument, LedgerEntry, Product } from '../shared/types';
import type { Expense, ExpenseTemplate, FixedAsset, Loan } from '../shared/types/treasury';
import type { PurchaseOrder, Supplier, SupplierInvoice } from '../data/procurementTypes';
import { parseProduct, parseCustomer } from '../shared/utils/parseProduct';
import { parseSettings } from '../modules/Settings/parseSettings';
import { reconcileProducts, reconcileCustomers } from '../db/reconcile';
import { db } from '../db/database';
import { flushOutbox } from '../db/outbox';
import { getApiBase, getApiToken } from '../api/client';
import toast from 'react-hot-toast';

type TreasuryBootstrap = {
  assets?: FixedAsset[];
  loans?: Loan[];
  expenses?: Expense[];
  templates?: ExpenseTemplate[];
};

type TreasuryDeltaPayload =
  | {
      type: 'asset' | 'loan' | 'expense' | 'expense_template';
      data: FixedAsset | Loan | Expense | ExpenseTemplate;
    }
  | {
      type: 'depreciation_batch';
      data: {
        date?: string;
        totalDepreciationAmount?: number;
        count?: number;
        assets?: FixedAsset[];
      };
    }
  | { type: 'expense_template_deleted'; data: { id: string } };

type DeltaPayload<T> = { upsert?: T[]; deletedIds?: Array<string | number> };
type HasId = { id: string | number };
type SyncCursor = { since?: string; lastId?: string | number };

const MAX_SYNC_PAGES = 50;

async function fetchSyncResourcePages<T>(
  baseUrl: string,
  path: string,
  initialSince: string,
  headers: HeadersInit,
  dataKey: string
): Promise<{ items: T[]; deletedIds: Array<string | number>; serverTime?: string }> {
  const items: T[] = [];
  const deletedIds: Array<string | number> = [];
  let cursorSince = initialSince;
  let cursorLastId: string | number | '' = '';
  let latestServerTime: string | undefined;

  for (let page = 0; page < MAX_SYNC_PAGES; page++) {
    const params = new URLSearchParams({ since: cursorSince, limit: '500' });
    if (cursorLastId !== '' && cursorLastId !== 0) {
      params.set('last_id', String(cursorLastId));
    }
    const res = await fetch(`${baseUrl}${path}?${params.toString()}`, {
      headers,
      credentials: 'include',
    });
    if (!res?.ok) break;
    const data = (await res.json()) as Record<string, unknown>;
    if (typeof data.serverTime === 'string' && data.serverTime) {
      latestServerTime = data.serverTime;
    }
    const pageItems = data[dataKey];
    if (Array.isArray(pageItems)) {
      items.push(...(pageItems as T[]));
    }
    if (Array.isArray(data.deletedIds)) {
      deletedIds.push(...(data.deletedIds as Array<string | number>));
    }
    const nextCursor = data.nextCursor as SyncCursor | undefined;
    if (
      data.hasMore !== true ||
      !nextCursor ||
      typeof nextCursor.since !== 'string' ||
      (nextCursor.since === cursorSince && String(nextCursor.lastId ?? '') === String(cursorLastId))
    ) {
      break;
    }
    cursorSince = nextCursor.since;
    cursorLastId = nextCursor.lastId ?? '';
  }

  return { items, deletedIds, serverTime: latestServerTime };
}

export const useRealtimeSync = (serverIp: string, isAuthenticated: boolean) => {
  const userRole = useStore((state: AppState) => state.currentUser?.role?.name || '');
  const updateProductsDelta = useStore((state: AppState) => state.updateProductsDelta);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const mergeLedgerDelta = useStore((state: AppState) => state.mergeLedgerDelta);
  const setProducts = useStore((state: AppState) => state.setProducts);
  const removeProduct = useStore((state: AppState) => state.removeProduct);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const mergeCustomersDelta = useStore((state: AppState) => state.mergeCustomersDelta);
  const setSuppliers = useStore((state: AppState) => state.setSuppliers);
  const mergeSuppliersDelta = useStore((state: AppState) => state.mergeSuppliersDelta);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const mergeDocumentsDelta = useStore((state: AppState) => state.mergeDocumentsDelta);
  const setPurchaseOrders = useStore((state: AppState) => state.setPurchaseOrders);
  const upsertPurchaseOrder = useStore((state: AppState) => state.upsertPurchaseOrder);
  const setSupplierInvoices = useStore((state: AppState) => state.setSupplierInvoices);
  const upsertSupplierInvoice = useStore((state: AppState) => state.upsertSupplierInvoice);
  const setFixedAssets = useStore((state: AppState) => state.setFixedAssets);
  const setLoans = useStore((state: AppState) => state.setLoans);
  const setExpenses = useStore((state: AppState) => state.setExpenses);
  const setExpenseTemplates = useStore((state: AppState) => state.setExpenseTemplates);
  const updateSettings = useStore((state: AppState) => state.updateSettings);
  const triggerSyncUpdate = useStore((state: AppState) => state.triggerSyncUpdate);

  useEffect(() => {
    if (!serverIp || !isAuthenticated) return;

    const isCashierOnly = userRole === 'cashier';
    const isAdminOnly = userRole === 'admin';
    let lastSyncCursor = '';
    let hasBootstrappedSession = false;
    let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;

    const runDeltaSyncCatchup = async (headers: HeadersInit) => {
      if (!lastSyncCursor) return;
      const baseUrl = getApiBase();
      const [prodDelta, suppDelta, custDelta, docDelta, ledDelta] = await Promise.all([
        fetchSyncResourcePages<Product>(
          baseUrl,
          '/api/sync/products',
          lastSyncCursor,
          headers,
          'products'
        ),
        !isCashierOnly
          ? fetchSyncResourcePages<Supplier>(
              baseUrl,
              '/api/sync/suppliers',
              lastSyncCursor,
              headers,
              'suppliers'
            )
          : Promise.resolve(null),
        fetchSyncResourcePages<Customer>(
          baseUrl,
          '/api/sync/customers',
          lastSyncCursor,
          headers,
          'customers'
        ),
        !isCashierOnly
          ? fetchSyncResourcePages<ErpDocument>(
              baseUrl,
              '/api/sync/documents',
              lastSyncCursor,
              headers,
              'documents'
            )
          : Promise.resolve(null),
        isAdminOnly
          ? fetchSyncResourcePages<LedgerEntry>(
              baseUrl,
              '/api/sync/ledger',
              lastSyncCursor,
              headers,
              'ledger'
            )
          : Promise.resolve(null),
      ]);
      if (prodDelta.items.length > 0 || prodDelta.deletedIds.length > 0) {
        await updateProductsDelta(prodDelta.items, prodDelta.deletedIds);
      }
      const latestServerTime = [
        prodDelta.serverTime,
        suppDelta?.serverTime,
        custDelta.serverTime,
        docDelta?.serverTime,
        ledDelta?.serverTime,
      ]
        .filter((t): t is string => Boolean(t && typeof t === 'string'))
        .sort()
        .pop();
      if (latestServerTime) {
        lastSyncCursor = latestServerTime;
      }
      if (suppDelta && (suppDelta.items.length > 0 || suppDelta.deletedIds.length > 0)) {
        await mergeSuppliersDelta(suppDelta.items, suppDelta.deletedIds);
      }
      if (custDelta.items.length > 0 || custDelta.deletedIds.length > 0) {
        await mergeCustomersDelta(custDelta.items, custDelta.deletedIds);
      }
      if (docDelta && docDelta.items.length > 0) {
        await mergeDocumentsDelta(docDelta.items);
      }
      if (ledDelta && ledDelta.items.length > 0) {
        await mergeLedgerDelta(ledDelta.items);
      }
    };

    const pullIncrementalResource = async (
      resource: 'products' | 'customers' | 'documents',
      headers: HeadersInit
    ): Promise<boolean> => {
      if (!lastSyncCursor) return false;
      const baseUrl = getApiBase();
      if (resource === 'products') {
        const delta = await fetchSyncResourcePages<Product>(
          baseUrl,
          '/api/sync/products',
          lastSyncCursor,
          headers,
          'products'
        );
        if (delta.items.length > 0 || delta.deletedIds.length > 0) {
          await updateProductsDelta(delta.items, delta.deletedIds);
        }
        if (delta.serverTime) lastSyncCursor = delta.serverTime;
        return true;
      }
      if (resource === 'customers') {
        const delta = await fetchSyncResourcePages<Customer>(
          baseUrl,
          '/api/sync/customers',
          lastSyncCursor,
          headers,
          'customers'
        );
        if (delta.items.length > 0 || delta.deletedIds.length > 0) {
          await mergeCustomersDelta(delta.items, delta.deletedIds);
        }
        if (delta.serverTime) lastSyncCursor = delta.serverTime;
        return true;
      }
      const delta = await fetchSyncResourcePages<ErpDocument>(
        baseUrl,
        '/api/sync/documents',
        lastSyncCursor,
        headers,
        'documents'
      );
      if (delta.items.length > 0) {
        await mergeDocumentsDelta(delta.items);
      }
      if (delta.serverTime) lastSyncCursor = delta.serverTime;
      return true;
    };

    const scheduleSyncTrigger = () => {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      syncDebounceTimer = setTimeout(() => {
        syncDebounceTimer = null;
        triggerSyncUpdate();
      }, 250);
    };

    const socket = io(getApiBase(), {
      withCredentials: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
      auth: { token: getApiToken() },
    });

    socket.on('connect', async () => {
      logger.debug('⚡ متصل بمحرك المزامنة اللحظية (Delta Sync Active)');

      try {
        const token = getApiToken();
        const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};

        if (lastSyncCursor) {
          await runDeltaSyncCatchup(headers);
        } else {
          let healthServerTime: string | undefined;
          const healthRes = await fetch(getApiBase() + '/api/health', {
            headers,
            credentials: 'include',
          }).catch(() => null);
          if (healthRes && healthRes.ok) {
            const hData = (await healthRes.json().catch(() => null)) as {
              serverTime?: string;
            } | null;
            if (hData?.serverTime) healthServerTime = hData.serverTime;
          }
          lastSyncCursor =
            healthServerTime || new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        if (isCashierOnly || hasBootstrappedSession) return;
        hasBootstrappedSession = true;

        const [assetsRes, loansRes, expRes, tplRes, suppRes, poRes, invRes] = await Promise.all([
          fetch(getApiBase() + '/api/assets', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/loans', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/expenses', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/expense-templates', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/suppliers', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/purchase-orders', {
            headers,
            credentials: 'include',
          }).catch(() => null),
          fetch(getApiBase() + '/api/supplier-invoices', {
            headers,
            credentials: 'include',
          }).catch(() => null),
        ]);

        if (assetsRes.ok) {
          const payload = (await assetsRes.json()) as TreasuryBootstrap;
          setFixedAssets(payload.assets || []);
        }
        if (loansRes.ok) {
          const payload = (await loansRes.json()) as TreasuryBootstrap;
          setLoans(payload.loans || []);
        }
        if (expRes.ok) {
          const payload = (await expRes.json()) as TreasuryBootstrap;
          setExpenses(payload.expenses || []);
        }
        if (tplRes.ok) {
          const payload = (await tplRes.json()) as TreasuryBootstrap;
          setExpenseTemplates(payload.templates || []);
        }
        if (suppRes.ok) {
          const data = (await suppRes.json()) as { suppliers?: Supplier[] };
          if (data && Array.isArray(data.suppliers)) {
            setSuppliers(data.suppliers);
          }
        }
        if (poRes && poRes.ok) {
          const data = (await poRes.json()) as { purchaseOrders?: PurchaseOrder[] };
          if (data && Array.isArray(data.purchaseOrders)) {
            await setPurchaseOrders(data.purchaseOrders);
          }
        }
        if (invRes && invRes.ok) {
          const data = (await invRes.json()) as { supplierInvoices?: SupplierInvoice[] };
          if (data && Array.isArray(data.supplierInvoices)) {
            await setSupplierInvoices(data.supplierInvoices);
          }
        }
      } catch (e: unknown) {
        logger.error('Failed to fetch initial treasury/suppliers data', e);
      }
    });

    // Reconnection Self-Healing + Outbox Flush
    socket.io.on('reconnect', async () => {
      try {
        void flushOutbox();
        const token = getApiToken();
        const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};

        if (lastSyncCursor) {
          await runDeltaSyncCatchup(headers);
        } else {
          const [healthRes, prodRes, suppRes, custRes, docRes] = await Promise.all([
            fetch(getApiBase() + '/api/health', { headers, credentials: 'include' }).catch(
              () => null
            ),
            fetch(getApiBase() + '/api/products', { headers, credentials: 'include' }),
            !isCashierOnly
              ? fetch(getApiBase() + '/api/suppliers', { headers, credentials: 'include' })
              : Promise.resolve(null),
            fetch(getApiBase() + '/api/customers', { headers, credentials: 'include' }).catch(
              () => null
            ),
            !isCashierOnly
              ? fetch(getApiBase() + '/api/documents', { headers, credentials: 'include' }).catch(
                  () => null
                )
              : Promise.resolve(null),
          ]);
          if (healthRes && healthRes.ok) {
            const hData = (await healthRes.json().catch(() => null)) as {
              serverTime?: string;
            } | null;
            if (hData?.serverTime) lastSyncCursor = hData.serverTime;
          }
          if (!lastSyncCursor) {
            lastSyncCursor = new Date().toISOString().replace('T', ' ').substring(0, 19);
          }
          if (prodRes.ok) {
            const products = (await prodRes.json()) as Product[];
            const rec = await reconcileProducts(products);
            if (rec.success) {
              await setProducts(rec.items ?? products.map(parseProduct), { persist: false });
            }
          }
          if (suppRes && suppRes.ok) {
            const data = (await suppRes.json()) as { suppliers?: Supplier[] };
            if (data && Array.isArray(data.suppliers)) {
              await setSuppliers(data.suppliers);
            }
          }
          if (custRes && custRes.ok) {
            const custData = (await custRes.json()) as Customer[] | { customers?: Customer[] };
            const custList = Array.isArray(custData)
              ? custData
              : Array.isArray(custData?.customers)
                ? custData.customers
                : [];
            const parsedCust = custList.map(parseCustomer);
            const recCust = await reconcileCustomers(parsedCust);
            if (recCust.success) {
              await setCustomers(recCust.items ?? parsedCust);
            }
          }
          if (docRes && docRes.ok) {
            const docsPayload = (await docRes.json()) as
              ErpDocument[] | { documents?: ErpDocument[] };
            const docList = Array.isArray(docsPayload)
              ? docsPayload
              : Array.isArray(docsPayload?.documents)
                ? docsPayload.documents
                : [];
            setDocuments(docList);
          }
        }

        // Phase-4: Refresh treasury entities (assets, loans, expenses, templates) on reconnect for non-cashier users
        if (!isCashierOnly) {
          const [assetsRes, loansRes, expRes, tplRes] = await Promise.all([
            fetch(getApiBase() + '/api/assets', { headers, credentials: 'include' }).catch(
              () => null
            ),
            fetch(getApiBase() + '/api/loans', { headers, credentials: 'include' }).catch(
              () => null
            ),
            fetch(getApiBase() + '/api/expenses', { headers, credentials: 'include' }).catch(
              () => null
            ),
            fetch(getApiBase() + '/api/expense-templates', {
              headers,
              credentials: 'include',
            }).catch(() => null),
          ]);
          if (assetsRes && assetsRes.ok) {
            const payload = (await assetsRes.json().catch(() => null)) as TreasuryBootstrap | null;
            if (payload && Array.isArray(payload.assets)) setFixedAssets(payload.assets);
          }
          if (loansRes && loansRes.ok) {
            const payload = (await loansRes.json().catch(() => null)) as TreasuryBootstrap | null;
            if (payload && Array.isArray(payload.loans)) setLoans(payload.loans);
          }
          if (expRes && expRes.ok) {
            const payload = (await expRes.json().catch(() => null)) as TreasuryBootstrap | null;
            if (payload && Array.isArray(payload.expenses)) setExpenses(payload.expenses);
          }
          if (tplRes && tplRes.ok) {
            const payload = (await tplRes.json().catch(() => null)) as TreasuryBootstrap | null;
            if (payload && Array.isArray(payload.templates)) setExpenseTemplates(payload.templates);
          }
        }
      } catch (err) {
        logger.error('Failed to heal state on reconnect', err);
      }
    });

    socket.io.on('reconnect_failed', () => {
      toast.error('تعذر الاتصال بالخادم — النظام يعمل في وضع Offline');
    });

    socket.on('products_delta', (changedProducts: Partial<Product>[]) => {
      if (Array.isArray(changedProducts) && changedProducts.length > 0) {
        void updateProductsDelta(changedProducts);
        scheduleSyncTrigger();
      }
    });

    socket.on('products_updated', async (payload: Product[] | { refresh?: boolean }) => {
      if (Array.isArray(payload)) {
        const rec = await reconcileProducts(payload);
        if (rec.success) {
          await setProducts(rec.items ?? payload.map(parseProduct), { persist: false });
        }
        return;
      }
      if (payload && typeof payload === 'object' && payload.refresh) {
        try {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          if (await pullIncrementalResource('products', headers)) {
            return;
          }
          const res = await fetch(getApiBase() + '/api/products', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            const products = (await res.json()) as Product[];
            const rec = await reconcileProducts(products);
            if (rec.success) {
              await setProducts(rec.items ?? products.map(parseProduct), { persist: false });
            }
          }
        } catch (err) {
          logger.error('Failed to refresh products after products_updated signal', err);
        }
      }
    });

    socket.on('products_deleted', (deletedId: string | number) => {
      void removeProduct(deletedId);
    });

    socket.on('customers_delta', (payload: DeltaPayload<Customer>) => {
      if (payload && (Array.isArray(payload.upsert) || Array.isArray(payload.deletedIds))) {
        void mergeCustomersDelta(payload.upsert || [], payload.deletedIds || []);
        scheduleSyncTrigger();
      }
    });

    socket.on('customers_deleted', (payload: { id?: string | number } | string | number) => {
      const id = typeof payload === 'object' && payload !== null ? payload.id : payload;
      if (id !== undefined && id !== null) {
        void mergeCustomersDelta([], [id]);
        scheduleSyncTrigger();
      }
    });

    socket.on('customers_updated', async (allCustomers?: Customer[]) => {
      try {
        let list = allCustomers;
        if (!Array.isArray(list)) {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          if (await pullIncrementalResource('customers', headers)) {
            return;
          }
          const res = await fetch(getApiBase() + '/api/customers', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            list = (await res.json()) as Customer[];
          }
        }
        if (Array.isArray(list)) {
          const rec = await reconcileCustomers(list);
          if (rec.success) {
            await setCustomers(rec.items ?? list.map(parseCustomer), { persist: false });
          }
        }
      } catch (err) {
        logger.error('Failed to process customers_updated event', err);
      }
    });

    socket.on('suppliers_delta', (payload: DeltaPayload<Supplier>) => {
      if (payload && (Array.isArray(payload.upsert) || Array.isArray(payload.deletedIds))) {
        void mergeSuppliersDelta(payload.upsert || [], payload.deletedIds || []);
        scheduleSyncTrigger();
      }
    });

    socket.on('suppliers_updated', (payload: unknown) => {
      if (Array.isArray(payload)) {
        void setSuppliers(payload as Supplier[]);
      } else if (
        payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as { suppliers?: Supplier[] }).suppliers)
      ) {
        void setSuppliers((payload as { suppliers: Supplier[] }).suppliers);
      }
      scheduleSyncTrigger();
    });

    socket.on('documents_delta', (payload: DeltaPayload<ErpDocument>) => {
      if (payload && Array.isArray(payload.upsert) && payload.upsert.length > 0) {
        void mergeDocumentsDelta(payload.upsert);
        scheduleSyncTrigger();
      }
    });

    socket.on('documents_updated', async (allDocs?: ErpDocument[]) => {
      if (Array.isArray(allDocs)) {
        const { mergeWithPendingDocuments } = await import('../core/sync/pendingOverlay');
        await setDocuments(await mergeWithPendingDocuments(allDocs));
        scheduleSyncTrigger();
      } else if (!isCashierOnly) {
        try {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          if (await pullIncrementalResource('documents', headers)) {
            scheduleSyncTrigger();
            return;
          }
          const res = await fetch(getApiBase() + '/api/documents', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            const docs = (await res.json()) as ErpDocument[];
            if (Array.isArray(docs)) {
              const { mergeWithPendingDocuments } = await import('../core/sync/pendingOverlay');
              await setDocuments(await mergeWithPendingDocuments(docs));
            }
          }
        } catch {
          /* ignore */
        }
        scheduleSyncTrigger();
      }
    });

    socket.on('invoice_cancelled', (payload: { invoiceId?: string; document?: ErpDocument }) => {
      if (payload?.document) {
        void mergeDocumentsDelta([payload.document]);
      } else if (payload?.invoiceId) {
        void setDocuments((prev: ErpDocument[]) =>
          prev.map(d => (d.id === payload.invoiceId ? { ...d, status: 'cancelled' } : d))
        );
      }
      window.dispatchEvent(new CustomEvent('invoice-cancelled', { detail: payload }));
      scheduleSyncTrigger();
    });

    socket.on('purchase_orders_updated', (payload: { purchaseOrder?: PurchaseOrder }) => {
      if (payload?.purchaseOrder) {
        void upsertPurchaseOrder(payload.purchaseOrder);
        scheduleSyncTrigger();
      }
    });

    socket.on('supplier_invoices_updated', (payload: { invoice?: SupplierInvoice }) => {
      if (payload?.invoice) {
        void upsertSupplierInvoice(payload.invoice);
        scheduleSyncTrigger();
      }
    });

    // Companion Mobile & Remote events
    socket.on('phone_scan_barcode', (product: Product) => {
      window.dispatchEvent(new CustomEvent('phone_scan_barcode', { detail: product }));
    });

    socket.on('phone_scan_ocr_invoice', (invoiceDraft: unknown) => {
      window.dispatchEvent(new CustomEvent('phone_scan_ocr_invoice', { detail: invoiceDraft }));
    });

    socket.on('mobile_counts_updated', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('mobile-counts-updated', { detail: payload }));
      scheduleSyncTrigger();
    });

    socket.on('stock_ledger_updated', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('stock-ledger-updated', { detail: payload }));
      scheduleSyncTrigger();
    });

    socket.on('settings_updated', (payload: Partial<AppState['settings']>) => {
      if (payload && typeof payload === 'object') {
        updateSettings(parseSettings(payload));
      }
    });

    socket.on('shifts_updated', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('shifts-updated', { detail: payload }));
    });

    socket.on('suspended_carts_updated', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('suspended-carts-updated', { detail: payload }));
    });

    socket.on('parked_sale:created', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('suspended-carts-updated', { detail: payload }));
    });

    socket.on('parked_sale:removed', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('suspended-carts-updated', { detail: payload }));
    });

    socket.on('mobile_orders_updated', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('mobile-orders-updated', { detail: payload }));
    });

    socket.on('bulk_categorize_progress', (payload: unknown) => {
      window.dispatchEvent(new CustomEvent('bulk-categorize-progress', { detail: payload }));
    });

    socket.on('ledger_delta', (payload: DeltaPayload<LedgerEntry>) => {
      if (payload && Array.isArray(payload.upsert) && payload.upsert.length > 0) {
        void mergeLedgerDelta(payload.upsert);
        scheduleSyncTrigger();
      }
    });

    socket.on('ledger_updated', async (updatedLedger?: LedgerEntry[]) => {
      if (Array.isArray(updatedLedger)) {
        const { mergeWithPendingLedger } = await import('../core/sync/pendingOverlay');
        await setLedger(await mergeWithPendingLedger(updatedLedger));
        scheduleSyncTrigger();
      } else if (userRole !== 'cashier') {
        try {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          const res = await fetch(getApiBase() + '/api/ledger', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            const ledgerRows = (await res.json()) as LedgerEntry[];
            if (Array.isArray(ledgerRows)) {
              const { mergeWithPendingLedger } = await import('../core/sync/pendingOverlay');
              await setLedger(await mergeWithPendingLedger(ledgerRows));
            }
          }
        } catch {
          /* ignore */
        }
        scheduleSyncTrigger();
      }
    });

    socket.on('remote_lock', (data: { locked: boolean }) => {
      window.dispatchEvent(new CustomEvent('remote_lock', { detail: data }));
    });

    socket.on('treasury_delta', ({ type, data }: TreasuryDeltaPayload) => {
      if (type === 'asset') {
        const asset = data as FixedAsset;
        setFixedAssets((prev: FixedAsset[]) => {
          const exists = prev.find((a: FixedAsset) => a.id === (asset as HasId).id);
          if (exists)
            return prev.map((a: FixedAsset) => (a.id === (asset as HasId).id ? asset : a));
          return [...prev, asset];
        });
      } else if (type === 'loan') {
        const loan = data as Loan;
        setLoans((prev: Loan[]) => {
          const exists = prev.find((l: Loan) => l.id === (loan as HasId).id);
          if (exists) return prev.map((l: Loan) => (l.id === (loan as HasId).id ? loan : l));
          return [...prev, loan];
        });
      } else if (type === 'expense') {
        const expense = data as Expense;
        setExpenses((prev: Expense[]) => {
          const exists = prev.find((e: Expense) => e.id === (expense as HasId).id);
          if (exists)
            return prev.map((e: Expense) => (e.id === (expense as HasId).id ? expense : e));
          return [...prev, expense];
        });
      } else if (type === 'expense_template') {
        const template = data as ExpenseTemplate;
        setExpenseTemplates((prev: ExpenseTemplate[]) => {
          const exists = prev.find((t: ExpenseTemplate) => t.id === (template as HasId).id);
          if (exists)
            return prev.map((t: ExpenseTemplate) =>
              t.id === (template as HasId).id ? template : t
            );
          return [...prev, template];
        });
      } else if (type === 'depreciation_batch') {
        const batchAssets = (data as { assets?: FixedAsset[] })?.assets;
        if (Array.isArray(batchAssets) && batchAssets.length > 0) {
          const byId = new Map(batchAssets.map(a => [String(a.id), a]));
          setFixedAssets((prev: FixedAsset[]) => prev.map(a => byId.get(String(a.id)) ?? a));
        } else if (!isCashierOnly) {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          void fetch(getApiBase() + '/api/assets', { headers, credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .then((payload: TreasuryBootstrap | null) => {
              if (payload && Array.isArray(payload.assets)) setFixedAssets(payload.assets);
            })
            .catch(() => {});
        }
      } else if (type === 'expense_template_deleted') {
        const deletedId = String((data as { id?: string | number })?.id ?? '');
        if (deletedId) {
          setExpenseTemplates((prev: ExpenseTemplate[]) =>
            prev.filter((t: ExpenseTemplate) => String(t.id) !== deletedId)
          );
          void db.expenseTemplates.delete(deletedId).catch(() => {});
        }
      }
    });

    return () => {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      socket.disconnect();
    };
  }, [
    serverIp,
    isAuthenticated,
    userRole,
    triggerSyncUpdate,
    updateProductsDelta,
    setLedger,
    mergeLedgerDelta,
    setProducts,
    removeProduct,
    setCustomers,
    mergeCustomersDelta,
    setSuppliers,
    mergeSuppliersDelta,
    setDocuments,
    mergeDocumentsDelta,
    setPurchaseOrders,
    upsertPurchaseOrder,
    setSupplierInvoices,
    upsertSupplierInvoice,
    setFixedAssets,
    setLoans,
    setExpenses,
    setExpenseTemplates,
    updateSettings,
  ]);
};
