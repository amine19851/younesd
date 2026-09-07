import { useState, useCallback, useMemo } from 'react';
import { DocumentsAPI, ReturnsAPI, CustomersAPI } from '../../../api/client';
import { toCents } from '../../../core/financial/money';
import type { ReturnLineDraft, RefundMethod, ReturnResult, SubmitReturnPayload } from '../types';
import { useStore, type AppState } from '../../../store/useStore';
import { uuid } from '../../../lib/uuid';
import type { ErpDocument, Product } from '../../../shared/types';

type SaleCartItem = {
  id: string | number;
  name: string;
  qty: number;
};

type ReturnDetailItem = {
  productId: string | number;
  returnQty: number;
};

type DocumentDetails = {
  cart?: SaleCartItem[];
  items?: ReturnDetailItem[];
  originalDocId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function useReturn() {
  const [docId, setDocId] = useState('');
  const [lines, setLines] = useState<ReturnLineDraft[]>([]);
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [isCreditSale, setIsCreditSale] = useState<boolean>(false);
  const [idempotencyKey] = useState(() => uuid()); // stable for the whole operation
  const [status, setStatus] = useState<'idle' | 'loading' | 'submitting' | 'done' | 'error'>(
    'idle'
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnResult | null>(null);

  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const loadSale = useCallback(async () => {
    if (!docId.trim()) return;
    setStatus('loading');
    setError(null);
    try {
      const doc = (await DocumentsAPI.getById(docId.trim())) as ErpDocument;

      let isCredit = false;
      if (doc.metadata) {
        try {
          const meta = typeof doc.metadata === 'string' ? JSON.parse(doc.metadata) : doc.metadata;
          if (meta && meta.customerId) {
            const res = await CustomersAPI.getById(meta.customerId);
            const cust = res?.customer;
            const debt = cust
              ? (cust.currentDebtCents ?? (cust.currentDebt ? toCents(cust.currentDebt) : 0))
              : 0;
            if (debt > 0) {
              isCredit = true;
            }
          }
        } catch {
          /* ignore */
        }
      }
      setIsCreditSale(isCredit);
      if (isCredit) {
        setRefundMethod('credit');
      }

      let cart: SaleCartItem[] = [];
      let detailsObj: DocumentDetails = {};
      if (typeof doc.details === 'string') {
        try {
          const parsed = JSON.parse(doc.details) as unknown;
          detailsObj = isRecord(parsed) ? (parsed as DocumentDetails) : {};
        } catch {
          /* parse error */
        }
      } else if (isRecord(doc.details)) {
        detailsObj = doc.details as DocumentDetails;
      }
      cart = Array.isArray(detailsObj.cart) ? detailsObj.cart : [];

      if (!cart || cart.length === 0) {
        throw new Error('Sale document has no items or invalid format');
      }

      // Fetch all documents to calculate prior returns
      const allDocs = (await DocumentsAPI.getAll()) as ErpDocument[];
      const returnDocs = allDocs.filter((d: ErpDocument) => d.type === 'return');

      const returnedMap: Record<number, number> = {};

      for (const r of returnDocs) {
        let rDetails: DocumentDetails = {};
        if (typeof r.details === 'string') {
          try {
            const parsed = JSON.parse(r.details) as unknown;
            rDetails = isRecord(parsed) ? (parsed as DocumentDetails) : {};
          } catch {
            /* parse error */
          }
        } else if (isRecord(r.details)) {
          rDetails = r.details as DocumentDetails;
        }

        if (rDetails.originalDocId === docId.trim() && Array.isArray(rDetails.items)) {
          rDetails.items.forEach((it: ReturnDetailItem) => {
            const pid = Number(it.productId);
            returnedMap[pid] = (returnedMap[pid] || 0) + Number(it.returnQty || 0);
          });
        }
      }

      setLines(
        cart.map((c: SaleCartItem) => {
          const returnedQty = returnedMap[Number(c.id)] || 0;
          const soldQty = Number(c.qty || 0);
          return {
            id: Number(c.id),
            name: c.name,
            soldQty,
            returnedQty,
            remaining: Math.max(0, soldQty - returnedQty),
            qtyToReturn: 0,
          };
        })
      );
      setStatus('idle');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load sale');
      setStatus('error');
    }
  }, [docId]);

  const setQty = useCallback((id: number, qty: number) => {
    setLines((prev: ReturnLineDraft[]) =>
      prev.map((l: ReturnLineDraft) =>
        l.id === id
          ? { ...l, qtyToReturn: Math.max(0, Math.min(qty, l.remaining)) } // UI guard; server is final
          : l
      )
    );
  }, []);

  const itemsToReturn = useMemo(
    () =>
      lines
        .filter((l: ReturnLineDraft) => l.qtyToReturn > 0)
        .map((l: ReturnLineDraft) => ({ productId: l.id, returnQty: l.qtyToReturn })),
    [lines]
  );

  const canSubmit = itemsToReturn.length > 0 && status !== 'submitting';

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    setStatus('submitting');
    setError(null);
    try {
      const payload: SubmitReturnPayload = {
        originalDocId: docId.trim(),
        items: itemsToReturn,
        refundMethod,
        idempotencyKey,
      };
      const res = (await ReturnsAPI.submitReturn(payload)) as ReturnResult;
      setResult(res);
      setStatus('done');

      // Update inventory cache from the server response
      if (res.products && Array.isArray(res.products)) {
        res.products.forEach(p => upsertProduct(p as unknown as Product));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to submit return');
      setStatus('error');
    }
  }, [canSubmit, docId, itemsToReturn, refundMethod, idempotencyKey, upsertProduct]);

  return {
    docId,
    setDocId,
    lines,
    setQty,
    refundMethod,
    setRefundMethod,
    status,
    error,
    result,
    loadSale,
    submit,
    canSubmit,
    isCreditSale,
  };
}
