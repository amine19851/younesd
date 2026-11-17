import { useState, useCallback, useMemo } from 'react';
import { DocumentsAPI, ReturnsAPI, CustomersAPI } from '../../../api/client';
import { toCents } from '../../../core/financial/money';
import {
  type ReturnLineDraft,
  type RefundMethod,
  type ReturnReason,
  type ReturnResult,
  type SubmitReturnPayload,
  type EligibleSaleSummary,
  RETURN_REASONS,
} from '../types';
import { useStore, type AppState } from '../../../store/useStore';
import { uuid } from '../../../lib/uuid';
import type { ErpDocument, Product } from '../../../shared/types';

type SaleCartItem = {
  id: string | number;
  name: string;
  qty: number;
  price?: number;
  finalPrice?: number;
};

type ReturnDetailItem = {
  productId: string | number;
  returnQty: number;
};

type DocumentDetails = {
  cart?: SaleCartItem[];
  items?: ReturnDetailItem[];
  originalDocId?: string;
  customerName?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function useReturn() {
  const [docId, setDocId] = useState('');
  const [lines, setLines] = useState<ReturnLineDraft[]>([]);
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [reason, setReason] = useState<ReturnReason>('customer_change');
  const [customReason, setCustomReason] = useState<string>('');
  const [isCreditSale, setIsCreditSale] = useState<boolean>(false);
  const [saleSummary, setSaleSummary] = useState<EligibleSaleSummary | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => uuid());
  const [status, setStatus] = useState<'idle' | 'loading' | 'submitting' | 'done' | 'error'>(
    'idle'
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnResult | null>(null);

  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const reset = useCallback(() => {
    setDocId('');
    setLines([]);
    setRefundMethod('cash');
    setReason('customer_change');
    setCustomReason('');
    setIsCreditSale(false);
    setSaleSummary(null);
    setIdempotencyKey(uuid());
    setStatus('idle');
    setError(null);
    setResult(null);
  }, []);

  const loadSale = useCallback(
    async (targetDocId?: string) => {
      const idToLoad = (targetDocId ?? docId).trim();
      if (!idToLoad) return;
      setStatus('loading');
      setError(null);
      try {
        const doc = (await DocumentsAPI.getById(idToLoad)) as ErpDocument;

        // Check 24-hour return window safely
        const hasDate = Boolean(doc.date);
        const saleDate = hasDate ? new Date(doc.date).getTime() : Date.now();
        const now = Date.now();
        const elapsedMs = now - saleDate;
        const isExpired = hasDate
          ? isNaN(saleDate) || saleDate <= 0 || elapsedMs > ONE_DAY_MS
          : false;
        const hoursRemaining = hasDate
          ? Math.max(0, Math.round((ONE_DAY_MS - elapsedMs) / (60 * 60 * 1000)))
          : 24;

        let customerName: string | undefined;
        let customerId: string | undefined;
        let isCredit = false;

        if (doc.metadata) {
          try {
            const meta = typeof doc.metadata === 'string' ? JSON.parse(doc.metadata) : doc.metadata;
            if (meta && isRecord(meta)) {
              if (meta.customerId) {
                customerId = String(meta.customerId);
                const res = await CustomersAPI.getById(customerId);
                const cust = res?.customer;
                customerName =
                  cust?.name ||
                  (typeof meta.customerName === 'string' ? meta.customerName : undefined);
                const debt = cust
                  ? (cust.currentDebtCents ?? (cust.currentDebt ? toCents(cust.currentDebt) : 0))
                  : 0;
                if (debt > 0) {
                  isCredit = true;
                }
              } else if (typeof meta.customerName === 'string') {
                customerName = meta.customerName;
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
          throw new Error('فاتورة البيع لا تحتوي على بنود صالحة أو تنسيقها غير معروف');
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

          if (rDetails.originalDocId === idToLoad && Array.isArray(rDetails.items)) {
            rDetails.items.forEach((it: ReturnDetailItem) => {
              const pid = Number(it.productId);
              returnedMap[pid] = (returnedMap[pid] || 0) + Number(it.returnQty || 0);
            });
          }
        }

        setSaleSummary({
          id: doc.id,
          date: doc.date,
          customerName: customerName || detailsObj.customerName,
          customerId,
          totalAmount: Number(doc.amount || 0),
          itemsCount: cart.length,
          isExpired,
          hoursRemaining,
        });

        setLines(
          cart.map((c: SaleCartItem) => {
            const returnedQty = returnedMap[Number(c.id)] || 0;
            const soldQty = Number(c.qty || 0);
            const price = Number(c.finalPrice ?? c.price ?? 0);
            return {
              id: Number(c.id),
              name: c.name,
              soldQty,
              returnedQty,
              remaining: Math.max(0, soldQty - returnedQty),
              qtyToReturn: 0,
              price,
            };
          })
        );
        setStatus('idle');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'فشل في تحميل فاتورة البيع');
        setStatus('error');
      }
    },
    [docId]
  );

  const setQty = useCallback((id: number, qty: number) => {
    setLines((prev: ReturnLineDraft[]) =>
      prev.map((l: ReturnLineDraft) =>
        l.id === id ? { ...l, qtyToReturn: Math.max(0, Math.min(qty, l.remaining)) } : l
      )
    );
  }, []);

  const setQtyAllMax = useCallback(() => {
    setLines((prev: ReturnLineDraft[]) =>
      prev.map((l: ReturnLineDraft) => ({
        ...l,
        qtyToReturn: l.remaining,
      }))
    );
  }, []);

  const clearAllQty = useCallback(() => {
    setLines((prev: ReturnLineDraft[]) =>
      prev.map((l: ReturnLineDraft) => ({
        ...l,
        qtyToReturn: 0,
      }))
    );
  }, []);

  const itemsToReturn = useMemo(
    () =>
      lines
        .filter((l: ReturnLineDraft) => l.qtyToReturn > 0)
        .map((l: ReturnLineDraft) => ({ productId: l.id, returnQty: l.qtyToReturn })),
    [lines]
  );

  const totalReturnQty = useMemo(
    () => lines.reduce((acc, l) => acc + (l.qtyToReturn || 0), 0),
    [lines]
  );

  const totalRefundAmount = useMemo(
    () => lines.reduce((acc, l) => acc + (l.qtyToReturn || 0) * (l.price || 0), 0),
    [lines]
  );

  const canSubmit =
    itemsToReturn.length > 0 && status !== 'submitting' && (!saleSummary || !saleSummary.isExpired);

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    setStatus('submitting');
    setError(null);
    try {
      const resolvedReason =
        reason === 'other'
          ? customReason.trim() || 'سبب آخر'
          : RETURN_REASONS[reason] || 'إرجاع مبيعات';

      const payload: SubmitReturnPayload = {
        originalDocId: docId.trim(),
        items: itemsToReturn,
        refundMethod,
        reason: resolvedReason,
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
      setError(e instanceof Error ? e.message : 'فشل في تنفيذ عملية الإرجاع');
      setStatus('error');
    }
  }, [
    canSubmit,
    customReason,
    docId,
    idempotencyKey,
    itemsToReturn,
    reason,
    refundMethod,
    upsertProduct,
  ]);

  return {
    docId,
    setDocId,
    lines,
    setQty,
    setQtyAllMax,
    clearAllQty,
    refundMethod,
    setRefundMethod,
    reason,
    setReason,
    customReason,
    setCustomReason,
    saleSummary,
    totalReturnQty,
    totalRefundAmount,
    status,
    error,
    result,
    loadSale,
    submit,
    canSubmit,
    isCreditSale,
    reset,
  };
}
