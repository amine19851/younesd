import { logger } from '../shared/utils/logger';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useStore, type AppState } from '../store/useStore';
import type { Customer, ErpDocument, LedgerEntry, Product } from '../shared/types';
import type { Expense, ExpenseTemplate, FixedAsset, Loan } from '../shared/types/treasury';
import type { Supplier } from '../data/procurementTypes';
import { parseProduct, parseCustomer } from '../shared/utils/parseProduct';
import { reconcileProducts, reconcileCustomers } from '../db/reconcile';
import { db } from '../db/database';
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
  | { type: 'expense_template_deleted'; data: { id: string } };

type HasId = { id: string | number };

export const useRealtimeSync = (serverIp: string, isAuthenticated: boolean) => {
  const updateProductsDelta = useStore((state: AppState) => state.updateProductsDelta);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setProducts = useStore((state: AppState) => state.setProducts);
  const removeProduct = useStore((state: AppState) => state.removeProduct);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const setSuppliers = useStore((state: AppState) => state.setSuppliers);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const setFixedAssets = useStore((state: AppState) => state.setFixedAssets);
  const setLoans = useStore((state: AppState) => state.setLoans);
  const setExpenses = useStore((state: AppState) => state.setExpenses);
  const setExpenseTemplates = useStore((state: AppState) => state.setExpenseTemplates);
  const triggerSyncUpdate = useStore((state: AppState) => state.triggerSyncUpdate);

  useEffect(() => {
    if (!serverIp || !isAuthenticated) return;

    const socket = io(getApiBase(), {
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
      auth: { token: getApiToken() },
    });

    socket.on('connect', async () => {
      logger.debug('⚡ متصل بمحرك المزامنة اللحظية (Delta Sync Active)');

      // Fetch initial treasury and suppliers data
      try {
        const token = getApiToken();
        const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};

        const [assetsRes, loansRes, expRes, tplRes, suppRes] = await Promise.all([
          fetch(getApiBase() + '/api/assets', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/loans', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/expenses', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/expense-templates', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/suppliers', { headers, credentials: 'include' }),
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
      } catch (e: unknown) {
        logger.error('Failed to fetch initial treasury/suppliers data', e);
      }
    });

    // 🚀 Reconnection Self-Healing
    socket.io.on('reconnect', async () => {
      try {
        const token = getApiToken();
        const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
        const [prodRes, suppRes] = await Promise.all([
          fetch(getApiBase() + '/api/products', { headers, credentials: 'include' }),
          fetch(getApiBase() + '/api/suppliers', { headers, credentials: 'include' }),
        ]);
        if (prodRes.ok) {
          const products = (await prodRes.json()) as Product[];
          const rec = await reconcileProducts(products);
          if (rec.success) {
            setProducts(rec.items ?? products.map(parseProduct));
          }
        }
        if (suppRes.ok) {
          const data = (await suppRes.json()) as { suppliers?: Supplier[] };
          if (data && Array.isArray(data.suppliers)) {
            setSuppliers(data.suppliers);
          }
        }
      } catch (err) {
        logger.error('Failed to heal products and suppliers on reconnect', err);
      }
    });

    socket.io.on('reconnect_failed', () => {
      toast.error('تعذر الاتصال بالخادم — النظام يعمل في وضع Offline');
    });

    socket.on('products_delta', (changedProducts: Partial<Product>[]) => {
      updateProductsDelta(changedProducts);
    });

    socket.on('products_updated', async (allProducts: Product[]) => {
      const rec = await reconcileProducts(allProducts);
      if (rec.success) {
        setProducts(rec.items ?? (Array.isArray(allProducts) ? allProducts.map(parseProduct) : []));
      }
    });

    socket.on('products_deleted', (deletedId: string | number) => {
      removeProduct(deletedId);
    });

    socket.on('customers_updated', async (allCustomers?: Customer[]) => {
      try {
        let list = allCustomers;
        if (!Array.isArray(list)) {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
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
            setCustomers(rec.items ?? list.map(parseCustomer));
          }
        }
      } catch (err) {
        logger.error('Failed to process customers_updated event', err);
      }
    });

    socket.on('suppliers_updated', (payload: unknown) => {
      if (Array.isArray(payload)) {
        setSuppliers(payload as Supplier[]);
      } else if (
        payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as { suppliers?: Supplier[] }).suppliers)
      ) {
        setSuppliers((payload as { suppliers: Supplier[] }).suppliers);
      }
      triggerSyncUpdate();
    });

    socket.on('documents_updated', async (allDocs?: ErpDocument[]) => {
      if (Array.isArray(allDocs)) {
        setDocuments(allDocs);
        triggerSyncUpdate();
      } else {
        try {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          const res = await fetch(getApiBase() + '/api/documents', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            const docs = (await res.json()) as ErpDocument[];
            if (Array.isArray(docs)) setDocuments(docs);
          }
        } catch {
          /* ignore */
        }
        triggerSyncUpdate();
      }
    });

    // 🚀 الهاتف المرافق (Flutter)
    socket.on('phone_scan_barcode', (product: Product) => {
      window.dispatchEvent(new CustomEvent('phone_scan_barcode', { detail: product }));
    });

    socket.on('phone_scan_ocr_invoice', (invoiceDraft: unknown) => {
      window.dispatchEvent(new CustomEvent('phone_scan_ocr_invoice', { detail: invoiceDraft }));
    });

    socket.on('ledger_updated', async (updatedLedger?: LedgerEntry[]) => {
      if (Array.isArray(updatedLedger)) {
        setLedger(updatedLedger);
        triggerSyncUpdate();
      } else {
        try {
          const token = getApiToken();
          const headers: HeadersInit = token ? { Authorization: 'Bearer ' + token } : {};
          const res = await fetch(getApiBase() + '/api/ledger', {
            headers,
            credentials: 'include',
          });
          if (res.ok) {
            const ledgerRows = (await res.json()) as LedgerEntry[];
            if (Array.isArray(ledgerRows)) setLedger(ledgerRows);
          }
        } catch {
          /* ignore */
        }
        triggerSyncUpdate();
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
      socket.disconnect();
    };
  }, [
    serverIp,
    isAuthenticated,
    triggerSyncUpdate,
    updateProductsDelta,
    setLedger,
    setProducts,
    removeProduct,
    setCustomers,
    setSuppliers,
    setDocuments,
    setFixedAssets,
    setLoans,
    setExpenses,
    setExpenseTemplates,
  ]);
};
