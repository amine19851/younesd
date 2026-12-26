import { useState, useCallback, useMemo, useRef } from 'react';
import { DocumentsAPI, ReturnsAPI, CustomersAPI } from '../../../api/client';
import { fromCents, toCents } from '../../../core/financial/money';
import {
  type ReturnLineDraft,
  type RefundMethod,
  type RestockDisposition,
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
  productId?: string | number;
  name: string;
  qty: number;
  price?: number;
  priceCents?: number;
  finalPrice?: number;
  effectiveLineTotalCents?: number;
};

export function parseSaleTimestampUtc(rawDate?: string): number {
  if (!rawDate) return Date.now();
  const s = String(rawDate).trim();
  if (!s) return Date.now();
  let iso = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) iso += 'T00:00:00Z';
  else if (!iso.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(iso)) iso += 'Z';
  return new Date(iso).getTime();
}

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

const HOUR_MS = 60 * 60 * 1000;

export function resolveReturnWindowHours(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 24;
  return Math.min(Math.round(num), 24 * 365);
}

export function useReturn() {
  const rawWindowHours = useStore(
    (state: AppState) => (state.settings as Record<string, unknown> | undefined)?.returnWindowHours
  );
  const returnWindowHours = resolveReturnWindowHours(rawWindowHours);
  const rawRole = useStore(
    (state: AppState) =>
      (state as unknown as { currentUser?: { role?: string | { name?: string } } }).currentUser
        ?.role
  );
  const currentRole =
    typeof rawRole === 'string'
      ? rawRole.trim().toLowerCase()
      : String(rawRole?.name || '')
          .trim()
          .toLowerCase();
  const isCashier = currentRole === 'cashier';

  const [docId, setDocId] = useState('');
  const [lines, setLines] = useState<ReturnLineDraft[]>([]);
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [reason, setReasonState] = useState<ReturnReason>('customer_change');
  const [restockDisposition, setRestockDisposition] = useState<RestockDisposition>('restock');
  const [supervisorPin, setSupervisorPin] = useState<string>('');
  const [requiresSupervisorPin, setRequiresSupervisorPin] = useState<boolean>(false);
  const [customReason, setCustomReason] = useState<string>('');
  const [isCreditSale, setIsCreditSale] = useState<boolean>(false);
  const [saleSummary, setSaleSummary] = useState<EligibleSaleSummary | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => uuid());
  const [status, setStatus] = useState<'idle' | 'loading' | 'submitting' | 'done' | 'error'>(
    'idle'
  );
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidSuccessMessage, setVoidSuccessMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnResult | null>(null);
  const isSubmittingRef = useRef(false);

  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const setCustomers = useStore((state: AppState) => state.setCustomers);

  const setReason = useCallback((nextReason: ReturnReason) => {
    setReasonState(nextReason);
    if (nextReason === 'damaged' || nextReason === 'expired') {
      setRestockDisposition('damaged');
    } else {
      setRestockDisposition('restock');
    }
  }, []);

  const reset = useCallback(() => {
    isSubmittingRef.current = false;
    setDocId('');
    setLines([]);
    setRefundMethod('cash');
    setReasonState('customer_change');
    setRestockDisposition('restock');
    setSupervisorPin('');
    setRequiresSupervisorPin(false);
    setCustomReason('');
    setIsCreditSale(false);
    setSaleSummary(null);
    setIdempotencyKey(uuid());
    setStatus('idle');
    setIsVoiding(false);
    setVoidSuccessMessage(null);
    setError(null);
    setResult(null);
  }, []);

  const loadSale = useCallback(
    async (targetDocId?: string) => {
      const idToLoad = (targetDocId ?? docId).trim();
      if (!idToLoad) return;
      setStatus('loading');
      setError(null);
      setVoidSuccessMessage(null);
      try {
        const doc = (await DocumentsAPI.getById(idToLoad)) as ErpDocument;

        // Check configured return window safely (matching server UTC semantics)
        const windowMs = returnWindowHours * HOUR_MS;
        const hasDate = Boolean(doc.date);
        const saleDate = hasDate ? parseSaleTimestampUtc(doc.date) : Date.now();
        const now = Date.now();
        const elapsedMs = now - saleDate;
        const isExpired = hasDate
          ? isNaN(saleDate) || saleDate <= 0 || elapsedMs > windowMs
          : false;
        const hoursRemaining = hasDate
          ? Math.max(0, Math.round((windowMs - elapsedMs) / HOUR_MS))
          : returnWindowHours;

        let customerName: string | undefined;
        let customerId: string | undefined;
        let saleShiftId: string | undefined;
        let isCredit = false;

        if (doc.metadata) {
          try {
            const meta = typeof doc.metadata === 'string' ? JSON.parse(doc.metadata) : doc.metadata;
            if (meta && isRecord(meta)) {
              if (typeof meta.shiftId === 'string' && meta.shiftId.trim()) {
                saleShiftId = meta.shiftId;
              }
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

        // Fetch matching return documents to calculate prior active returns (exclude cancelled returns)
        const allDocs = (await DocumentsAPI.getAll({
          type: 'return',
          search: idToLoad,
        })) as ErpDocument[];
        const returnDocs = allDocs.filter(
          (d: ErpDocument) =>
            d.type === 'return' && d.status !== 'cancelled' && d.status !== 'ملغاة'
        );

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

        const hasPriorReturns = Object.values(returnedMap).some(v => v > 0);

        setSaleSummary({
          id: doc.id,
          date: doc.date,
          customerName: customerName || detailsObj.customerName,
          customerId,
          totalAmount: Number(doc.amount || 0),
          itemsCount: cart.length,
          isExpired,
          hoursRemaining,
          shiftId: saleShiftId,
          hasPriorReturns,
        });

        // Aggregate duplicate cart lines per productId and use effective settled line totals when available
        const aggregatedByProduct = new Map<
          number,
          { id: number; name: string; soldQty: number; totalCents: number }
        >();
        for (const c of cart) {
          const pid = Number(c.productId ?? c.id);
          if (!Number.isFinite(pid)) continue;
          const lineQty = Number(c.qty || 0);
          const lineUnitCents =
            typeof c.priceCents === 'number'
              ? c.priceCents
              : toCents(Number(c.finalPrice ?? c.price ?? 0));
          const lineTotalCents =
            typeof c.effectiveLineTotalCents === 'number'
              ? Math.round(c.effectiveLineTotalCents)
              : Math.round(lineUnitCents * lineQty);
          const prev = aggregatedByProduct.get(pid);
          if (prev) {
            prev.soldQty += lineQty;
            prev.totalCents += lineTotalCents;
          } else {
            aggregatedByProduct.set(pid, {
              id: pid,
              name: c.name,
              soldQty: lineQty,
              totalCents: lineTotalCents,
            });
          }
        }

        setLines(
          Array.from(aggregatedByProduct.values()).map(agg => {
            const returnedQty = returnedMap[agg.id] || 0;
            const unitPriceCents = agg.soldQty > 0 ? Math.round(agg.totalCents / agg.soldQty) : 0;
            return {
              id: agg.id,
              name: agg.name,
              soldQty: agg.soldQty,
              returnedQty,
              remaining: Math.max(0, agg.soldQty - returnedQty),
              qtyToReturn: 0,
              price: fromCents(unitPriceCents),
            };
          })
        );
        setStatus('idle');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'فشل في تحميل فاتورة البيع');
        setStatus('error');
      }
    },
    [docId, returnWindowHours]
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
    itemsToReturn.length > 0 &&
    status !== 'submitting' &&
    !isVoiding &&
    (!saleSummary || !saleSummary.isExpired) &&
    (!(isCashier || requiresSupervisorPin) || supervisorPin.trim().length > 0);

  const submit = useCallback(async () => {
    if (!canSubmit || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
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
        restockDisposition,
        ...(supervisorPin.trim() ? { supervisorPin: supervisorPin.trim() } : {}),
        idempotencyKey,
      };
      const res = (await ReturnsAPI.submitReturn(payload)) as ReturnResult;
      setResult(res);
      setStatus('done');

      // Update inventory cache from the server response
      if (res.products && Array.isArray(res.products)) {
        res.products.forEach(p => upsertProduct(p as unknown as Product));
      }
      if (res.document && typeof setDocuments === 'function') {
        const retDoc = res.document as unknown as ErpDocument;
        void setDocuments(prev =>
          prev.some(d => String(d.id) === String(retDoc.id))
            ? prev.map(d => (String(d.id) === String(retDoc.id) ? retDoc : d))
            : [retDoc, ...prev]
        );
      }
      const custId = res.document?.metadata?.customerId;
      if (
        custId &&
        typeof setCustomers === 'function' &&
        typeof CustomersAPI?.getById === 'function'
      ) {
        try {
          const custRes = await CustomersAPI.getById(String(custId));
          const authoritativeCust = custRes?.customer;
          if (authoritativeCust) {
            void setCustomers(prev =>
              prev.map(c => (String(c.id) === String(custId) ? { ...c, ...authoritativeCust } : c))
            );
          }
        } catch {
          // non-fatal if customer refresh fails offline
        }
      }
    } catch (e) {
      const rawErr = e as { payload?: { code?: string; error?: string }; message?: string };
      const code = rawErr?.payload?.code;
      if (code === 'VOID_PIN_REQUIRED' || code === 'INVALID_SUPERVISOR_PIN') {
        setRequiresSupervisorPin(true);
      }
      setError(
        rawErr?.payload?.error || (e instanceof Error ? e.message : 'فشل في تنفيذ عملية الإرجاع')
      );
      setStatus('error');
    } finally {
      isSubmittingRef.current = false;
    }
  }, [
    canSubmit,
    customReason,
    docId,
    idempotencyKey,
    itemsToReturn,
    reason,
    refundMethod,
    restockDisposition,
    supervisorPin,
    setCustomers,
    setDocuments,
    upsertProduct,
  ]);

  const voidSale = useCallback(
    async (voidReason?: string): Promise<boolean> => {
      const targetId = (saleSummary?.id || docId).trim();
      if (!targetId || isVoiding) return false;
      if ((isCashier || requiresSupervisorPin) && !supervisorPin.trim()) {
        setRequiresSupervisorPin(true);
        setError('يتطلب إلغاء الفاتورة بالكامل إدخال رمز المشرف (PIN)');
        return false;
      }
      setIsVoiding(true);
      setError(null);
      try {
        const res = await DocumentsAPI.cancel(targetId, {
          idempotencyKey: uuid(),
          reason: voidReason?.trim() || 'إلغاء فاتورة بيع بالكامل (Void)',
          ...(supervisorPin.trim() ? { supervisorPin: supervisorPin.trim() } : {}),
        });
        if (res?.invoice && typeof setDocuments === 'function') {
          void setDocuments(prev =>
            prev.map(d => (String(d.id) === String(res.invoice.id) ? res.invoice : d))
          );
        }
        setLines([]);
        setSaleSummary(null);
        setVoidSuccessMessage(`تم إلغاء الفاتورة ${targetId} بالكامل وعكس المخزون والقيود بنجاح`);
        return true;
      } catch (e) {
        const rawErr = e as { payload?: { code?: string; error?: string }; message?: string };
        const code = rawErr?.payload?.code;
        if (code === 'VOID_PIN_REQUIRED' || code === 'INVALID_SUPERVISOR_PIN') {
          setRequiresSupervisorPin(true);
        }
        setError(
          rawErr?.payload?.error || (e instanceof Error ? e.message : 'تعذر إلغاء الفاتورة بالكامل')
        );
        return false;
      } finally {
        setIsVoiding(false);
      }
    },
    [docId, isCashier, isVoiding, requiresSupervisorPin, saleSummary, setDocuments, supervisorPin]
  );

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
    restockDisposition,
    setRestockDisposition,
    supervisorPin,
    setSupervisorPin,
    isCashier,
    requiresSupervisorPin: isCashier || requiresSupervisorPin,
    returnWindowHours,
    customReason,
    setCustomReason,
    saleSummary,
    totalReturnQty,
    totalRefundAmount,
    status,
    isVoiding,
    voidSuccessMessage,
    error,
    result,
    loadSale,
    submit,
    voidSale,
    canSubmit,
    isCreditSale,
    reset,
  };
}
